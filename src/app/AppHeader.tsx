import type { ReactNode } from 'react';
import { Menu, Search } from 'lucide-react';

export interface AppLink { href: string; label: string; active?: boolean }
interface ModeProps { mode: 'practice' | 'live'; counterpart: 'markets' | 'portfolio' }

export function ModeSwitch({ mode, counterpart }: ModeProps) {
	return (
		<nav className="mode-switch" aria-label="Market mode">
			<a href={`/app/${counterpart}/`} aria-current={mode === 'practice' ? 'page' : undefined}>Practice</a>
			<a href={`/app/live/${counterpart}/`} aria-current={mode === 'live' ? 'page' : undefined}>Live</a>
		</nav>
	);
}

/** Each mode supplies its own account, network and market filters. */
export function AppHeader({ mode, links, account, network, secondary, onSearch, onMenu, counterpart, modeInTitle }: ModeProps & {
	links: AppLink[]; account: ReactNode; network?: ReactNode; secondary?: ReactNode;
	onSearch: () => void; onMenu: () => void; modeInTitle?: boolean;
}) {
	const modes = <ModeSwitch mode={mode} counterpart={counterpart} />;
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
