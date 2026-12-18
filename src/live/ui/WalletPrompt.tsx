import { ArrowUpRight, Wallet } from 'lucide-react';
import { AppArt } from '../../app/AppArt';
import type { LiveDesk } from './useLive';
import './wallet-prompt.css';

export function WalletPrompt({ desk, activity = false }: { desk: LiveDesk; activity?: boolean }) {
	const chainId = desk.manifest?.chainId;
	const network = chainId === 'onyx-1' ? 'Onyx testnet' : chainId === 'gnoland-1' ? 'Gno mainnet' : desk.manifest?.label || chainId || 'this network';
	return (
		<div className="wallet-prompt">
			<AppArt name={activity ? 'activity' : 'portfolio'} />
			<h2>{activity ? 'Transaction history' : 'Connect your wallet'}</h2>
			<p>{activity
				? `Connect Adena to track your orders and transactions on ${network}.`
				: `View your positions, open orders, vault balances, and claims on ${network}.`}</p>
			<div className="wallet-actions">
				<button className="solid-btn" onClick={() => void desk.connect()} disabled={!desk.readiness || desk.busy}>
					<Wallet size={18} aria-hidden="true" />Connect Adena
				</button>
				<a className="plain-btn" href="/app/markets/">Try Practice <ArrowUpRight size={16} aria-hidden="true" /></a>
			</div>
		</div>
	);
}
