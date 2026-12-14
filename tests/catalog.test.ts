import { expect, test } from 'bun:test';
import { contracts, markets, urlFor } from '../src/app/catalog';
import { asOf, ranges } from '../src/app/market';
import { historyFor, historyCSV } from '../src/app/history';
import { contractURL, hundredths, marketFor } from '../src/app/format';

test('each contract resolves to one market and one addressable route', () => {
	expect(new Set(contracts.map((c) => c.id)).size).toBe(contracts.length);
	expect(new Set(markets.map(urlFor)).size).toBe(markets.length);
	for (const m of markets)
		for (const c of m.contracts) {
			expect(marketFor(c.id).market).toBe(m);
			expect(new URL(contractURL(m, c), 'https://example.org').searchParams.get('contract')).toBe(c.id);
			expect(c.yes + c.no).toBeGreaterThan(100);
			expect(Date.parse(c.closes)).toBeGreaterThan(asOf);
		}
});

test('history, price change and exports share the same observation times', () => {
	for (const m of markets)
		for (const range of ranges) {
			const series = historyFor(m, range);
			for (const { contract, points } of series) {
				expect(
					points.every(({ value, time }, i) => value > 0 && value < 100 && (!i || time > points[i - 1].time)),
				).toBeTrue();
				expect(points.at(-1)).toEqual({ time: asOf, value: contract.chance });
				if (range === '1D') expect(points[0].value).toBe(contract.chance - contract.change);
			}
			for (const [index, later] of series.entries()) {
				if (!index) continue;
				const earlier = series[index - 1];
				expect(Date.parse(earlier.contract.closes)).toBeLessThan(Date.parse(later.contract.closes));
				expect(
					earlier.points.every((p, i) => p.time === later.points[i].time && p.value <= later.points[i].value),
				).toBeTrue();
			}
			const csv = historyCSV(series).trim().split('\r\n');
			expect(csv).toHaveLength(series[0].points.length + 1);
			expect(csv.at(-1)).toBe([new Date(asOf).toISOString(), ...m.contracts.map((c) => c.chance)].join(','));
		}
});

test('ticket input uses hundredths, never floating point or implicit rounding', () => {
	expect(hundredths('0.29')).toBe(29);
	expect(hundredths('.5')).toBe(50);
	expect(hundredths('51')).toBe(5100);
	for (const text of ['', '.', '-1', '0.999', '1e4', '9007199254740992']) expect(hundredths(text)).toBeNull();
});
