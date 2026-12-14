import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Wallet } from 'lucide-react';
import { parseUnits, formatUnits } from '../core/amounts';
import * as actions from '../data/actions';
import { conditionalBidShares, maxSpendable, minimumOutput } from '../data/pricing';
import type { LiveMarket, LivePosition, RouteQuote } from '../data/types';
import type { LiveDesk, Review } from './useLive';
import { amount, Busy, errorText, Notice, Panel } from './primitives';
import { RouteGraph } from './RouteGraph';
import { Payout } from './Payout';

export function TradePanel({ desk, market, position }: { desk: LiveDesk; market: LiveMarket; position: LivePosition | null }) {
	const [mode, setMode] = useState<'trade' | 'buy-vault'>('trade');
	const [direction, setDirection] = useState<'buy' | 'sell'>('buy');
	const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
	const [buyYes, setBuyYes] = useState(true);
	const [size, setSize] = useState('');
	const [price, setPrice] = useState('0.50');
	const [bookPrice, setBookPrice] = useState('');
	const [includeBook, setIncludeBook] = useState(true);
	const [slippage, setSlippage] = useState('0.5');
	const [recipient, setRecipient] = useState('');
	const [quote, setQuote] = useState<RouteQuote | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const request = useRef(0);
	const sell = mode === 'trade' && direction === 'sell';
	const limit = mode === 'trade' && orderType === 'limit';
	const held = position ? buyYes ? position.walletYes : position.walletNo : null;
	const canQuote = !!desk.api && !!desk.account && market.open && !desk.busy;
	useEffect(() => { request.current++; setQuote(null); setLoading(false); setError(''); }, [mode, direction, orderType, buyYes, size, price, bookPrice, includeBook, slippage, recipient, desk.account, desk.revision, market.id]);
	useEffect(() => () => { request.current++; }, []);

	function bps(value: string, scale: number, label: string): number {
		const raw = parseUnits(value, scale);
		if (raw >= 10000n) throw new Error(`${label} must be below ${scale === 4 ? '1 GNOT per share' : '100%'}.`);
		return Number(raw);
	}
	function bookLimit() { return includeBook ? bps(bookPrice || (sell ? '0.0001' : '0.9999'), 4, 'The book price') : 0; }
	function currentBudget() {
		const gas = desk.manifest?.gas;
		const key = mode === 'buy-vault' ? 'router.MintAndVaultWithDeadline'
			: limit ? (sell ? 'orderbook.DepositShares' : 'orderbook.CreateBidPool') : sell ? 'router.SellWithSweep' : 'router.BuyWithPolicy';
		return gas?.actions?.[key] ?? gas;
	}
	function setMax() {
		if (sell) { if (held !== null) setSize(formatUnits(held)); }
		else { const budget = currentBudget(); if (desk.balance !== null && budget) setSize(formatUnits(maxSpendable(desk.balance, BigInt(budget.feeRaw), BigInt(budget.maxDepositRaw)))); }
	}
	function context() {
		if (!desk.manifest || !desk.account) throw new Error('Connect Adena first.');
		return { manifest: desk.manifest, account: desk.account, recipient: recipient.trim() || desk.account };
	}

	async function getQuote() {
		if (!desk.api) return;
		const epoch = ++request.current;
		setLoading(true); setError(''); setQuote(null);
		try {
			const ctx = context();
			const input = parseUnits(size);
			if (input <= 0n) throw new Error('Enter an amount greater than zero.');
			if (sell && held !== null && input > held) throw new Error('The requested amount exceeds your wallet shares.');
			if (!sell && desk.balance !== null && input > desk.balance) throw new Error('The input exceeds your wallet collateral.');
			bps(slippage, 2, 'Slippage');
			const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
			const common = { marketId: market.id, input, account: ctx.account, recipient: ctx.recipient, deadline };
			const result = mode === 'buy-vault' ? await desk.api.quoteMint({ ...common, keepYes: buyYes })
				: sell ? await desk.api.quoteSell({ ...common, sellYes: buyYes, bookLimitBps: bookLimit() })
				: await desk.api.quoteBuy({ ...common, buyYes, bookLimitBps: bookLimit(), allowVaultMint: false });
			if (epoch !== request.current) return;
			if ((sell ? result.collateralOut : result.desiredShares) <= 0n) throw new Error('No executable output is available for this amount and policy. Try another amount or price limit.');
			setQuote(result);
		} catch (e) { if (epoch === request.current) setError(errorText(e)); }
		finally { if (epoch === request.current) setLoading(false); }
	}

	function reviewLimit() {
		try {
			const ctx = context();
			const input = parseUnits(size), priceBps = bps(price, 4, 'The limit price');
			if (input <= 0n || priceBps <= 0) throw new Error('Enter a positive amount and limit price.');
			if (sell && held !== null && input > held) throw new Error('The requested amount exceeds your wallet shares.');
			const message = sell ? actions.limitAsk(ctx, { marketId: market.id, isYes: buyYes, input, priceBps }) : actions.limitBid(ctx, { marketId: market.id, isYes: buyYes, input, priceBps });
			desk.openReview({ label: `Place ${buyYes ? 'YES' : 'NO'} limit ${sell ? 'ask' : 'bid'}`, account: ctx.account, recipient: ctx.recipient, market, messages: [message], summary: [
				{ label: sell ? 'Shares escrowed' : 'Collateral escrowed', value: amount(input, sell ? (buyYes ? 'YES' : 'NO') : 'GNOT') },
				{ label: 'Limit price', value: `${price} GNOT / share` },
				{ label: 'Recipient', value: ctx.recipient },
				...(!sell ? [{ label: 'Conditional shares if fully filled', value: amount(conditionalBidShares(input, priceBps), buyYes ? 'YES' : 'NO') }] : []),
			], notice: 'This creates a position in a pooled price level. An unfilled order is escrow, not an acquired position. Claim fills and withdraw remaining inventory from your portfolio. Native maker calls have no deadline parameter.' });
		} catch (e) { setError(errorText(e)); }
	}

	function reviewQuote() {
		if (!quote) return;
		try {
			if (quote.deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new Error('This quote expired. Refresh it before continuing.');
			const ctx = context();
			const minOutput = minimumOutput(sell ? quote.collateralOut : quote.desiredShares, bps(slippage, 2, 'Slippage'));
			const message = mode === 'buy-vault' ? actions.mintAndVault(ctx, { marketId: market.id, keepYes: buyYes, input: quote.inputAmount, deadline: quote.deadline })
				: sell ? actions.sellTrade(ctx, { marketId: market.id, sellYes: buyYes, input: quote.inputAmount, minOutput, bookLimitBps: quote.bookLimitBps, deadline: quote.deadline })
				: actions.buyTrade(ctx, { marketId: market.id, buyYes, input: quote.inputAmount, minOutput, bookLimitBps: quote.bookLimitBps, deadline: quote.deadline });
			const next: Review = { label: mode === 'buy-vault' ? `Buy ${buyYes ? 'YES' : 'NO'} + vault` : `${sell ? 'Sell' : 'Buy'} ${buyYes ? 'YES' : 'NO'}`, account: ctx.account, messages: [message], market, route: { ...quote, minimumOutput: mode === 'buy-vault' ? quote.inputAmount : minOutput }, deadline: quote.deadline, summary: [
				{ label: sell ? 'Shares offered' : 'Attached collateral', value: amount(quote.inputAmount, sell ? (buyYes ? 'YES' : 'NO') : 'GNOT') },
				{ label: mode === 'buy-vault' ? 'Complete-set output per side' : 'Minimum total output', value: amount(mode === 'buy-vault' ? quote.inputAmount : minOutput, sell ? 'GNOT' : (buyYes ? 'YES' : 'NO')) },
				{ label: 'Automatic vault mint', value: mode === 'buy-vault' ? 'Explicit complete-set mint' : 'Disabled on chain' },
				{ label: 'Recipient', value: quote.recipient },
			], notice: mode === 'buy-vault' ? 'The recipient will own both outcomes. Opposite shares enter the recipient’s vault position, whose sale proceeds and funded rewards can be claimed after its cooldown.' : undefined };
			desk.openReview(next);
		} catch (e) { setError(errorText(e)); }
	}

	return <div className="live-stack">
		<Panel><div className="live-ticket">
			<div className="live-segment" aria-label="Trading mode"><button aria-pressed={mode === 'trade'} onClick={() => setMode('trade')}>Trade</button><button aria-pressed={mode === 'buy-vault'} onClick={() => setMode('buy-vault')}>Buy + vault</button></div>
			{mode === 'trade' && <div className="live-field-pair"><div className="live-segment" aria-label="Trade direction"><button aria-pressed={direction === 'buy'} onClick={() => setDirection('buy')}>Buy</button><button aria-pressed={direction === 'sell'} onClick={() => setDirection('sell')}>Sell</button></div><label className="live-field"><span className="sr-only">Order type</span><select value={orderType} onChange={e => setOrderType(e.target.value as 'market' | 'limit')}><option value="market">Market</option><option value="limit">Limit</option></select></label></div>}
			<div className="live-segment live-outcomes" aria-label="Selected outcome"><button className="yes" aria-pressed={buyYes} onClick={() => setBuyYes(true)}>YES</button><button className="no" aria-pressed={!buyYes} onClick={() => setBuyYes(false)}>NO</button></div>
			{mode === 'buy-vault' && <p>Split a complete set. The recipient receives {buyYes ? 'YES' : 'NO'} in their wallet and {buyYes ? 'NO' : 'YES'} in their vault.</p>}
			<label className="live-field"><span>{sell ? 'Shares to offer' : limit ? 'Collateral to escrow' : 'You spend'} · {sell ? (buyYes ? 'YES' : 'NO') : 'GNOT'}</span><input className="live-big-input" aria-label="Trade amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={size} onChange={e => setSize(e.target.value)} /></label>
			<div className="live-price-line"><span>{sell ? 'Wallet shares' : 'Wallet balance'}: {amount(sell ? held : desk.balance)}</span><button className="live-link" type="button" onClick={setMax} disabled={sell ? held === null : desk.balance === null}>Max</button></div>
			{!sell && <p>Max reserves this action’s configured fee and storage budgets. Entering an amount directly uses the simulation’s tighter estimates at review.</p>}
			{limit && <label className="live-field">Limit price · GNOT per share<input aria-label="Limit price" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label>}
			<details><summary>Trade settings <ChevronDown size={15} /></summary><div>
				{!limit && mode === 'trade' && <><label className="live-field">Slippage tolerance · %<input inputMode="decimal" value={slippage} onChange={e => setSlippage(e.target.value)} /></label><label className="live-check"><input type="checkbox" checked={includeBook} onChange={e => setIncludeBook(e.target.checked)} />Include pooled orderbook liquidity</label>{includeBook && <label className="live-field">Book-only {sell ? 'minimum' : 'maximum'} price · GNOT/share<input inputMode="decimal" placeholder={sell ? '0.0001' : '0.9999'} value={bookPrice} onChange={e => setBookPrice(e.target.value)} /><small>The aggregate minimum output protects the whole route.</small></label>}</>}
				<label className="live-field">Recipient<input placeholder={desk.account || 'Your connected account'} value={recipient} onChange={e => setRecipient(e.target.value)} autoComplete="off" /></label>
			</div></details>
			{error && <Notice error>{error}</Notice>}
			{!market.open && <Notice>This market is closed for new trades. Review settlement and redemption in your portfolio.</Notice>}
			{!desk.account ? <button className="live-btn primary full" onClick={() => void desk.connect()}><Wallet size={17} />Connect Adena</button>
				: loading ? <Busy>Calculating the route…</Busy>
				: <button className="live-btn primary full" disabled={!canQuote || !size} onClick={limit ? reviewLimit : quote ? reviewQuote : () => void getQuote()}>{limit ? 'Review limit order' : quote ? 'Review transaction' : 'Get quote'}<ArrowRight size={16} /></button>}
			{quote && <button className="live-link" onClick={() => void getQuote()}>Refresh quote</button>}
			<p>{limit ? 'Your order joins a shared price level. Remaining size and proceeds are available in Portfolio.' : mode === 'trade' ? 'Ordinary trades cannot create an opposite-side vault deposit.' : 'Withdrawal and proceeds claims follow the vault cooldown shown in the review.'}</p>
		</div></Panel>
		{quote && <><Panel><RouteGraph route={quote} /></Panel><Panel title="Recipient position preview"><div className="live-pad"><Payout route={quote} market={market} gasFee={BigInt(desk.manifest?.gas.feeRaw ?? '0')} /></div></Panel></>}
	</div>;
}
