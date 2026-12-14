import { asOf, type Contract, type Market, type Point, type Range } from './market';

const hour = 3_600_000;
const day = 24 * hour;
const span = { '1D': day, '1W': 7 * day, '1M': 30 * day, ALL: Infinity } as const;
const interval = { '1D': hour / 4, '1W': hour, '1M': hour * 3, ALL: day } as const;

// Shared anchors make the same timestamp mean the same thing at every zoom.
// These are illustrative practice paths, never exchange data.
const paths: Record<string, number[]> = {
	'openai-2027': [
		17, 9, 11, 10, 12, 8, 19, 14, 16, 13, 23, 18, 28, 26, 14, 12, 16, 9, 10, 14, 8, 11, 7, 5, 7, 3, 4, 5, 7, 6,
	],
	'openai-2028': [
		33, 29, 34, 33, 38, 42, 37, 31, 34, 42, 43, 39, 45, 52, 50, 38, 36, 45, 37, 32, 35, 28, 33, 37, 29, 27, 34, 31,
		30, 29,
	],
};

function noise(seed: number, tick: number): number {
	let n = Math.imul(seed ^ tick, 0x45d9f3b);
	n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
	return ((n ^ (n >>> 16)) >>> 0) / 0x80000000 - 1;
}

function seriesValue(c: Contract, start: number, t: number) {
	if (t === asOf) return c.chance;
	const prev = c.chance - c.change;
	const elapsed = t - start;
	const seed = Array.from(c.id).reduce((s, char) => Math.imul(31, s) + char.charCodeAt(0), 7);
	const mix = (a: number, b: number, w: number) => a * (1 - w) + b * w;
	const wiggle = (step: number) => {
		const f = elapsed / step;
		const i = Math.floor(f);
		return mix(noise(seed + step, i), noise(seed + step, i + 1), f - i);
	};
	let value: number;
	if (t >= asOf - day) {
		const fraction = (t - asOf + day) / day;
		value =
			mix(prev, c.chance, fraction) +
			Math.sin(fraction * Math.PI) * (1.8 * wiggle(hour * 3) + wiggle(hour) + 0.55 * wiggle(hour / 4));
	} else {
		const anchors = paths[c.id];
		const progress = elapsed / (asOf - day - start);
		let trend = prev;
		if (anchors) {
			const index = progress * (anchors.length - 1);
			trend = mix(anchors[Math.floor(index)], anchors[Math.ceil(index)], index % 1);
		} else {
			trend += (1 - progress) * 23 * noise(seed, 2) + Math.sin(progress * Math.PI) * 14 * wiggle(22 * day);
		}
		const amplitude = Math.min(1, (asOf - day - t) / (2 * day));
		value =
			trend + amplitude * (4 * wiggle(4 * day) + 2.1 * wiggle(day) + 1.1 * wiggle(hour * 5) + 0.7 * wiggle(hour));
	}
	return Math.max(1, Math.min(99, Math.round(value * 10) / 10));
}

export function historyFor(market: Market, range: Range) {
	const opened = Date.parse(market.opened);
	const from = Math.max(opened, asOf - span[range]);
	const step = Math.min(interval[range], (asOf - from) / 90);
	const count = Math.round((asOf - from) / step);
	// Deadlines are nested and listed earliest first. A later date includes
	// every event that would settle Yes by the previous date.
	const earlier: number[] = [];
	return market.contracts.map((contract) => {
		const points: Point[] = Array.from({ length: count + 1 }, (_, i) => {
			const time = from + Math.round(((asOf - from) * i) / count);
			const value = Math.max(earlier[i] ?? 0, seriesValue(contract, opened, time));
			earlier[i] = value;
			return { time, value };
		});
		return { contract, points };
	});
}

export function historyCSV(series: ReturnType<typeof historyFor>) {
	const head = ['Time (UTC)', ...series.map(({ contract }) => `${contract.label} (%)`)];
	const rows = series[0].points.map(({ time }, index) => [
		new Date(time).toISOString(),
		...series.map((s) => s.points[index].value),
	]);
	return [head, ...rows].map((row) => row.join(',')).join('\r\n') + '\r\n';
}
