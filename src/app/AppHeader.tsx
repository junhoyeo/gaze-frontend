import type { ReactNode } from 'react';
import { Menu, Search } from 'lucide-react';
import './styles/shell.css';

export interface AppLink { href: string; label: string; active?: boolean }

/** Presentation only: each mode supplies its own account, navigation and search. */
export function AppHeader({ mode, links, account, secondary, onSearch, onMenu, counterpart = 'markets', liveLabel = 'Live (Onyx Testnet)' }: {
	mode: 'practice' | 'live'; links: AppLink[]; account: ReactNode; secondary: ReactNode;
	onSearch: () => void; onMenu: () => void; counterpart?: 'markets' | 'portfolio'; liveLabel?: string;
}) {
	return <header className="app-header">
		<div className="bar wrap">
			<a href="/" className="brand" aria-label="Gaze home"><img src="/landing/gaze-wordmark.svg" width="103" height="29" alt="Gaze" /></a>
			<nav className="primary" aria-label="Main">{links.map(link => <a key={link.href} href={link.href} aria-current={link.active ? 'location' : undefined} className={link.active ? 'current' : ''}>{link.label}</a>)}</nav>
			<button className="search-open" aria-haspopup="dialog" aria-keyshortcuts="Meta+k Control+k" onClick={onSearch}><Search size={17} /><span>Search markets</span><kbd>⌘ K</kbd></button>
			{account}
			<button className="menu-open icon-btn" onClick={onMenu} aria-label="Open menu"><Menu /></button>
		</div>
		<div className="category-line"><div className="shell-secondary wrap">
			<nav className="mode-switch" aria-label="Market mode">
				<a href={`/app/${counterpart}/`} aria-current={mode === 'practice' ? 'page' : undefined}>Practice</a>
				<a href={`/app/live/${counterpart}/`} aria-current={mode === 'live' ? 'page' : undefined}>{liveLabel}</a>
			</nav>
			{secondary}
		</div></div>
	</header>;
}

export function AppFooter({ children, actions }: { children: ReactNode; actions: ReactNode }) {
	return <footer className="app-footer wrap"><a href="/" aria-label="Gaze home"><img src="/landing/gaze-wordmark.svg" width="77" height="22" alt="Gaze" /></a><span>{children}</span>{actions}</footer>;
}
