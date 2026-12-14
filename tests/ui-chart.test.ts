import { describe, expect, test } from 'bun:test';
import { probabilityAxis, probabilitySegments, type ProbabilityPoint, type ProbabilitySeries } from '../src/app/probability-chart';

type Coordinate = [number, number];
/** Interpret SVG segments so assertions concern drawn edges, not string formatting. */
function edges(path: string): Array<{ from: Coordinate; to: Coordinate }> {
	const result: Array<{ from: Coordinate; to: Coordinate }> = [];
	let current: Coordinate = [0, 0];
	for (const match of path.matchAll(/([MLHV])(-?\d+(?:\.\d+)?)(?:,(-?\d+(?:\.\d+)?))?/g)) {
		const kind = match[1], a = Number(match[2]), b = Number(match[3]);
		const next: Coordinate = kind === 'H' ? [a, current[1]] : kind === 'V' ? [current[0], a] : [a, b];
		if (kind !== 'M') result.push({ from: current, to: next });
		current = next;
	}
	return result;
}
const series = (points: ProbabilityPoint[]): ProbabilitySeries[] => [{ id: 'yes', label: 'YES', color: '#56e8c3', points }];

describe('Observed probability charts', () => {
	for (const mode of ['linear', 'step'] as const) {
		test(`${mode} lines and fill bounds stop at missing observations`, () => {
			const points = [{ time: 0, value: 20 }, { time: 2, value: 25 }, { time: 5, value: null }, { time: 8, value: 70 }, { time: 20, value: 75 }];
			const drawable = probabilitySegments(points, mode, index => points[index]!.time, value => value);
			expect(drawable).toHaveLength(2);
			for (const segment of drawable) {
				// The renderer closes each filled area at these observation bounds.
				expect(points.slice(segment.first, segment.last + 1).every(point => point.value !== null)).toBe(true);
				expect(points[segment.last]!.time <= 2 || points[segment.first]!.time >= 8).toBe(true);
				for (const edge of edges(segment.path)) expect(Math.max(edge.from[0], edge.to[0]) <= 2 || Math.min(edge.from[0], edge.to[0]) >= 8).toBe(true);
			}
		});
	}

	test('committed steps hold the last price over irregular intervals and change only at an observation', () => {
		const points = [{ time: 0, value: 20 }, { time: 4, value: 80 }, { time: 35, value: 45 }];
		const drawn = probabilitySegments(points, 'step', index => points[index]!.time, value => value).flatMap(segment => edges(segment.path));
		expect(drawn.filter(edge => edge.from[0] !== edge.to[0]).map(edge => [edge.from, edge.to])).toEqual([[[0, 20], [4, 20]], [[4, 80], [35, 80]]]);
		for (const edge of drawn.filter(edge => edge.from[1] !== edge.to[1])) {
			expect(edge.from[0]).toBe(edge.to[0]);
			expect(points.some(point => point.time === edge.to[0] && point.value === edge.to[1])).toBe(true);
		}
	});

	test('incomplete coverage produces no joining line or area and retains supplied observations', () => {
		const points = [{ time: 1, value: 20 }, { time: 10, value: 80 }, { time: 30, value: null }];
		const supplied = structuredClone(points);
		expect(probabilitySegments(points, 'points', index => points[index]!.time, value => value)).toEqual([]);
		expect(points).toEqual(supplied);
	});

	test('leading and trailing gaps do not extend a price beyond its observed interval', () => {
		const points = [{ time: 0, value: null }, { time: 5, value: 35 }, { time: 11, value: 40 }, { time: 20, value: null }];
		const [segment] = probabilitySegments(points, 'step', index => points[index]!.time, value => value);
		expect(points[segment!.first]!.time).toBe(5);
		expect(points[segment!.last]!.time).toBe(11);
		for (const edge of edges(segment!.path)) expect([edge.from[0], edge.to[0]].every(time => time >= 5 && time <= 11)).toBe(true);
	});

	test('single observations at zero, interior and one hundred percent have finite, nonempty scales', () => {
		for (const value of [0, 40, 100]) {
			const points = [{ time: 7, value }], axis = probabilityAxis(series(points));
			expect(axis.lo).toBeGreaterThanOrEqual(0); expect(axis.hi).toBeLessThanOrEqual(100);
			expect(axis.hi).toBeGreaterThan(axis.lo); expect(value).toBeGreaterThanOrEqual(axis.lo); expect(value).toBeLessThanOrEqual(axis.hi);
			const segments = probabilitySegments(points, 'step', () => 150, price => (price - axis.lo) / (axis.hi - axis.lo));
			expect(segments).toHaveLength(1); expect(edges(segments[0]!.path)).toEqual([]);
			expect(segments[0]!.path).not.toMatch(/NaN|Infinity/); expect(axis.labels.every(Number.isFinite)).toBe(true);
		}
	});

	test('unavailable prices are not treated as zero and all-null histories draw nothing', () => {
		const nullable = [{ time: 0, value: null }, { time: 5, value: 60 }, { time: 9, value: 65 }];
		expect(probabilityAxis(series(nullable)).lo).toBeGreaterThan(0);
		const missing = nullable.map(point => ({ ...point, value: null }));
		expect(probabilitySegments(missing, 'step', index => index, value => value)).toEqual([]);
		const axis = probabilityAxis(series(missing));
		expect(axis.hi).toBeGreaterThan(axis.lo); expect(axis.labels.every(Number.isFinite)).toBe(true);
	});
});
