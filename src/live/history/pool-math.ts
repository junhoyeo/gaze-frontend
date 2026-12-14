/** Exact read-only mirrors of the pinned protocol's pooled position view formulas.
 * Inputs come from successful versioned execution checkpoints, never from historical qeval.
 */
export interface BookCycle {
  scale: number; product: bigint; segmentDepth: bigint; segmentEarned: bigint; earned: bigint;
  sums: Record<string, bigint>;
}
export interface BookStake {
  cycle: string; amount: bigint; product: bigint; sum: bigint; scale: number; taken: bigint; accrued: bigint;
}
export interface BookPool {
  cycle: string; inventory: bigint; earned: bigint; claimed: bigint;
  cycles: Record<string, BookCycle>; positions: Record<string, BookStake>;
}
export interface VaultStake {
  amount: bigint; product: bigint; sum: bigint; time: bigint; scale: number;
  pending: bigint; pendingRewards: bigint | null; claimed: bigint; score: bigint; realized: boolean;
}
export interface VaultSide {
  total: bigint; product: bigint; scale: number; sums: Record<string, bigint>; times: Record<string, bigint>;
  collateral: bigint; award: { pot: bigint; exposure: bigint; dt: bigint };
}
const BOOK_FINE = 10n ** 18n, BOOK_MIN_PRODUCT = 10n ** 36n, VAULT_FINE = 10n ** 36n, FACTOR = 10n ** 9n;
const min = (a: bigint, b: bigint) => a < b ? a : b;
function subtract(a: bigint, b: bigint): bigint { if (b > a) throw new Error('Checkpoint subtraction would underflow.'); return a - b; }
function ceilDiv(a: bigint, b: bigint): bigint { if (a < 0n || b <= 0n) throw new Error('Invalid pooled ratio.'); return a === 0n ? 0n : (a - 1n) / b + 1n; }
function scalePower(gap: number): bigint { if (!Number.isSafeInteger(gap) || gap < 0 || gap > 9) throw new Error('Invalid bounded scale gap.'); return FACTOR ** BigInt(gap); }
function folded(cycle: BookCycle, depth: bigint): { last: bigint; product: bigint; scale: number } {
  let last = cycle.sums[String(cycle.scale)] ?? 0n;
  if (cycle.earned === cycle.segmentEarned) return { last, product: cycle.product, scale: cycle.scale };
  last += ceilDiv(cycle.product * subtract(cycle.earned, cycle.segmentEarned), cycle.segmentDepth);
  if (depth === 0n) return { last, product: 0n, scale: cycle.scale };
  let numerator = cycle.product * depth, product = ceilDiv(numerator, cycle.segmentDepth), scale = cycle.scale, count = 0;
  while (product < BOOK_MIN_PRODUCT) { if (++count > 9) throw new Error('Book fold exceeds uint256 rescaling bound.'); numerator *= FACTOR; product = ceilDiv(numerator, cycle.segmentDepth); scale++; }
  return { last, product, scale };
}
function bookGain(cycle: BookCycle, stake: BookStake, depth: bigint): bigint {
  if (stake.amount === 0n) return 0n;
  const view = folded(cycle, depth), gap = view.scale - stake.scale;
  if (gap < 0) throw new Error('Book checkpoint scale precedes owner snapshot.');
  const sumAfter = (scale: number) => scale === cycle.scale ? view.last : scale > cycle.scale ? 0n : cycle.sums[String(scale)] ?? 0n;
  const exact = Math.min(gap, 3);
  let growth = subtract(sumAfter(stake.scale), stake.sum) * scalePower(exact);
  for (let j = 1; j <= exact; j++) growth += sumAfter(stake.scale + j) * scalePower(exact - j);
  for (let j = 4; j <= Math.min(gap, 6); j++) growth += ceilDiv(sumAfter(stake.scale + j), scalePower(j - 3));
  return ceilDiv(stake.amount * growth, stake.product * scalePower(exact));
}
export function bookPosition(pool: BookPool, stake: BookStake): { remaining: bigint; pending: bigint } {
  let remaining = 0n, gained = 0n;
  if (stake.amount > 0n) {
    const cycle = pool.cycles[stake.cycle]; if (!cycle) throw new Error('Required book cycle checkpoint is missing.');
    const current = stake.cycle === pool.cycle, depth = current ? pool.inventory : 0n;
    if (current) {
      const view = folded(cycle, depth), gap = view.scale - stake.scale;
      if (gap < 0) throw new Error('Book checkpoint scale precedes owner snapshot.');
      if (gap <= 6) remaining = min(ceilDiv(ceilDiv(stake.amount * view.product, stake.product), scalePower(gap)) / BOOK_FINE, pool.inventory);
    }
    gained = subtract(bookGain(cycle, stake, depth), stake.taken);
  }
  return { remaining, pending: min((stake.accrued + gained) / BOOK_FINE, subtract(pool.earned, pool.claimed)) };
}
function growth(values: Record<string, bigint>, currentScale: number, stakeScale: number, snapshot: bigint): bigint {
  if (currentScale < stakeScale) throw new Error('Vault checkpoint scale precedes active owner snapshot.');
  let result = subtract(values[String(stakeScale)] ?? 0n, snapshot);
  for (let j = 1; j <= Math.min(currentScale - stakeScale, 8); j++) result += (values[String(stakeScale + j)] ?? 0n) / scalePower(j);
  return result;
}
export function vaultPosition(side: VaultSide, stake: VaultStake): { shares: bigint; proceeds: bigint | null; rewards: bigint | null; claimable: bigint } {
  let shares = 0n, gain = 0n, score = stake.score;
  if (stake.amount > 0n) {
    const gap = side.scale - stake.scale; if (gap < 0) throw new Error('Vault checkpoint scale precedes active owner snapshot.');
    if (gap <= 8) shares = stake.amount * side.product / stake.product / scalePower(gap) / VAULT_FINE;
    const earned = stake.amount * growth(side.sums, side.scale, stake.scale, stake.sum) / (stake.product * VAULT_FINE);
    gain = min(subtract(earned, stake.claimed), side.collateral);
    let timed = growth(side.times, side.scale, stake.scale, stake.time);
    if (side.award.dt > 0n && gap <= 8) {
      const previous = side.times[String(side.scale)] ?? 0n;
      timed += (previous + side.product * side.award.dt) / scalePower(gap) - previous / scalePower(gap);
    }
    score += stake.amount * timed / stake.product;
  }
  const reward = !stake.realized && side.award.exposure > 0n ? side.award.pot * score / side.award.exposure : 0n;
  const claimable = stake.pending + gain + reward;
  if (stake.pendingRewards === null && stake.pending > 0n) return { shares, proceeds: null, rewards: null, claimable };
  const pendingReward = stake.pendingRewards ?? 0n;
  return { shares, proceeds: subtract(stake.pending, pendingReward) + gain, rewards: pendingReward + reward, claimable };
}
