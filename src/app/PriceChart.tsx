import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Contract, Point, Range } from './market';

type Line = { contract: Contract; points: Point[] };
type ChartProps = { series: Line[]; selected: string; onSelect: (id: string) => void; range: Range };

function tickDate(t: number, range: Range, duration: number) {
	const date = new Date(t);
	if (range === '1D') return `${String(date.getUTCHours()).padStart(2, '0')}:00`;
	return date.toLocaleDateString('en-US', {
		timeZone: 'UTC',
		month: 'short',
		day: duration > 200 * 86400000 ? undefined : 'numeric',
	});
}
function detailDate(t: number) {
	return (
		new Date(t).toLocaleString('en-US', {
			timeZone: 'UTC',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		}) + ' UTC'
	);
}

function priceAxis(series: Line[]) {
	const values = series.flatMap((s) => s.points.map((p) => p.value));
	const min = Math.min(...values),
		max = Math.max(...values);
	const step = [1, 2, 5, 10, 15, 20, 25].find((n) => max - min <= n * 5) ?? 25;
	const lo = Math.max(0, Math.floor((min - step * 0.15) / step) * step);
	const hi = Math.min(100, Math.max(lo + step * 2, Math.ceil((max + step * 0.15) / step) * step));
	const labels = [];
	for (let p = lo; p <= hi; p += step) labels.push(p);
	return { lo, hi, labels };
}

export function PriceChart({ series, selected, onSelect, range }: ChartProps) {
	const [width, setWidth] = useState(760);
	const [cursor, setCursor] = useState<number | null>(null);
	const wrap = useRef<HTMLDivElement>(null);
	const chart = useId().replaceAll(':', '');
	useEffect(() => {
		const el = wrap.current!;
		const observer = new ResizeObserver(() => setWidth(el.clientWidth || 760));
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const points = series[0].points,
		last = points.length - 1;
	const hover = cursor !== null;
	const index = Math.min(last, cursor ?? last);
	const stamp = points[index].time;
	const ticks = width < 400 ? 3 : width < 650 ? 4 : 6;
	const height = width < 560 ? 190 : 262;
	const left = 2,
		top = 16,
		baseline = height - 32,
		right = width - 48;
	const { lo, hi, labels } = priceAxis(series);
	const x = (i: number) => left + (i / last) * (right - left);
	const y = (price: number) => baseline - ((price - lo) / (hi - lo)) * (baseline - top);
	const position = x(index);
	const totalTime = points[last].time - points[0].time;
	const move = (e: PointerEvent<HTMLDivElement>) => {
		const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
		setCursor(Math.max(0, Math.min(last, Math.round(((px - left) / (right - left)) * last))));
	};
	function navigate(event: KeyboardEvent<HTMLDivElement>) {
		const key = event.key;
		if (key === 'Escape') {
			setCursor(null);
			return;
		}
		if (!['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'Home', 'End'].includes(key)) return;
		event.preventDefault();
		const n = key === 'Home' ? 0 : key === 'End' ? last : index + (['ArrowRight', 'ArrowUp'].includes(key) ? 1 : -1);
		setCursor(Math.max(0, Math.min(last, n)));
	}
	const label = series.map((s) => `${s.contract.label}: ${s.points[index].value}%`).join(', ');
	return (
		<section className="chart" aria-label="Price history">
			<div className="legend">
				{series.map(({ contract: c, points: line }) => (
					<button type="button" onClick={() => onSelect(c.id)} key={c.id} aria-pressed={c.id === selected}>
						<i style={{ background: c.color }} />
						{c.label}
						<strong>{line[index].value}%</strong>
					</button>
				))}
				<img alt="" src="/landing/gaze-wordmark.svg" width="68" height="19" />
			</div>
			<div
				className="plot"
				tabIndex={0}
				role="slider"
				aria-label="Chart time, use arrow keys to explore"
				aria-valuemin={0}
				aria-valuemax={last}
				aria-valuenow={index}
				aria-valuetext={`${detailDate(stamp)}. ${label}`}
				ref={wrap}
				onPointerMove={move}
				onPointerDown={move}
				onPointerLeave={() => setCursor(null)}
				onBlur={() => setCursor(null)}
				onKeyDown={navigate}
			>
				<svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
					{labels.map((v) => (
						<g key={v}>
							<path d={`M${left} ${y(v)}H${right + 5}`} stroke="#383d49" strokeDasharray="2 5" />
							<text x={width - 1} y={y(v) + 4} textAnchor="end">
								{v}%
							</text>
						</g>
					))}
					{Array.from({ length: ticks }, (_, i) => {
						const k = Math.round((i * last) / (ticks - 1));
						return (
							<text
								key={k}
								x={x(k)}
								y={height - 5}
								textAnchor={i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle'}
							>
								{tickDate(points[k].time, range, totalTime)}
							</text>
						);
					})}
					{series.map(({ contract: c, points: line }) => {
						const d = line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
						const fill = `${chart}-${c.id}`;
						return (
							<g key={c.id}>
								<defs>
									<linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
										<stop offset="0%" stopColor={c.color} stopOpacity="0.14" />
										<stop offset="100%" stopColor={c.color} stopOpacity="0" />
									</linearGradient>
								</defs>
								<path d={`${d}L${right} ${baseline}H${left}Z`} fill={`url(#${fill})`} />
								<path
									d={d}
									fill="none"
									stroke={c.color}
									strokeWidth={c.id === selected ? 2.35 : 2}
									strokeLinejoin="round"
									strokeLinecap="round"
								/>
							</g>
						);
					})}
					{hover && <path d={`M${position} 3V${baseline}`} stroke="#99a2b9" strokeDasharray="4 4" />}
					{series.map(({ contract: c, points: line }) => (
						<g key={c.id} transform={`translate(${position},${y(line[index].value)})`}>
							<circle r={9} fill={c.color} opacity={0.15} />
							<circle r={4.5} fill={c.color} stroke="#090a0d" strokeWidth={1.25} />
						</g>
					))}
				</svg>
				{hover && (
					<div
						className="chart-tooltip"
						style={{
							left: Math.min(Math.max(8, position < width / 2 ? position + 16 : position - 201), width - 192),
						}}
					>
						<time>{detailDate(stamp)}</time>
						{series.map(({ contract: c, points: line }) => (
							<div key={c.id}>
								<i style={{ background: c.color }} />
								{c.label}
								<b>{line[index].value}%</b>
							</div>
						))}
					</div>
				)}
			</div>
		</section>
	);
}
