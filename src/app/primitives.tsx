import type { ReactNode } from 'react';
import { DialogFrame } from './DialogFrame';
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

export function Modal({ title, close, children, className = '' }: { title: string; close: () => void; children: ReactNode; className?: string }) {
	return <DialogFrame title={title} close={close} className={className}>{children}</DialogFrame>;
}
