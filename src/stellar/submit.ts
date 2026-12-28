import { rpc, Transaction, TransactionBuilder, Operation, Networks } from '@stellar/stellar-sdk';
import { bytesToHex } from './codec';

export const MAX_BID_STROOPS = 10_000n;
export const MAX_FEE_STROOPS = 10_000_000n;
/** Testnet-only cap for issuance/settlement: the pinned registry extends ticket TTL by 120 days, so Protocol 30 rent can exceed 1 test XLM. Never used for real funds. */
export const TEST_OPERATION_FEE_CAP = 500_000_000n;

export interface SubmissionReceipt {
  hash: string;
  sendStatus: string;
  error?: string;
}

export type TransactionStatus = 'SUCCESS' | 'FAILED' | 'UNKNOWN';

export interface PollResult {
  status: TransactionStatus;
  hash: string;
  ledger?: number;
  resultXdr?: string;
  resultMetaXdr?: string;
  envelopeXdr?: string;
  feeCharged?: string;
  raw?: unknown;
}

export function transactionHash(tx: Transaction): string {
  return bytesToHex(tx.hash());
}

export function assertFeeWithinCap(tx: Transaction, cap: bigint = MAX_FEE_STROOPS): void {
  const fee = BigInt(tx.fee);
  if (fee < 0n || fee > cap) throw new Error(`Transaction fee ${fee} exceeds the test fee cap ${cap}.`);
}

export function assertSimulationSuccess(
  sim: rpc.Api.SimulateTransactionResponse,
): asserts sim is rpc.Api.SimulateTransactionSuccessResponse {
  if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation rejected: ${sanitizeDiagnostic(sim.error)}`);
  if (rpc.Api.isSimulationRestore(sim)) throw new Error('Simulation requires ledger restoration; no transaction was sent.');
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error('Simulation returned an unknown result.');
}

export function sanitizeDiagnostic(value: string): string {
  return value.replace(/\s+/g, ' ').slice(0, 360);
}

export async function simulateRecord(
  server: rpc.Server,
  tx: Transaction,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const sim = await server.simulateTransaction(tx, undefined, 'record', true);
  assertSimulationSuccess(sim);
  if (!sim.result) throw new Error('Simulation did not return a host function result.');
  return sim;
}

export async function simulateEnforce(
  server: rpc.Server,
  tx: Transaction,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const sim = await server.simulateTransaction(tx, undefined, 'enforce', true);
  assertSimulationSuccess(sim);
  if (!sim.result) throw new Error('Simulation did not return a host function result.');
  return sim;
}

export function replaceAuth(
  tx: Transaction,
  auth: readonly unknown[],
): TransactionBuilder {
  const original = tx.operations[0];
  if (!original || original.type !== 'invokeHostFunction') {
    throw new Error('Expected one invokeHostFunction operation.');
  }
  const func = original.func;
  const builder = TransactionBuilder.cloneFrom(tx, { fee: '10000', networkPassphrase: Networks.TESTNET });
  builder.clearOperations();
  builder.addOperation(
    Operation.invokeHostFunction({
      source: original.source ?? undefined,
      func,
      auth: auth as never[],
    }),
  );
  return builder;
}

export async function assembleEnforced(
  server: rpc.Server,
  txWithAuth: Transaction,
  cap: bigint = MAX_FEE_STROOPS,
): Promise<Transaction> {
  const enforced = await simulateEnforce(server, txWithAuth);
  const assembled = rpc.assembleTransaction(txWithAuth, enforced).build();
  assertFeeWithinCap(assembled, cap);
  return assembled;
}

/** Send once. Never automatically re-submit an ambiguous response. */
export async function submitOnce(server: rpc.Server, tx: Transaction): Promise<SubmissionReceipt> {
  const hash = transactionHash(tx);
  try {
    const response = await server.sendTransaction(tx);
    const status = String(response.status);
    if (status === 'ERROR') {
      const err = 'errorResultXdr' in response ? sanitizeDiagnostic(String(response.errorResultXdr ?? 'rejected')) : 'rejected';
      return { hash, sendStatus: 'ERROR', error: err };
    }
    return { hash, sendStatus: status };
  } catch (error) {
    return { hash, sendStatus: 'UNKNOWN', error: error instanceof Error ? error.message.slice(0, 200) : 'Transport uncertain' };
  }
}

export interface PollOptions {
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Bounded read-only lookup of a known transaction hash. A timeout is unknown, never failure. */
export async function pollTransaction(
  server: rpc.Server,
  hash: string,
  options: PollOptions = {},
): Promise<PollResult> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid transaction hash.');
  const timeoutMs = options.timeoutMs ?? 60_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const started = now();
  let attempt = 0;
  for (;;) {
    try {
      const tx = await server.getTransaction(hash);
      if (tx.status === 'SUCCESS' || tx.status === 'FAILED') {
        const anyTx = tx as unknown as Record<string, unknown>;
        const result = tx.resultXdr as unknown as { feeCharged?: unknown } | undefined;
        const rawFee = anyTx.feeCharged ?? result?.feeCharged ?? result?.feeCharged;
        const ledger = typeof (tx as unknown as { ledger?: unknown }).ledger === 'number'
          ? (tx as unknown as { ledger: number }).ledger
          : typeof tx.latestLedger === 'number' ? tx.latestLedger : undefined;
        return {
          status: tx.status,
          hash,
          ledger,
          resultXdr: typeof anyTx.resultXdr === 'string' ? anyTx.resultXdr : undefined,
          resultMetaXdr: typeof anyTx.resultMetaXdr === 'string' ? anyTx.resultMetaXdr : undefined,
          envelopeXdr: typeof anyTx.envelopeXdr === 'string' ? anyTx.envelopeXdr : undefined,
          feeCharged: rawFee !== undefined && rawFee !== null ? String(rawFee) : undefined,
          raw: tx,
        };
      }
    } catch {
      // Provider errors are unconfirmed until the bounded window expires.
    }
    if (now() - started >= timeoutMs) return { status: 'UNKNOWN', hash };
    const delay = attempt === 0 ? 1_000 : attempt === 1 ? 2_000 : 3_000;
    attempt += 1;
    await sleep(delay);
  }
}

/** Proof-runner helper: resubmitting the identical signed envelope is idempotent and cannot double-settle. */
export async function submitWithRetry(
  server: rpc.Server,
  tx: Transaction,
  attempts = 5,
): Promise<{ receipt: SubmissionReceipt; poll: PollResult }> {
  let lastReceipt: SubmissionReceipt | undefined;
  let lastPoll: PollResult | undefined;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const receipt = await submitOnce(server, tx);
    const poll = await pollTransaction(server, receipt.hash, { timeoutMs: 60_000 });
    lastReceipt = receipt;
    lastPoll = poll;
    if (poll.status !== 'UNKNOWN' || receipt.sendStatus === 'ERROR') break;
    if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return { receipt: lastReceipt!, poll: lastPoll! };
}
