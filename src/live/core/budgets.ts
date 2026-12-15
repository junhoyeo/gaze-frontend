import { coin, int64Amount } from './amounts';
import type { ActionBudget, DeploymentManifest } from './manifest';
import type { MsgCall } from './messages';

/** Resolve a reviewed call to its configured realm/function budget. */
export function actionBudget(manifest: DeploymentManifest, message: MsgCall): ActionBudget {
  const realm = Object.entries(manifest.realms).find(([, path]) => path === message.value.pkg_path)?.[0];
  if (!realm) throw new Error('Cannot budget a call to an unconfigured realm.');
  return manifest.gas.actions?.[`${realm}.${message.value.func}`] ?? manifest.gas;
}

/** Reduce per-message storage caps before simulation and user review. */
export function applyActionBudgets(manifest: DeploymentManifest, messages: MsgCall[]): MsgCall[] {
  return messages.map(message => {
    const budget = actionBudget(manifest, message);
    const requested = message.value.max_deposit === '' ? '0' : /^(0|[1-9]\d*)ugnot$/.exec(message.value.max_deposit)?.[1];
    if (requested === undefined) throw new Error('Invalid reviewed storage cap.');
    const cap = BigInt(int64Amount(requested, true));
    const allowed = BigInt(budget.maxDepositRaw);
    return { type: '/vm.m_call', value: { ...message.value, args: [...message.value.args], max_deposit: coin(cap < allowed ? cap : allowed) } };
  });
}

/**
 * A multi-call probe sums individual gas budgets but never exceeds the
 * deployment-wide transaction ceiling. The wallet still reviews its final fee.
 */
export function gasBudgetForCalls(manifest: DeploymentManifest, messages: MsgCall[]): ActionBudget {
  if (messages.length < 1 || messages.length > 16) throw new Error('Expected 1–16 native calls.');
  const budgets = messages.map(message => actionBudget(manifest, message));
  const boundedSum = (field: 'feeRaw' | 'wanted') => {
    const sum = budgets.reduce((value, budget) => value + BigInt(budget[field]), 0n);
    const cap = BigInt(manifest.gas[field]);
    return (sum < cap ? sum : cap).toString();
  };
  return { feeRaw: boundedSum('feeRaw'), wanted: boundedSum('wanted'), maxDepositRaw: manifest.gas.maxDepositRaw };
}
