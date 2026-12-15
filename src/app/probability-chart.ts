/** Display geometry only. This module never creates observations or prices. */
export interface ProbabilityPoint {
	time: number;
	value: number | null;
	detail?: string;
}

export type ProbabilityInterpolation = 'linear' | 'step' | 'points';

export interface ProbabilitySeries {
	id: string;
	label: string;
	color: string;
	points: ProbabilityPoint[];
	interpolation?: ProbabilityInterpolation;
}

export function probabilityAxis(series: ProbabilitySeries[]) {
	const values = series.flatMap(line => line.points.flatMap(point => point.value === null ? [] : [point.value]));
	if (!values.length) return { lo: 0, hi: 100, labels: [0, 25, 50, 75, 100] };
	const min = Math.min(...values), max = Math.max(...values);
	const step = [1, 2, 5, 10, 15, 20, 25].find(n => max - min <= n * 5) ?? 25;
	const lo = Math.max(0, Math.floor((min - step * 0.15) / step) * step);
	const hi = Math.min(100, Math.max(lo + step * 2, Math.ceil((max + step * 0.15) / step) * step));
	const labels: number[] = [];
	for (let value = lo; value <= hi; value += step) labels.push(value);
	return { lo, hi, labels };
}

/** A null observation breaks the path. Point-only histories never join across gaps. */
export function probabilitySegments(points: ProbabilityPoint[], interpolation: ProbabilityInterpolation, x: (index: number) => number, y: (value: number) => number) {
	const segments: Array<{ path: string; first: number; last: number }> = [];
	let segment: (typeof segments)[number] | null = null;
	for (let index = 0; index < points.length; index++) {
		const value = points[index]!.value;
		if (value === null || interpolation === 'points') { segment = null; continue; }
		const px = x(index).toFixed(2), py = y(value).toFixed(2);
		if (!segment) {
			segment = { path: `M${px},${py}`, first: index, last: index };
			segments.push(segment);
		} else {
			segment.path += interpolation === 'step' ? `H${px}V${py}` : `L${px},${py}`;
			segment.last = index;
		}
	}
	return segments;
}
