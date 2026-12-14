import { expect, test } from 'bun:test';
import { contracts, markets, urlFor } from '../src/app/catalog';
import { asOf, ranges } from '../src/app/market';
import { historyFor, historyCSV } from '../src/app/history';
import { closeCalendar, contractURL, hundredths, marketFor } from '../src/app/format';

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

test('calendar exports use UTC seconds, escaped text and UTF-8 line limits', () => {
	const title = 'Will the café open in Montréal, Québec; before the deadline?';
	const market = { ...markets[0], title };
	const ics = closeCalendar(
		market,
		market.contracts[0],
		'https://example.org',
		Date.parse('2026-12-14T12:34:56.789Z'),
	);
	expect(ics).toContain('DTSTAMP:20261214T123456Z\r\n');
	expect(ics).toContain('DTSTART:20270101T000000Z\r\n');
	expect(ics.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBeTrue();
	expect(ics.replaceAll('\r\n ', '')).toContain('Montréal\\, Québec\\; before the deadline?');
});

test('ticket input uses hundredths, never floating point or implicit rounding', () => {
	expect(hundredths('0.29')).toBe(29);
	expect(hundredths('.5')).toBe(50);
	expect(hundredths('0,32')).toBe(32);
	expect(hundredths('51')).toBe(5100);
	for (const text of ['', '.', '-1', '0.999', '0,123', '1,2.3', '1e4', '9007199254740992'])
		expect(hundredths(text)).toBeNull();
});
