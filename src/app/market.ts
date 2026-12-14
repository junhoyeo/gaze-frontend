export type Outcome = 'yes' | 'no';
export type Direction = 'buy' | 'sell';
export type Range = '1D' | '1W' | '1M' | 'ALL';

/** Chart timestamps are Unix milliseconds. Probabilities are in percentage points. */
export interface Point {
	time: number;
	value: number;
}

/** A dated binary contract. Prices are in hundredths of one practice GNOT. */
export interface Contract {
	id: string;
	label: string;
	closes: string;
	chance: number;
	change: number;
	yes: number;
	no: number;
	color: string;
	volume: number;
}

export interface Market {
	slug: string;
	title: string;
	category: string;
	opened: string;
	contracts: Contract[];
	brief: string;
	about: string;
	rule: string;
	source: { label: string; url: string };
}

// All example markets use the same point in time, regardless of the visitor's clock.
export const asOf = Date.parse('2026-12-14T00:00:00Z');
export const ranges: Range[] = ['1D', '1W', '1M', 'ALL'];
