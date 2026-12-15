/** Test-only unsigned bytes for the same narrow native schema as captured Gno transactions. */
import { createHash } from 'node:crypto';
import type { WalletTransactionRequest } from '../../../src/live/core/messages';

export function fixtureTransaction(request: WalletTransactionRequest): { tx: string; hash: string } {
  const utf8 = (value: string) => Buffer.from(value);
  const fields = request.messages.map(message => field(1, Buffer.concat([
    field(1, utf8(message.type)), field(2, Buffer.concat([
      field(1, utf8(message.value.caller)), field(2, utf8(message.value.send)), field(3, utf8(message.value.max_deposit)),
      field(4, utf8(message.value.pkg_path)), field(5, utf8(message.value.func)), ...message.value.args.map(arg => field(6, utf8(arg))),
    ])),
  ])));
  const payload = Buffer.concat([...fields,
    field(2, Buffer.concat([varint(8n), varint(BigInt(request.gasWanted) * 2n), field(2, utf8(`${request.gasFee}ugnot`))])),
    field(3, Buffer.alloc(0)), field(4, utf8(request.memo ?? '')),
  ]);
  return { tx: payload.toString('base64'), hash: createHash('sha256').update(payload).digest('hex').toUpperCase() };
}
function field(tag: number, bytes: Uint8Array): Buffer { return Buffer.concat([varint(BigInt(tag * 8 + 2)), varint(BigInt(bytes.length)), bytes]); }
function varint(value: bigint): Buffer {
  const output: number[] = [];
  do { const low = Number(value & 127n); value >>= 7n; output.push(low | (value > 0n ? 128 : 0)); } while (value > 0n);
  return Buffer.from(output);
}
