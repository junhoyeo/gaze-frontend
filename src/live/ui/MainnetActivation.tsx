import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { LiveDesk } from './useLive';
import './activation.css';

export function MainnetActivation({ desk }: { desk: LiveDesk }) {
	const waiting = !!desk.pendingRealm;
	const path = desk.pendingRealm && desk.manifest?.realms[desk.pendingRealm];
	return <section className="mainnet-activation" aria-labelledby="activation-title">
		<div className="activation-stack" aria-hidden="true">
			{['plate', 'plate', 'beacon', 'cap'].map((layer, index) =>
				<img key={index} src={`/landing/features/${layer}.webp`} alt="" width="1152" height="648" />)}
		</div>
		<p className="activation-chain">Gno.land <span>gnoland-1</span></p>
		<h1 id="activation-title">{waiting ? 'Mainnet activation' : 'Can’t verify mainnet'}</h1>
		<p className="activation-copy" role="status">{waiting
			? 'Gno.land is reviewing the Gaze contracts. Markets will appear here automatically once the network activates them.'
			: 'Gaze couldn’t verify this deployment. Wallet actions stay off until the checks pass.'}</p>
		{!waiting && desk.error && <p className="activation-error">{desk.error}</p>}
		<div className="activation-actions">
			<button type="button" className="plain-btn" disabled={desk.loading} onClick={() => void desk.checkMainnet()}>
				<RefreshCw size={15} className={desk.loading ? 'live-spin' : ''} />Check again
			</button>
			<a className="solid-btn" href="/app/live/markets/?network=onyx">Explore Onyx testnet <ArrowUpRight size={16} /></a>
		</div>
		{waiting && path && <a className="activation-status" href={`https://gpas.gno.land/?path=${path}`} target="_blank" rel="noreferrer">View package status <ArrowUpRight size={14} /></a>}
	</section>;
}
