import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Range } from './market';
import { probabilityAxis, probabilitySegments, type ProbabilitySeries } from './probability-chart';
import './probability-chart.css';

interface ProbabilityChartProps {
	/** Series share their observation timestamps; gaps are represented by null values. */
	series: ProbabilitySeries[];
	selected: string;
	onSelect?: (id: string) => void;
	range: Range;
	selectedIndex?: number;
	onInspect?: (index: number) => void;
	className?: string;
	sliderLabel?: string;
	formatValue?: (value: number | null) => string;
}

function tickDate(time: number, range: Range, duration: number) {
	const date = new Date(time);
	if (duration < 90_000) return date.toISOString().slice(11, 19);
	if (range === '1D' || duration < 2 * 86_400_000) return date.toISOString().slice(11, 16);
	return date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: duration > 200 * 86_400_000 ? undefined : 'numeric' });
}

function detailDate(time: number) {
	return new Date(time).toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) + ' UTC';
}

const defaultFormat = (value: number | null) => value === null ? 'Unavailable' : `${value}%`;

/** Shared market-chart presentation. Its caller supplies every observed value. */
export function ProbabilityChart({ series, selected, onSelect, range, selectedIndex, onInspect, className = '', sliderLabel = 'Chart time, use arrow keys to explore', formatValue = defaultFormat }: ProbabilityChartProps) {
	const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
	const [cursor, setCursor] = useState<number | null>(null);
	const wrap = useRef<HTMLDivElement>(null);
	const chart = useId().replaceAll(':', '');
	const points = series[0]?.points ?? [];
	const last = points.length - 1;
	useLayoutEffect(() => {
		const element = wrap.current;
		if (!element) return;
		const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [points.length > 0]);
	if (!points.length) return <section className={'chart ' + className} aria-label="Price history"><p className="live-help">No price observations in this period.</p></section>;
	const index = Math.max(0, Math.min(last, cursor ?? selectedIndex ?? last));
	const point = points[index]!;
	const stamp = point.time;
	const left = 2, top = 16, baseline = height - 32, right = Math.max(left + 1, width - 48);
	const { lo, hi, labels } = probabilityAxis(series);
	const totalTime = points[last]!.time - points[0]!.time;
	const x = (i: number) => last === 0 ? left + (right - left) / 2 : left + (totalTime > 0 ? (points[i]!.time - points[0]!.time) / totalTime : i / last) * (right - left);
	const y = (value: number) => baseline - ((value - lo) / (hi - lo)) * (baseline - top);
	const position = x(index);
	const tickCount = Math.min(points.length, width < 400 ? 3 : width < 650 ? 4 : range === '1W' ? 8 : range === '1D' ? 7 : 6);
	function inspect(next: number) { setCursor(next); onInspect?.(next); }
	function move(event: PointerEvent<HTMLDivElement>) {
		const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
		let closest = 0;
		for (let i = 1; i <= last; i++) if (Math.abs(x(i) - px) < Math.abs(x(closest) - px)) closest = i;
		inspect(closest);
	}
	function navigate(event: KeyboardEvent<HTMLDivElement>) {
		if (event.key === 'Escape') { setCursor(null); return; }
		const page = Math.max(1, Math.round(last / 10));
		const target = new Map([['ArrowRight', index + 1], ['ArrowUp', index + 1], ['ArrowLeft', index - 1], ['ArrowDown', index - 1], ['PageUp', index + page], ['PageDown', index - page], ['Home', 0], ['End', last]]).get(event.key);
		if (target === undefined) return;
		event.preventDefault(); inspect(Math.max(0, Math.min(last, target)));
	}
	const label = series.map(line => `${line.label}: ${formatValue(line.points[index]?.value ?? null)}`).join(', ');
	return <section className={'chart ' + className} aria-label="Price history">
		<div className="legend">
			{series.map(line => {
				const content = <><i style={{ background: line.color }} />{line.label}<strong>{formatValue(line.points[index]?.value ?? null)}</strong></>;
				return onSelect ? <button type="button" onClick={() => onSelect(line.id)} key={line.id} aria-pressed={line.id === selected}>{content}</button> : <span key={line.id} className="chart-series">{content}</span>;
			})}
			<img alt="" src="/landing/gaze-wordmark.svg" width="68" height="19" />
		</div>
		<div className="plot" tabIndex={0} role="slider" aria-label={sliderLabel} aria-valuemin={0} aria-valuemax={last} aria-valuenow={index} aria-valuetext={`${detailDate(stamp)}. ${point.detail ? point.detail + '. ' : ''}${label}`} ref={wrap} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setCursor(null)} onBlur={() => setCursor(null)} onKeyDown={navigate}>
			{width > 0 && <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
				{labels.map(value => <g key={value}><path d={`M${left} ${y(value)}H${right + 5}`} stroke="#383d49" strokeDasharray="2 5" /><text x={width - 1} y={y(value) + 4} textAnchor="end">{value}%</text></g>)}
				{Array.from({ length: tickCount }, (_, i) => {
					const k = tickCount === 1 ? 0 : Math.round(i * last / (tickCount - 1));
					return <text key={k} x={x(k)} y={height - 5} textAnchor={tickCount === 1 ? 'middle' : i === 0 ? 'start' : i === tickCount - 1 ? 'end' : 'middle'}>{tickDate(points[k]!.time, range, totalTime)}</text>;
				})}
				{series.map(line => {
					const fill = `${chart}-${line.id}`;
					const interpolation = line.interpolation ?? 'linear';
					const segments = probabilitySegments(line.points, interpolation, x, y);
					return <g key={line.id}>
						<defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={line.color} stopOpacity="0.14" /><stop offset="100%" stopColor={line.color} stopOpacity="0" /></linearGradient></defs>
						{segments.map(segment => <g key={segment.first}><path d={`${segment.path}L${x(segment.last)} ${baseline}H${x(segment.first)}Z`} fill={`url(#${fill})`} /><path d={segment.path} fill="none" stroke={line.color} strokeWidth={line.id === selected ? 2.35 : 2} strokeLinejoin="round" strokeLinecap="round" /></g>)}
						{interpolation !== 'linear' && line.points.map((observation, i) => observation.value === null ? null : <circle key={i} cx={x(i)} cy={y(observation.value)} r={interpolation === 'points' ? 3 : 2} fill={line.color} />)}
					</g>;
				})}
				{cursor !== null && <path d={`M${position} 3V${baseline}`} stroke="#99a2b9" strokeDasharray="4 4" />}
				{series.map(line => {
					const value = line.points[index]?.value;
					return value == null ? null : <g key={line.id} transform={`translate(${position},${y(value)})`}><circle r={9} fill={line.color} opacity={0.15} /><circle r={4.5} fill={line.color} stroke="#090a0d" strokeWidth={1.25} /></g>;
				})}
			</svg>}
			{cursor !== null && <div className="chart-tooltip" style={{ left: Math.max(0, Math.min(Math.max(8, position < width / 2 ? position + 16 : position - 201), width - 192)) }}>
				<time dateTime={new Date(stamp).toISOString()}>{detailDate(stamp)}</time>
				{point.detail && <span>{point.detail}</span>}
				{series.map(line => <div key={line.id}><i style={{ background: line.color }} />{line.label}<b>{formatValue(line.points[index]?.value ?? null)}</b></div>)}
			</div>}
		</div>
	</section>;
}
