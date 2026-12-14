import type { Contract, Market, Outcome } from './market';
import { markets, urlFor } from './catalog';

const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const integer = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const datetime = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
});

export const number = (n: number) => integer.format(n);
export const money = (n: number) => amount.format(n / 100);
export const dayLabel = (d: number | string) => date.format(new Date(d));
export const tradeTime = (d: number) => datetime.format(d);
export const sideName = (outcome: Outcome) => (outcome === 'yes' ? 'Yes' : 'No');

export function contractURL(m: Market, c: Contract, outcome?: Outcome) {
	const url = new URLSearchParams({ contract: c.id });
	if (outcome) url.set('side', outcome);
	return `${urlFor(m)}?${url}`;
}

export function marketFor(id: string) {
	const market = markets.find((m) => m.contracts.some((c) => c.id === id));
	if (!market) throw new Error('Unknown contract');
	return { market, contract: market.contracts.find((c) => c.id === id)! };
}

// Parse a UI decimal directly so 0.29 GNOT never turns into 28 price units.
export function hundredths(text: string): number | null {
	const input = text.replace(',', '.');
	if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(input)) return null;
	const [whole, fraction = ''] = input.split('.');
	const value = Number(whole + fraction.padEnd(2, '0'));
	return Number.isSafeInteger(value) ? value : null;
}

// iCalendar dates use UTC seconds. Fold content lines at 75 UTF-8 bytes, including the continuation space.
export function closeCalendar(market: Market, c: Contract, origin: string, now: number) {
	const stamp = (ms: number) =>
		new Date(ms)
			.toISOString()
			.replace(/[-:]/g, '')
			.replace(/\.\d{3}Z$/, 'Z');
	const title = market.title.replace(/[\\,;]/g, '\\$&').replace(/\r?\n/g, '\\n');
	const when = Date.parse(c.closes);
	const encoder = new TextEncoder();
	function fold(line: string) {
		let result = '',
			bytes = 0;
		for (const char of line) {
			const width = encoder.encode(char).length;
			if (bytes + width > 75) {
				result += '\r\n ';
				bytes = 1;
			}
			result += char;
			bytes += width;
		}
		return result;
	}
	return [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Gaze//Markets//EN',
		'BEGIN:VEVENT',
		`UID:${c.id}@gazeprotocol.org`,
		`DTSTAMP:${stamp(now)}`,
		`DTSTART:${stamp(when)}`,
		`DTEND:${stamp(when + 60000)}`,
		`SUMMARY:Gaze practice market closes: ${title}`,
		`URL:${origin}${contractURL(market, c)}`,
		'END:VEVENT',
		'END:VCALENDAR',
		'',
	]
		.map(fold)
		.join('\r\n');
}

export function download(text: string, type: string, filename: string) {
	const href = URL.createObjectURL(new Blob([text], { type }));
	const a = document.createElement('a');
	a.href = href;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(href), 1000);
}
