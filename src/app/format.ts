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
export function hundredths(input: string): number | null {
	if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(input)) return null;
	const [whole, fraction = ''] = input.split('.');
	const value = Number(whole + fraction.padEnd(2, '0'));
	return Number.isSafeInteger(value) ? value : null;
}

export function download(text: string, type: string, filename: string) {
	const href = URL.createObjectURL(new Blob([text], { type }));
	const a = document.createElement('a');
	a.href = href;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(href), 1000);
}
