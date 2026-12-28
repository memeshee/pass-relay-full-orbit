import { Address, Asset, contract, hash, Networks, rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import { buildInvokeOperation, bytesToHex, decodeResult, loadSpec, type Spec } from './codec';
import { assertNetwork, getAccountWithRetry, TESTNET, type NetworkSnapshot } from './network';

export interface NetworkManifest {
  version: 1;
  network: 'testnet';
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  protocol: number;
  createdAt: string;
  createdLedger: number;
  deployerPublicKey: string;
  sourceRevision: string;
  registry: { id: string; wasmSha256: string; sourceTag: string; sourceCommit: string; license: string };
  office: { id: string; wasmSha256: string };
  relay: { id: string; wasmSha256: string };
  desk?: { id: string; wasmSha256: string };
  asset: { id: string; kind: 'native-sac' };
  configs: {
    officeRegistry: string;
    relayOffice: string;
    relayRegistry: string;
    relayAsset: string;
  };
  steps: Array<{ name: string; hash: string; ledger: number; feeCharged: string }>;
}

export interface ViewResult<T> {
  value: T;
  ledger: number;
  closeTime?: number;
  returnValue: string;
}

export interface AccountView {
  address: string;
  balanceStroops: string;
  spendableStroops: string;
  reserveStroops: string;
  sequence: string;
}

export function manifestFromJson(raw: unknown): NetworkManifest {
  const value = raw as NetworkManifest;
  if (
    !value ||
    value.version !== 1 ||
    value.network !== 'testnet' ||
    value.passphrase !== TESTNET.passphrase ||
    value.rpcUrl !== TESTNET.rpcUrl ||
    !value.office?.id?.startsWith('C') ||
    !value.relay?.id?.startsWith('C') ||
    !value.registry?.id?.startsWith('C')
  ) {
    throw new Error('The network manifest is not a supported Pass Relay Testnet deployment.');
  }
  return value;
}

export function hashWasm(wasm: Uint8Array): string {
  return bytesToHex(hash(wasm));
}

export async function getNetwork(server: rpc.Server = new rpc.Server(TESTNET.rpcUrl)): Promise<NetworkSnapshot> {
  return assertNetwork(server);
}

/** Read a pure contract getter by simulation. It never signs or submits. */
export async function readContract<T>(
  server: rpc.Server,
  spec: Spec,
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  readerAddress: string,
): Promise<ViewResult<T>> {
  const account = await getAccountWithRetry(server, readerAddress);
  const op = buildInvokeOperation(spec, contractId, method, args);
  const tx = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: TESTNET.passphrase,
  })
    .addOperation(op)
    .setTimebounds(Math.floor(Date.now() / 1000) - 5, Math.floor(Date.now() / 1000) + 90)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Read ${method} failed: ${sim.error.slice(0, 240)}`);
  }
  if (rpc.Api.isSimulationRestore(sim) || !rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`Read ${method} did not return a usable simulation result.`);
  }
  const retval = sim.result.retval;
  return {
    value: decodeResult(spec, method, retval) as T,
    ledger: sim.latestLedger,
    returnValue: retval.toXdr('base64'),
  };
}

export async function readAccount(server: rpc.Server, address: string): Promise<AccountView> {
  void server;
  const snapshot = await assertNetwork(new rpc.Server(TESTNET.rpcUrl));
  const response = await fetch(`${TESTNET.horizonUrl}/accounts/${address}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Horizon could not read account ${address.slice(0, 6)}… (${response.status}).`);
  const account = (await response.json()) as {
    balances: Array<{ asset_type: string; balance: string; selling_liabilities?: string }>;
    subentry_count: number;
    sequence: string;
  };
  const native = account.balances.find((item) => item.asset_type === 'native');
  if (!native) throw new Error('Native balance missing from account record.');
  const [whole, frac = ''] = native.balance.split('.');
  const balance = BigInt(whole ?? '0') * 10_000_000n + BigInt(frac.padEnd(7, '0').slice(0, 7));
  const liabilities = BigInt(Math.round(Number(native.selling_liabilities ?? '0') * 10_000_000));
  const reserve = BigInt(2 + account.subentry_count) * BigInt(snapshot.baseReserve);
  const spendable = balance > reserve + liabilities ? balance - reserve - liabilities : 0n;
  return {
    address,
    balanceStroops: balance.toString(),
    spendableStroops: spendable.toString(),
    reserveStroops: reserve.toString(),
    sequence: account.sequence,
  };
}

export async function readSacBalance(server: rpc.Server, reader: string, tokenId: string, holder: string): Promise<string> {
  const client = await contract.Client.from({
    contractId: tokenId,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.passphrase,
  });
  const result = await readContract<bigint>(server, client.spec, tokenId, 'balance', { id: holder }, reader);
  return BigInt(result.value).toString();
}

export function nativeAssetContract(): string {
  return Asset.native().contractId(TESTNET.passphrase);
}

export function addressFrom(value: unknown): string {
  return String(value);
}

export function toAddress(value: string): Address {
  return Address.fromString(value);
}
