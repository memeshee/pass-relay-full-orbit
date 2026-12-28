import { Networks, rpc } from '@stellar/stellar-sdk';

/** The only network and origins this product is allowed to use. */
export const TESTNET = Object.freeze({
  id: 'testnet',
  name: 'Stellar Testnet',
  passphrase: Networks.TESTNET,
  rpcUrl: 'https://soroban-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  explorerUrl: 'https://stellar.expert/explorer/testnet',
});

export interface NetworkSnapshot {
  network: 'testnet';
  passphrase: string;
  protocolVersion: number;
  healthy: boolean;
  latestLedger: number;
  closeTime: number;
  oldestLedger: number;
  retentionWindow: number;
  baseReserve: number;
  baseFee: number;
  maxEntryTtl: number;
}

export class NetworkError extends Error {
  constructor(
    public readonly code:
      | 'WrongNetwork'
      | 'Unhealthy'
      | 'WrongProtocol'
      | 'StaleNetwork'
      | 'ProviderUnavailable',
    message: string,
  ) {
    super(message);
    this.name = 'NetworkError';
  }
}

export function createServer(): rpc.Server {
  return new rpc.Server(TESTNET.rpcUrl, { allowHttp: false });
}

function headerInteger(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  throw new NetworkError('ProviderUnavailable', 'The network header is not in the expected format.');
}

/** Validate network identity, freshness, protocol and reserve before any signing. */
async function assertNetworkOnce(
  server: rpc.Server,
  nowMs: number = Date.now(),
): Promise<NetworkSnapshot> {
  let network;
  let health;
  let latest;
  try {
    [network, health, latest] = await Promise.all([
      server.getNetwork(),
      server.getHealth(),
      server.getLatestLedger(),
    ]);
  } catch {
    throw new NetworkError('ProviderUnavailable', 'Stellar Testnet could not be reached. Try again when the service is available.');
  }
  if (network.passphrase !== TESTNET.passphrase) {
    throw new NetworkError('WrongNetwork', 'The RPC endpoint is not Stellar Testnet.');
  }
  if (health.status !== 'healthy') {
    throw new NetworkError('Unhealthy', 'Stellar Testnet RPC reports that it is not healthy.');
  }
  const protocol = Number(latest.protocolVersion);
  if (protocol !== 30) {
    throw new NetworkError('WrongProtocol', `Expected Protocol 30 on Testnet, received ${protocol}.`);
  }
  const closeTime = Number(latest.closeTime);
  if (!Number.isFinite(closeTime) || closeTime <= 0) {
    throw new NetworkError('ProviderUnavailable', 'The network did not return a valid ledger close time.');
  }
  if (Math.abs(nowMs / 1000 - closeTime) > 90) {
    throw new NetworkError('StaleNetwork', 'The Testnet ledger is too old or the local clock is out of range. No approval was requested.');
  }
  const header = latest.headerXdr;
  return {
    network: 'testnet',
    passphrase: network.passphrase,
    protocolVersion: protocol,
    healthy: true,
    latestLedger: latest.sequence,
    closeTime,
    oldestLedger: health.oldestLedger,
    retentionWindow: health.ledgerRetentionWindow,
    baseReserve: headerInteger(header.baseReserve),
    baseFee: headerInteger(header.baseFee),
    maxEntryTtl: headerInteger((header as unknown as { maxEntryTtl?: unknown }).maxEntryTtl ?? 3_110_400),
  };
}


/** Validate network identity, freshness, protocol and reserve; retry only transient RPC reads. */
export async function assertNetwork(server: rpc.Server, nowMs: number = Date.now()): Promise<NetworkSnapshot> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await assertNetworkOnce(server, nowMs);
    } catch (error) {
      lastError = error;
      if (error instanceof NetworkError && error.code !== 'ProviderUnavailable') throw error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
  }
  throw lastError;
}

/** Fund a fresh Testnet host through Friendbot, tolerating one lost response by checking the account. */
export async function fundHostWithRetry(server: rpc.Server, publicKey: string, attempts = 4): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await server.fundAddress(publicKey);
      await getAccountWithRetry(server, publicKey, 4);
      return;
    } catch (error) {
      lastError = error;
      try {
        await getAccountWithRetry(server, publicKey, 1);
        return;
      } catch {
        // The account is still absent; wait and retry the faucet request.
      }
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 1_500 * (attempt + 1)));
    }
  }
  throw lastError;
}

export function assertAllowedUrl(value: string, allowed: readonly string[]): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !allowed.includes(url.origin)) {
    throw new NetworkError('WrongNetwork', 'An unexpected external origin was refused.');
  }
  return url;
}

/** RPC account lookups can briefly lag after a ledger close; retry reads only. */
export async function getAccountWithRetry(
  server: rpc.Server,
  address: string,
  attempts = 5,
): Promise<Awaited<ReturnType<rpc.Server['getAccount']>>> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await server.getAccount(address);
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)));
    }
  }
  throw lastError;
}
