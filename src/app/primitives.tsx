import { useLayoutEffect, useRef, type ReactNode } from 'react';
import {
	ArrowDownRight,
	ArrowUpRight,
	Bitcoin,
	Building2,
	CalendarDays,
	ChartNoAxesCombined,
	Clapperboard,
	Cpu,
	Footprints,
	Landmark,
	Moon,
	Orbit,
	Rocket,
	Smartphone,
	Sun,
	Trophy,
	X,
} from 'lucide-react';
import type { Market } from './market';

const art = {
	'bitcoin-150k': [Bitcoin, 'amber'],
	'lunar-landing': [Moon, 'pearl'],
	'apple-foldable': [Smartphone, 'smoke'],
	'fed-rate-cut': [Landmark, 'blue'],
	marathon: [Footprints, 'lime'],
	'top-film': [Clapperboard, 'pink'],
	'record-heat': [Sun, 'copper'],
	'reusable-rocket': [Rocket, 'indigo'],
	'ai-supercomputer': [Cpu, 'mint'],
} as const;

export const categoryIcons: Record<string, typeof Bitcoin> = {
	Companies: Building2,
	Crypto: Bitcoin,
	Science: Orbit,
	Tech: Cpu,
	Economy: ChartNoAxesCombined,
	Sports: Trophy,
	Culture: Clapperboard,
	Climate: Sun,
};

export function Thumb({ market }: { market: Market }) {
	if (market.slug === 'openai-ceo') {
		return (
			<span className="thumb portrait">
				<img src="/markets/sam-altman.webp" alt="" width="160" height="160" />
			</span>
		);
	}
	const [Icon, color] = art[market.slug as keyof typeof art] ?? [CalendarDays, 'pearl'];
	return (
		<span className={`thumb ${color}`}>
			<Icon aria-hidden="true" />
		</span>
	);
}

export function Change({ value }: { value: number }) {
	const Dir = value > 0 ? ArrowUpRight : ArrowDownRight;
	return (
		<span className={`change ${value > 0 ? 'up' : 'down'}`} title="Change in the last day, in percentage points">
			<Dir size={14} strokeWidth={2.4} aria-hidden="true" />
			<span className="sr-only">{value > 0 ? 'Up' : 'Down'} </span>
			{Math.abs(value)}
			<span className="sr-only"> percentage points in one day</span>
		</span>
	);
}

export function Modal({
	title,
	close,
	children,
	className = '',
}: {
	title: string;
	close: () => void;
	children: ReactNode;
	className?: string;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const el = ref.current!;
		el.showModal();
		el.querySelector<HTMLInputElement>('[data-focus]')?.focus();
		return () => el.close();
	}, []);
	return (
		<dialog
			ref={ref}
			aria-label={title}
			className={`modal ${className}`}
			onCancel={close}
			onClick={(e) => {
				if (e.target === e.currentTarget) close();
			}}
		>
			<div className="modal-body">
				<div className="modal-head">
					<h2>{title}</h2>
					<button type="button" className="icon-btn" aria-label="Close" onClick={close}>
						<X />
					</button>
				</div>
				{children}
			</div>
		</dialog>
	);
}
