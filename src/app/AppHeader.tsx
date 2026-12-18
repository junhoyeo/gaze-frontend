import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, FlaskConical, Globe, Menu, Network, Search, Shapes } from 'lucide-react';
import type { LiveNetwork } from './networks';

export interface AppLink { href: string; label: string; active?: boolean }
interface ModeProps {
	mode: 'practice' | 'live';
	counterpart: 'markets' | 'portfolio';
	liveNetwork?: LiveNetwork;
	busy?: boolean;
}

const marketModes = {
	practice: { label: 'Practice', hint: 'Simulated trades', icon: Shapes },
	onyx: { label: 'Live (Onyx testnet)', hint: 'Test tokens only', icon: FlaskConical },
	mainnet: { label: 'Live (Mainnet)', hint: 'Real GNOT at risk', icon: Globe },
	custom: { label: 'Live (Custom)', icon: Network },
};
const choices = ['practice', 'onyx', 'mainnet'] as const;

export function ModeSwitch({ mode, counterpart, liveNetwork = 'onyx', busy }: ModeProps) {
	const active = mode === 'practice' ? mode : liveNetwork;
	const { label, icon: Icon } = marketModes[active];
	const [open, setOpen] = useState(false);
	const nav = useRef<HTMLElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const id = useId();

	useEffect(() => {
		if (!open) return;
		if (busy) { setOpen(false); return; }
		const dismiss = (event: Event) => {
			if (!nav.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener('pointerdown', dismiss);
		document.addEventListener('focusin', dismiss);
		return () => {
			document.removeEventListener('pointerdown', dismiss);
			document.removeEventListener('focusin', dismiss);
		};
	}, [open, busy]);

	function navigate(event: KeyboardEvent<HTMLElement>) {
		if (event.key === 'Escape' && open) {
			setOpen(false);
			trigger.current?.focus();
			return;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		const links = Array.from(event.currentTarget.querySelectorAll('a'));
		const index = links.findIndex(link => link === event.target);
		const next = event.key === 'ArrowDown' ? index + 1 : Math.max(index, 0) - 1;
		setOpen(true);
		requestAnimationFrame(() => links.at(next % links.length)?.focus());
	}

	return (
		<nav className="mode-switch" aria-label="Market mode" ref={nav} onKeyDown={navigate}>
			<button type="button" className="mode-trigger" data-mode={active} ref={trigger} disabled={busy}
				aria-label={`Market mode: ${label}`} aria-expanded={open && !busy} aria-controls={id}
				onClick={() => setOpen(!open)}>
				<Icon size={16} />{label}<ChevronDown size={14} />
			</button>
			<div className="mode-options" id={id} hidden={!open || busy}>
				{choices.map(key => {
					const { icon: ChoiceIcon, label, hint } = marketModes[key];
					const href = key === 'practice' ? `/app/${counterpart}/` : `/app/live/${counterpart}/?network=${key}`;
					return (
						<div key={key} className="mode-option">
							<a data-mode={key} href={href} aria-describedby={`${id}-${key}`}
								aria-current={key === active ? 'page' : undefined}>
								<ChoiceIcon size={18} aria-hidden="true" />{label}
								{key === active && <Check size={16} aria-hidden="true" />}
							</a>
							<small id={`${id}-${key}`}>{hint}</small>
						</div>
					);
				})}
			</div>
		</nav>
	);
}

/** Each mode supplies its own account, network and market filters. */
export function AppHeader({ mode, liveNetwork, busy, links, account, network, secondary, onSearch, onMenu, counterpart, modeInTitle }: ModeProps & {
	links: AppLink[]; account: ReactNode; network?: ReactNode; secondary?: ReactNode;
	onSearch: () => void; onMenu: () => void; modeInTitle?: boolean;
}) {
	const modes = <ModeSwitch mode={mode} counterpart={counterpart} liveNetwork={liveNetwork} busy={busy} />;
	return (
		<header className="app-header">
			<div className="bar wrap">
				<a href="/" className="brand" aria-label="Gaze home"><img src="/landing/gaze-wordmark.svg" width="107" height="30" alt="Gaze" /></a>
				<nav className="app-navigation" aria-label="Main">
					{links.map(link => <a key={link.href} href={link.href} aria-current={link.active ? 'location' : undefined}>{link.label}</a>)}
				</nav>
				<button className="search-open" aria-haspopup="dialog" aria-keyshortcuts="Meta+k Control+k" onClick={onSearch}>
					<Search size={17} /><span>Search markets</span><kbd>⌘ K</kbd>
				</button>
				{modes}
				{network}
				{account}
				<button className="menu-open icon-btn" onClick={onMenu} aria-label="Open menu"><Menu /></button>
			</div>
			{!modeInTitle && (
				<div className={secondary ? 'category-line' : 'category-line mobile-only'}>
					<div className="shell-secondary wrap">{modes}{secondary}</div>
				</div>
			)}
		</header>
	);
}

export function AppFooter({ children, actions }: { children?: ReactNode; actions: ReactNode }) {
	return (
		<footer className="app-footer wrap">
			<a href="/" aria-label="Gaze home"><img src="/landing/gaze-wordmark.svg" width="70" height="20" alt="Gaze" /></a>
			<a href="/blog/">Research</a>
			<a href="https://github.com/junhoyeo/gaze">GitHub</a>
			{children && <span>{children}</span>}
			{actions}
		</footer>
	);
}
