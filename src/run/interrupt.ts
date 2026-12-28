import { Asset, Keypair, Operation, rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET } from '../stellar/network';
import { pollTransaction, submitOnce, type PollResult } from '../stellar/submit';
import { stroopsToXlm } from '../stellar/issue';

export interface ClassicOutcome {
  hash: string;
  sendStatus: string;
  error?: string;
  poll: PollResult;
}

/** A controlled external payment (for example 0.01 test XLM from U to the expense account). */
export async function sendClassicPayment(
  server: rpc.Server,
  from: Keypair,
  destination: string,
  stroops: bigint,
): Promise<ClassicOutcome> {
  const account = await server.getAccount(from.publicKey());
  const now = Math.floor(Date.now() / 1000);
  const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.payment({ destination, asset: Asset.native(), amount: stroopsToXlm(stroops) }))
    .setTimebounds(now - 5, now + 90)
    .build();
  tx.sign(from);
  const receipt = await submitOnce(server, tx);
  const poll = await pollTransaction(server, receipt.hash, { timeoutMs: 60_000 });
  return { hash: receipt.hash, sendStatus: receipt.sendStatus, error: receipt.error, poll };
}

/** Wait for a natural ledger boundary; never advances public network time. */
export async function waitForLedger(server: rpc.Server, target: number, timeoutMs = 120_000): Promise<number> {
  const started = Date.now();
  let latest = (await server.getLatestLedger()).sequence;
  while (latest < target && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    latest = (await server.getLatestLedger()).sequence;
  }
  if (latest < target) throw new Error(`Ledger ${target} was not reached before the wait deadline (latest ${latest}).`);
  return latest;
}

/** Send an already prepared envelope once and return the transport + lookup outcome. */
export async function submitPreparedOnce(server: rpc.Server, tx: import('@stellar/stellar-sdk').Transaction): Promise<ClassicOutcome> {
  const receipt = await submitOnce(server, tx);
  const poll = await pollTransaction(server, receipt.hash, { timeoutMs: 60_000 });
  return { hash: receipt.hash, sendStatus: receipt.sendStatus, error: receipt.error, poll };
}
