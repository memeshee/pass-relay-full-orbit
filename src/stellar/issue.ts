import { Keypair, Operation, rpc, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { buildInvokeOperation, decodeResult, type Spec } from './codec';
import { getAccountWithRetry, TESTNET } from './network';
import { assertFeeWithinCap, replaceAuth, submitWithRetry, TEST_OPERATION_FEE_CAP, type PollResult } from './submit';
import { signRoleEntry } from './auth';

export interface ActorSet {
  host: Keypair;
  buyer: Keypair;
  upgrader: Keypair;
  seller: Keypair;
  organizer: Keypair;
  expense: Keypair;
}

export interface IssuedCase {
  event: bigint;
  ga: Uint8Array;
  vip: Uint8Array;
  host: string;
  buyer: string;
  upgrader: string;
  seller: string;
  organizer: string;
  profile: number;
  ga_face: bigint;
  vip_face: bigint;
  royalty: number;
  cap_bps: number;
  from: bigint;
  until: bigint;
}

export function stroopsToXlm(stroops: bigint): string {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function buildSourceCall(
  server: rpc.Server,
  sourceAddress: string,
  spec: Spec,
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  endLedger?: number,
  timeoutSeconds = 90,
): Promise<Transaction> {
  return getAccountWithRetry(server, sourceAddress).then((account) => {
    const now = Math.floor(Date.now() / 1000);
    const builder = new TransactionBuilder(account, { fee: '10000', networkPassphrase: TESTNET.passphrase })
      .addOperation(buildInvokeOperation(spec, contractId, method, args))
      .setTimebounds(now - 5, now + timeoutSeconds);
    if (endLedger !== undefined) builder.setLedgerbounds(0, endLedger + 1);
    return builder.build();
  });
}

export interface SourceCallOutcome {
  hash: string;
  ledger: number;
  feeCharged: string;
  retval?: unknown;
  poll: PollResult;
}

/** Submit a call whose only required authorization is the transaction source account. */
export async function sendSourceCall(
  server: rpc.Server,
  signer: Keypair,
  spec: Spec,
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  endLedger?: number,
  cap: bigint = TEST_OPERATION_FEE_CAP,
): Promise<SourceCallOutcome> {
  let lastError = 'The transaction did not confirm.';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const tx = await buildSourceCall(server, signer.publicKey(), spec, contractId, method, args, endLedger);
    const record = await server.simulateTransaction(tx, undefined, 'record', true);
    if (rpc.Api.isSimulationError(record)) throw new Error(`Simulation refused ${method}: ${record.error.slice(0, 300)}`);
    if (rpc.Api.isSimulationRestore(record) || !rpc.Api.isSimulationSuccess(record)) throw new Error(`Simulation for ${method} was inconclusive.`);
    const entries = record.result?.auth ?? [];
    const preparedEntries = [];
    for (const entry of entries) {
      if (entry.credentials.type === 'sorobanCredentialsSourceAccount') preparedEntries.push(entry);
      else preparedEntries.push(await signRoleEntry(entry, signer, record.latestLedger + 60));
    }
    const withAuth = preparedEntries.length > 0 ? replaceAuth(tx, preparedEntries).build() : tx;
    const sim = await server.simulateTransaction(withAuth, undefined, 'enforce', true);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation refused ${method}: ${sim.error.slice(0, 300)}`);
    if (rpc.Api.isSimulationRestore(sim) || !rpc.Api.isSimulationSuccess(sim)) throw new Error(`Simulation for ${method} was inconclusive.`);
    const assembled = rpc.assembleTransaction(withAuth, sim).build();
    assertFeeWithinCap(assembled, cap);
    assembled.sign(signer);
    const { receipt, poll: polled } = await submitWithRetry(server, assembled);
    if (polled.status === 'SUCCESS') {
      return {
        hash: receipt.hash,
        ledger: polled.ledger ?? 0,
        feeCharged: polled.feeCharged ?? '0',
        retval: sim.result?.retval,
        poll: polled,
      };
    }
    lastError = `${method} transaction ${receipt.hash} did not confirm: ${receipt.sendStatus} ${receipt.error ?? polled.status}`;
    // An explicit RPC rejection (e.g. a stale source sequence after funding) did not apply.
    // Rebuild with a fresh account sequence. An UNKNOWN outcome is never rebuilt.
    if (receipt.sendStatus !== 'ERROR') break;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  throw new Error(lastError);
}

export async function createActors(
  server: rpc.Server,
  host: Keypair,
  funds: { buyerStroops: bigint; upgraderBudgetStroops: bigint; baseReserve: number },
): Promise<{ actors: ActorSet; hash: string; ledger: number; feeCharged: string }> {
  const actors: ActorSet = {
    host,
    buyer: Keypair.random(),
    upgrader: Keypair.random(),
    seller: Keypair.random(),
    organizer: Keypair.random(),
    expense: Keypair.random(),
  };
  const base = BigInt(2 * funds.baseReserve);
  const amounts: Array<[Keypair, bigint]> = [
    [actors.buyer, base + funds.buyerStroops],
    [actors.upgrader, base + funds.upgraderBudgetStroops],
    [actors.seller, base],
    [actors.organizer, base],
    [actors.expense, base + 50_000_000n],
  ];
  const account = await getAccountWithRetry(server, host.publicKey());
  const now = Math.floor(Date.now() / 1000);
  const builder = new TransactionBuilder(account, { fee: '10000', networkPassphrase: TESTNET.passphrase }).setTimebounds(now - 5, now + 90);
  for (const [actor, stroops] of amounts) {
    builder.addOperation(Operation.createAccount({ destination: actor.publicKey(), startingBalance: stroopsToXlm(stroops) }));
  }
  const tx = builder.build();
  tx.sign(host);
  const { receipt, poll } = await submitWithRetry(server, tx);
  if (poll.status !== 'SUCCESS') {
    throw new Error(`Funding accounts failed: ${receipt.sendStatus} ${receipt.error ?? poll.status} (${receipt.hash})`);
  }
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  return { actors, hash: receipt.hash, ledger: poll.ledger ?? 0, feeCharged: poll.feeCharged ?? '0' };
}

export async function issueCase(
  server: rpc.Server,
  officeId: string,
  officeSpec: Spec,
  actors: ActorSet,
  profile: number,
): Promise<{ case: IssuedCase; hash: string; ledger: number; feeCharged: string }> {
  const result = await sendSourceCall(server, actors.host, officeSpec, officeId, 'issue', {
    host: actors.host.publicKey(),
    buyer: actors.buyer.publicKey(),
    upgrader: actors.upgrader.publicKey(),
    seller: actors.seller.publicKey(),
    organizer: actors.organizer.publicKey(),
    profile,
  });
  if (!result.retval) throw new Error('Issue simulation returned no case.');
  const issued = decodeResult(officeSpec, 'issue', result.retval as never) as IssuedCase;
  return { case: issued, hash: result.hash, ledger: result.ledger, feeCharged: result.feeCharged };
}
