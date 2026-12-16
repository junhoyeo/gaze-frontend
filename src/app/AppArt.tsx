import './styles/art.css';

type Artwork = 'portfolio' | 'activity' | 'watchlist' | 'positions' | 'orders' | 'vault' | 'claims' | 'wallet' | 'practice' | 'success';

/** Decorative Cycles renders. Keep all state and instructions in the surrounding HTML. */
export function AppArt({ name, className = '' }: { name: Artwork; className?: string }) {
	const ring = name === 'activity';
	return (
		<img
			className={`app-art app-art--${name} ${className}`.trim()}
			src={ring ? '/landing/features/time.webp' : `/app/art/${name}.webp`}
			alt=""
			width={ring ? 1120 : name === 'portfolio' ? 1200 : 960}
			height={ring ? 920 : name === 'portfolio' ? 960 : 768}
			decoding="async"
			draggable={false}
		/>
	);
}
