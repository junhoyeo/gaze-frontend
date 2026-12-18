import type { LiquidityPosition, LiveMarket } from './types';

const BPS = 10_000n;
/** Locked in the pool by its first deposit (amm.MinimumLiquidity). */
const MINIMUM_LIQUIDITY = 1000n;

export function slippageFloor(value: bigint, slippageBps: number): bigint {
  if (!Number.isSafeInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new Error('Slippage must be 0–9,999 bps.');
  return value * (BPS - BigInt(slippageBps)) / BPS;
}

/** Pool shares behind an LP balance, rounded down exactly as amm.RemoveLiquidity does. */
export function lpShareValue(lp: bigint, supply: bigint, reserveYes: bigint, reserveNo: bigint): { yes: bigint; no: bigint } {
  if (lp <= 0n || supply <= 0n) return { yes: 0n, no: 0n };
  return { yes: lp * reserveYes / supply, no: lp * reserveNo / supply };
}

export interface AddLiquidityPreview {
  usedYes: bigint;
  usedNo: bigint;
  lpMinted: bigint;
  /** Split shares the pool cannot take at its current ratio. They return to the wallet. */
  returnedYes: bigint;
  returnedNo: bigint;
  minYes: bigint;
  minNo: bigint;
}

/**
 * router.ProvideLiquidity with no vault deposit: split collateral into equal YES and NO,
 * then offer both to amm.AddLiquidity at the pool ratio.
 */
export function previewAddLiquidity(collateral: bigint, pool: Pick<LiquidityPosition, 'reserveYes' | 'reserveNo' | 'lpSupply'>, slippageBps: number): AddLiquidityPreview {
  if (collateral <= 0n) throw new Error('Enter a positive GNOT amount.');
  const { reserveYes, reserveNo, lpSupply } = pool;
  let usedYes = collateral, usedNo = collateral, lpMinted: bigint;
  if (lpSupply === 0n) {
    const root = sqrt(collateral * collateral);
    if (root <= MINIMUM_LIQUIDITY) throw new Error('The first deposit must mint more than the locked minimum liquidity.');
    lpMinted = root - MINIMUM_LIQUIDITY;
  } else {
    if (reserveYes <= 0n || reserveNo <= 0n) throw new Error('The pool has no reserves to price a deposit.');
    const noOptimal = collateral * reserveNo / reserveYes;
    if (noOptimal <= collateral) usedNo = noOptimal; else usedYes = collateral * reserveYes / reserveNo;
    const byYes = usedYes * lpSupply / reserveYes, byNo = usedNo * lpSupply / reserveNo;
    lpMinted = byYes < byNo ? byYes : byNo;
    if (lpMinted === 0n) throw new Error('This amount is too small to mint liquidity.');
  }
  return {
    usedYes, usedNo, lpMinted, returnedYes: collateral - usedYes, returnedNo: collateral - usedNo,
    minYes: slippageFloor(usedYes, slippageBps), minNo: slippageFloor(usedNo, slippageBps),
  };
}

export interface RemoveLiquidityPreview {
  yes: bigint;
  no: bigint;
  /** GNOT paid out: merged pairs before resolution, winning shares after fee once resolved. */
  collateral: bigint;
  returnedYes: bigint;
  returnedNo: bigint;
  minYes: bigint;
  minNo: bigint;
  minCollateral: bigint;
}

/** pamm.RemoveLiquidityToCollateral, computed from the same pool snapshot. */
export function previewRemoveLiquidity(lp: bigint, position: Pick<LiquidityPosition, 'lpBalance' | 'lpSupply' | 'reserveYes' | 'reserveNo'>,
  market: Pick<LiveMarket, 'resolved' | 'outcome' | 'resolverFeeBps'>, slippageBps: number): RemoveLiquidityPreview {
  if (lp <= 0n || lp > position.lpBalance) throw new Error('Choose a positive LP amount within your balance.');
  const { yes, no } = lpShareValue(lp, position.lpSupply, position.reserveYes, position.reserveNo);
  let collateral: bigint, returnedYes: bigint, returnedNo: bigint;
  if (market.resolved) {
    if (market.outcome === null) throw new Error('The resolved outcome is unavailable.');
    const winning = market.outcome ? yes : no;
    collateral = winning - winning * BigInt(market.resolverFeeBps) / BPS;
    returnedYes = market.outcome ? 0n : yes; returnedNo = market.outcome ? no : 0n;
  } else {
    collateral = yes < no ? yes : no;
    returnedYes = yes - collateral; returnedNo = no - collateral;
  }
  return {
    yes, no, collateral, returnedYes, returnedNo,
    minYes: slippageFloor(yes, slippageBps), minNo: slippageFloor(no, slippageBps), minCollateral: slippageFloor(collateral, slippageBps),
  };
}

function sqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let x = value, y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + value / x) / 2n; }
  return x;
}
