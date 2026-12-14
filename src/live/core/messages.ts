import { coin, int64Amount, safeGasInteger } from './amounts';
import { assertGnoAddress, assertRealmPath } from './encoding';
import type { DeploymentManifest } from './manifest';

export interface MsgCall {
  type: '/vm.m_call';
  value: { caller: string; send: string; max_deposit: string; pkg_path: string; func: string; args: string[] };
}

export interface WalletTransactionRequest {
  messages: MsgCall[];
  gasFee: number;
  gasWanted: number;
  memo?: string;
  networkInfo: { chainId: string; rpcUrl: string };
}

export function makeCall(input: {
  caller: string; packagePath: string; functionName: string; args: string[];
  sendRaw?: string | bigint; maxDepositRaw?: string | bigint;
}): MsgCall {
  if (!/^[A-Z][a-zA-Z0-9_]*$/.test(input.functionName)) throw new Error('Native calls require an exported function.');
  if (!input.args.every(arg => typeof arg === 'string')) throw new Error('Native call arguments must be strings.');
  const sendRaw = int64Amount(input.sendRaw ?? 0n, true);
  return {
    type: '/vm.m_call',
    value: {
      caller: assertGnoAddress(input.caller), send: sendRaw === '0' ? '' : coin(sendRaw),
      max_deposit: coin(input.maxDepositRaw ?? 0n),
      pkg_path: assertRealmPath(input.packagePath), func: input.functionName, args: [...input.args],
    },
  };
}

export function makeTransaction(manifest: DeploymentManifest, messages: MsgCall[], memo = 'Gaze Live'): WalletTransactionRequest {
  if (!messages.length || messages.length > 16) throw new Error('A transaction must contain 1–16 native calls.');
  return {
    messages: structuredClone(messages), memo,
    gasFee: safeGasInteger(manifest.gas.feeRaw, 'Gas fee'),
    gasWanted: safeGasInteger(manifest.gas.wanted, 'Gas limit'),
    networkInfo: { chainId: manifest.chainId, rpcUrl: manifest.rpcUrl },
  };
}
