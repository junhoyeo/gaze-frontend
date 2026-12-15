import type { Contract, Point, Range } from './market';
import { ProbabilityChart } from './ProbabilityChart';

type Line = { contract: Contract; points: Point[] };
type ChartProps = { series: Line[]; selected: string; onSelect: (id: string) => void; range: Range };

/** Practice supplies sample observations; the renderer is also used by Live. */
export function PriceChart({ series, selected, onSelect, range }: ChartProps) {
	return <ProbabilityChart series={series.map(({ contract, points }) => ({ id: contract.id, label: contract.label, color: contract.color, points }))} selected={selected} onSelect={onSelect} range={range} />;
}
