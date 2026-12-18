import { marketQuestion } from './MarketPresentation';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Settings2, Wallet } from 'lucide-react';
import { OutcomeSelector, QuickAmounts, TradeCard, TradeDirectionTabs } from '../../app/TradeCard';
import { parseUnits, formatUnits } from '../core/amounts';
import * as actions from '../data/actions';
import { conditionalBidShares, formatRatio, maxSpendable, minimumOutput } from '../data/pricing';
import type { LiveMarket, LivePosition, RouteQuote } from '../data/types';
import type { LiveDesk, Review } from './useLive';
import { amount, Busy, errorText, Notice, Panel } from './primitives';
import { RouteGraph } from './RouteGraph';
import { Payout } from './Payout';
import { OrderForm } from './IndividualOrders';
import './trade.css';

function initialTradeIntent(): { direction: 'buy' | 'sell'; buyYes: boolean } {
	if (typeof window !== 'undefined') {
		const query = new URLSearchParams(window.location.search);
		const direction = query.get('action'), outcome = query.get('outcome');
		if ((direction === 'buy' || direction === 'sell') && (outcome === 'yes' || outcome === 'no')) return { direction, buyYes: outcome === 'yes' };
	}
	return { direction: 'buy', buyYes: true };
}

export function TradePanel({ desk, market, position, intent }: { desk: LiveDesk; market: LiveMarket; position: LivePosition | null; intent?: { key: number; buyYes: boolean } }) {
	const amountId = useId();
	const [initial] = useState(initialTradeIntent);
	const [selectedMode, setMode] = useState<'trade' | 'buy-vault'>('trade');
	const [direction, setDirection] = useState<'buy' | 'sell'>(initial.direction);
	const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
	const [pooled, setPooled] = useState(false);
	const [buyYes, setBuyYes] = useState(initial.buyYes);
	const [size, setSize] = useState('');
	const [enteredPrice, setPrice] = useState<string | null>(null);
	const [bookPrice, setBookPrice] = useState('');
	const [includeBook, setIncludeBook] = useState(true);
	const [mintFallback, setMintFallback] = useState(false);
	const [slippage, setSlippage] = useState('0.5');
	const [recipient, setRecipient] = useState('');
	const [quote, setQuote] = useState<RouteQuote | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const request = useRef(0);
	const lastIntent = useRef<number | undefined>(undefined);
	const bookOnly = market.bootstrapped === false;
	const mode = bookOnly ? 'trade' : selectedMode;
	const price = enteredPrice ?? (bookOnly ? '' : '0.50');
	const sell = mode === 'trade' && direction === 'sell';
	const limit = bookOnly || (mode === 'trade' && orderType === 'limit');
	const unified = desk.api?.unifiedOrders === true;
	const registered = unified && market.fifo?.registered;
	const individual = limit && registered && !pooled;
	const held = position ? buyYes ? position.walletYes : position.walletNo : null;
	const canQuote = !!desk.api && !!desk.account && market.open && !desk.busy;
	useEffect(() => { request.current++; setQuote(null); setLoading(false); setError(''); }, [mode, direction, limit, individual, unified, buyYes, size, price, bookPrice, includeBook, slippage, recipient, mintFallback, desk.account, desk.revision, market.id]);
	useEffect(() => () => { request.current++; }, []);
	useEffect(() => {
		if (!intent || lastIntent.current === intent.key) return;
		lastIntent.current = intent.key;
		if (desk.busy || desk.review) return;
		request.current++; setQuote(null); setLoading(false); setError('');
		setMode('trade'); setDirection('buy'); setBuyYes(intent.buyYes);
		if (!bookOnly) setOrderType('market');
	}, [intent?.key, intent?.buyYes, bookOnly]);

	function bps(value: string, scale: number, label: string): number {
		const raw = parseUnits(value, scale);
		if (raw >= 10000n) throw new Error(`${label} must be below ${scale === 4 ? '1 GNOT per share' : '100%'}.`);
		return Number(raw);
	}
	function bookLimit() { return includeBook ? bps(bookPrice || (sell ? '0.0001' : '0.9999'), 4, 'The book price') : 0; }
	function currentBudget() {
		const gas = desk.manifest?.gas;
		const key = mode === 'buy-vault' ? 'router.MintAndVaultWithDeadline'
			: limit ? (sell ? 'orderbook.DepositShares' : 'orderbook.CreateBidPool') : unified ? (sell ? 'router.SellUnified' : 'router.BuyUnified') : sell ? 'router.SellWithSweep' : 'router.BuyWithPolicy';
		return gas?.actions?.[key] ?? gas;
	}
	function setMax() {
		if (sell) { if (held !== null) setSize(formatUnits(held)); }
		else { const budget = currentBudget(); if (desk.balance !== null && budget) setSize(formatUnits(maxSpendable(desk.balance, BigInt(budget.feeRaw), BigInt(budget.maxDepositRaw)))); }
	}
	function quickAmount(increment: number) {
		if (increment === 0) { setMax(); return; }
		try {
			const current = size.trim() ? parseUnits(size) : 0n;
			setSize(formatUnits(current + BigInt(increment) * 1_000_000n));
		} catch (e) { setError(errorText(e)); }
	}
	function context() {
		if (!desk.manifest || !desk.account) throw new Error('Connect Adena first.');
		return { manifest: desk.manifest, account: desk.account, recipient: recipient.trim() || desk.account };
	}

	async function getQuote() {
		if (limit || !desk.api) return;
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
				: await desk.api.quoteBuy({ ...common, buyYes, bookLimitBps: bookLimit(), allowVaultMint: mintFallback });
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
		if (limit || !quote) return;
		try {
			if (quote.deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new Error('This quote expired. Refresh it before continuing.');
			const ctx = context();
			const minOutput = minimumOutput(sell ? quote.collateralOut : quote.desiredShares, bps(slippage, 2, 'Slippage'));
			const message = mode === 'buy-vault' ? actions.mintAndVault(ctx, { marketId: market.id, keepYes: buyYes, input: quote.inputAmount, deadline: quote.deadline })
				: sell ? actions.sellTrade(ctx, { marketId: market.id, sellYes: buyYes, input: quote.inputAmount, minOutput, bookLimitBps: quote.bookLimitBps, deadline: quote.deadline })
				: actions.buyTrade(ctx, { marketId: market.id, buyYes, input: quote.inputAmount, minOutput, bookLimitBps: quote.bookLimitBps, deadline: quote.deadline, allowVaultMint: mintFallback });
			const next: Review = { label: mode === 'buy-vault' ? `Buy ${buyYes ? 'YES' : 'NO'} + vault` : `${sell ? 'Sell' : 'Buy'} ${buyYes ? 'YES' : 'NO'}`, account: ctx.account, messages: [message], market, route: { ...quote, minimumOutput: mode === 'buy-vault' ? quote.inputAmount : minOutput }, deadline: quote.deadline, summary: [
				{ label: sell ? 'Shares offered' : 'Attached collateral', value: amount(quote.inputAmount, sell ? (buyYes ? 'YES' : 'NO') : 'GNOT') },
				{ label: mode === 'buy-vault' ? 'Complete-set output per side' : 'Minimum total output', value: amount(mode === 'buy-vault' ? quote.inputAmount : minOutput, sell ? 'GNOT' : (buyYes ? 'YES' : 'NO')) },
				{ label: 'Automatic vault mint', value: mode === 'buy-vault' ? 'Explicit complete-set mint' : mintFallback ? 'Enabled for the unfilled remainder' : 'Disabled on chain' },
				{ label: 'Recipient', value: quote.recipient },
			], notice: mode === 'buy-vault' ? 'The recipient will own both outcomes. Opposite shares enter the recipient’s vault position, whose sale proceeds and funded rewards can be claimed after its cooldown.'
				: !sell && mintFallback ? 'The routed venues serve this order first. Only collateral they cannot fill mints a complete set: the acquired outcome stays in the wallet and the opposite outcome enters the recipient’s vault with a cooldown. Near market close, or when the mint would leave one vault side more than twice the other, the router skips the mint and refunds instead.' : undefined };
			desk.openReview(next);
		} catch (e) { setError(errorText(e)); }
	}

	const acquisitionCost = quote ? quote.inputCollateral - quote.refund : null;
	const averagePrice = quote?.action === 'buy' && quote.desiredShares > 0n && acquisitionCost !== null
		? `${formatRatio(acquisitionCost, quote.desiredShares, 4)} GNOT` : '—';
	return <div className="live-stack live-trade-stack">
		<TradeCard outcome={buyYes ? 'yes' : 'no'} label="Live order entry" className="live-trade-card">
			<div className="ticket-top">
				<TradeDirectionTabs direction={mode === 'buy-vault' ? 'buy' : direction} onChange={setDirection} disabled={action => mode === 'buy-vault' && action === 'sell'} />
				{bookOnly ? <span className="live-ticket-kind">Limit orders only</span> : mode === 'trade' ? <label className="picker"><select aria-label="Order type" value={orderType} onChange={e => setOrderType(e.target.value as 'market' | 'limit')}><option value="market">Market</option><option value="limit">Limit</option></select><ChevronDown size={14} /></label> : <span className="live-ticket-kind">Complete set</span>}
			</div>
			<div className="ticket-body live-trade-body">
				<p className="ticket-question">{marketQuestion(desk.manifest, market)}</p>
				{!bookOnly && <div className="live-ticket-mode" role="group" aria-label="Trading mode"><button type="button" aria-pressed={mode === 'trade'} onClick={() => setMode('trade')}>Trade</button><button type="button" aria-pressed={mode === 'buy-vault'} onClick={() => setMode('buy-vault')}>Buy + vault</button></div>}
				<OutcomeSelector outcome={buyYes ? 'yes' : 'no'} labels={{ yes: 'YES', no: 'NO' }} onChange={side => setBuyYes(side === 'yes')} />
				{mode === 'buy-vault' && <p className="live-ticket-exposure">Receive {buyYes ? 'YES' : 'NO'} in the recipient’s wallet and own {buyYes ? 'NO' : 'YES'} in their vault. Both outcomes and the cooldown are shown before signing.</p>}
				{limit && registered && <div className="live-ticket-mode" role="group" aria-label="Limit order type">
					<button type="button" aria-pressed={!pooled} onClick={() => setPooled(false)}>Individual</button>
					<button type="button" aria-pressed={pooled} onClick={() => setPooled(true)}>Provide liquidity</button>
				</div>}
				{limit && unified && !registered && <p className="live-help">Only pooled liquidity is available. This market is not registered for individual orders.</p>}
				{individual ? <OrderForm key={`${market.id}:${desk.account}:${sell}:${buyYes}`} desk={desk} market={market} isYes={buyYes} isBid={!sell} walletShares={held} /> : <>
				{limit && <div className="amount-input live-limit-input"><label htmlFor={`${amountId}-price`}>Limit price</label><input id={`${amountId}-price`} aria-label="Limit price" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /><span>GNOT</span></div>}
				<div className="amount-input"><label htmlFor={amountId}>{sell ? 'Shares' : limit ? 'Escrow' : 'Amount'}</label><input id={amountId} aria-label="Trade amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={size} onChange={e => setSize(e.target.value)} aria-invalid={!!error} /><span>{sell ? (buyYes ? 'YES' : 'NO') : 'GNOT'}</span></div>
				<QuickAmounts onChoose={quickAmount} disabled={value => !desk.account || (value === 0 && (sell ? held === null : desk.balance === null))} />
				<div className="available"><span>{sell ? 'Wallet shares' : 'Available'}</span><span>{amount(sell ? held : desk.balance, sell ? (buyYes ? 'YES' : 'NO') : 'GNOT')}</span></div>
				{!limit && <dl className="summary live-ticket-summary" aria-live="polite">
					{mode === 'buy-vault' ? <>
						<div><dt>Wallet {buyYes ? 'YES' : 'NO'}</dt><dd>{quote ? amount(quote.desiredShares, 'shares') : '—'}</dd></div>
						<div><dt>Vault {buyYes ? 'NO' : 'YES'}</dt><dd>{quote ? amount(quote.vault.oppositeShares, 'shares') : '—'}</dd></div>
						<div><dt>Complete-set cost</dt><dd>{quote ? amount(acquisitionCost, 'GNOT') : '—'}</dd></div>
					</> : sell ? <>
						<div><dt>Shares offered</dt><dd>{quote ? amount(quote.inputShares, buyYes ? 'YES' : 'NO') : '—'}</dd></div>
						<div className="payout"><dt>Estimated proceeds</dt><dd>{quote ? amount(quote.collateralOut) : '—'} <span>GNOT</span></dd></div>
					</> : <>
						<div><dt>Average execution price</dt><dd>{averagePrice}</dd></div>
						{quote && quote.vault.oppositeShares > 0n && <div><dt>Vault {quote.vault.oppositeIsYes ? 'YES' : 'NO'} if minted</dt><dd>{amount(quote.vault.oppositeShares, quote.vault.oppositeIsYes ? 'YES' : 'NO')}</dd></div>}
						<div><dt>Shares acquired</dt><dd>{quote ? amount(quote.desiredShares, buyYes ? 'YES' : 'NO') : '—'}</dd></div>
						<div><dt>Acquisition cost</dt><dd>{quote ? amount(acquisitionCost, 'GNOT') : '—'}</dd></div>
						<div className="payout"><dt>Gross winning payout</dt><dd>{quote ? amount(quote.desiredShares) : '—'} <span>GNOT</span></dd></div>
					</>}
				</dl>}
				<details className="live-ticket-settings"><summary><Settings2 size={15} aria-hidden="true" /><span>Trade settings</span>{!limit && mode === 'trade' && <span className="live-ticket-slippage">{slippage || '—'}% slippage</span>}<ChevronDown size={15} /></summary><div>
					{!limit && mode === 'trade' && <><label className="live-field">Slippage tolerance · %<input inputMode="decimal" value={slippage} onChange={e => setSlippage(e.target.value)} /></label><label className="live-check"><input type="checkbox" checked={includeBook} onChange={e => setIncludeBook(e.target.checked)} />{unified ? 'Include pooled and individual orders' : 'Include pooled orderbook liquidity'}</label>{includeBook && <label className="live-field">Book-only {sell ? 'minimum' : 'maximum'} price · GNOT/share<input inputMode="decimal" placeholder={sell ? '0.0001' : '0.9999'} value={bookPrice} onChange={e => setBookPrice(e.target.value)} /><small>The aggregate minimum output protects the whole route.</small></label>}{!sell && <label className="live-check"><input type="checkbox" checked={mintFallback} onChange={e => setMintFallback(e.target.checked)} />Allow mint-and-vault fallback for the remainder</label>}{!sell && mintFallback && <p className="live-help">Unfilled collateral mints a complete set after the other venues: acquired shares go to the wallet, opposite shares to the vault. The router refunds instead near market close or when the mint would leave one vault side more than twice the other.</p>}</>}
					<label className="live-field">Recipient<input placeholder={desk.account || 'Your connected account'} value={recipient} onChange={e => setRecipient(e.target.value)} autoComplete="off" /></label>
					{!sell && <p className="live-help">Max leaves a buffer for this action’s configured network and storage fees. Final estimates appear before signing.</p>}
				</div></details>
				{error && <Notice error>{error}</Notice>}
				{!market.open && <Notice>This market is closed for new trades. Review settlement and redemption in your portfolio.</Notice>}
				{!desk.account ? <button className="solid-btn trade-cta" type="button" onClick={() => void desk.connect()}><Wallet size={17} />Connect Adena</button>
					: !limit && loading ? <Busy>Calculating the route…</Busy>
					: <button className="solid-btn trade-cta" type="button" disabled={!canQuote || !size} onClick={limit ? reviewLimit : quote ? reviewQuote : () => void getQuote()}>{limit ? registered ? 'Review pooled liquidity' : 'Review limit order' : quote ? 'Review transaction' : 'Get quote'}<ArrowRight size={16} /></button>}
				{!limit && quote && <button className="reset-link" type="button" onClick={() => void getQuote()}>Refresh quote</button>}
				<p className="live-ticket-footnote">{limit ? 'Your liquidity joins a pooled price level. Claim fills and withdraw remaining inventory in Portfolio.' : mode === 'trade' ? mintFallback && !sell ? 'The mint-and-vault fallback mints only the unfilled remainder. Its opposite shares enter the recipient’s vault.' : 'Automatic vault mint is off. Review the quote before signing with Adena.' : 'Vault withdrawals and proceeds claims unlock after the cooldown shown in your review.'}</p>
				{!limit && mode === 'trade' && unified && includeBook && <p className="live-ticket-footnote">The router checks pooled and individual orders by best price first. Pooled liquidity wins ties. {sell ? 'Remaining shares go to the AMM.' : 'Next it checks the vault, then the AMM.'}</p>}
				</>}
			</div>
		</TradeCard>
		{!limit && quote && <><Panel className="live-ticket-route"><RouteGraph route={quote} market={market} /></Panel><Panel title="Recipient position preview" className="live-ticket-preview"><div className="live-pad"><Payout route={quote} market={market} gasFee={BigInt(desk.manifest?.gas.feeRaw ?? '0')} /></div></Panel></>}
	</div>;
}
