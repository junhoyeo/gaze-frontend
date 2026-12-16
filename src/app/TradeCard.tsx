import type { ReactNode, Ref } from 'react';
import { Check } from 'lucide-react';

type Side = 'yes' | 'no';
type Direction = 'buy' | 'sell';

/** Presentation only. Practice and Live keep separate amounts, quotes and execution. */
export function TradeCard({ children, outcome, label = 'Order ticket', className = '', elementRef }: {
	children: ReactNode;
	outcome: Side;
	label?: string;
	className?: string;
	elementRef?: Ref<HTMLElement>;
}) {
	return <section ref={elementRef} className={`ticket ${outcome === 'yes' ? 'positive' : 'negative'} ${className}`} aria-label={label}>{children}</section>;
}

export function TradeDirectionTabs({ direction, onChange, disabled }: {
	direction: Direction;
	onChange: (direction: Direction) => void;
	disabled?: (direction: Direction) => boolean;
}) {
	return <div className="trade-tabs" role="group" aria-label="Trade direction">{(['buy', 'sell'] as const).map(action => <button key={action} type="button" aria-pressed={direction === action} disabled={disabled?.(action)} onClick={() => onChange(action)}>{action === 'buy' ? 'Buy' : 'Sell'}</button>)}</div>;
}

export function OutcomeSelector({ outcome, onChange, labels, prices, accessibleLabels }: {
	outcome: Side;
	onChange: (outcome: Side) => void;
	labels: Record<Side, string>;
	prices?: Record<Side, ReactNode>;
	accessibleLabels?: Record<Side, string>;
}) {
	return <div className="select-side" role="group" aria-label="Selected outcome">
		{(['yes', 'no'] as const).map(side => (
			<button key={side} type="button" className={side} aria-label={accessibleLabels?.[side]} aria-pressed={side === outcome} onClick={() => onChange(side)}>
				{side === outcome && <Check size={15} strokeWidth={2.4} aria-hidden="true" />}
				{labels[side]}{prices && <> <b>{prices[side]}</b></>}
			</button>
		))}
	</div>;
}

export function QuickAmounts({ onChoose, disabled }: {
	onChoose: (amount: number) => void;
	disabled?: (amount: number) => boolean;
}) {
	return <div className="shortcuts">{[1, 10, 50, 100, 0].map(value => <button key={value} type="button" disabled={disabled?.(value)} onClick={() => onChoose(value)}>{value ? `+${value}` : 'Max'}</button>)}</div>;
}
