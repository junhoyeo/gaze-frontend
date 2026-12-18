import { gnoString } from '../core/encoding';
import { assertMainnetManifest, MAINNET_PAYOUT_RESOLVER } from '../core/mainnet';
import type { DeploymentManifest } from '../core/manifest';
import type { RpcClient } from '../core/rpc';
import { marketId } from './actions';
import type { PayoutCondition } from './types';

/** Mainnet only. ConditionOf returns a struct, so a func literal projects it to primitives. */
export async function readPayoutCondition(rpc: Pick<RpcClient, 'evaluate'>, manifest: DeploymentManifest, id: string): Promise<PayoutCondition> {
  assertMainnetManifest(manifest);
  const expression = `func() (bool, uint64, uint64, string, string, bool, bool) { c, ok := ConditionOf(${gnoString(marketId(id))}); return ok, c.BlockNumberMin, c.BlockNumber, c.Numerator, c.Denominator, c.Settled, c.Outcome }()`;
  const values = await rpc.evaluate(MAINNET_PAYOUT_RESOLVER, expression);
  if (!Array.isArray(values) || values.length !== 7) throw new Error('Unexpected payout binding response.');
  const [registered, blockNumberMin, blockNumber, numerator, denominator, settled, outcome] = values;
  if (typeof registered !== 'boolean' || typeof blockNumberMin !== 'bigint' || typeof blockNumber !== 'bigint' || typeof numerator !== 'string'
    || typeof denominator !== 'string' || typeof settled !== 'boolean' || typeof outcome !== 'boolean') throw new Error('Malformed payout binding response.');
  return { registered, blockNumberMin, blockNumber, numerator, denominator, settled, outcome };
}

/** Only a proven payout counts as settled. Outcome is meaningless until Settled is true. */
export function payoutStatusText(condition: PayoutCondition): string {
  if (!condition.registered) return 'No Polygon payout binding is registered for this market.';
  if (!condition.settled) return `Waiting for a reported Polygon payout (minimum block ${condition.blockNumberMin}).`;
  return `Settled ${condition.outcome ? 'YES' : 'NO'} at Polygon block ${condition.blockNumber} (payout ${condition.numerator}/${condition.denominator}).`;
}
