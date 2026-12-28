import { readFileSync } from 'node:fs';
import { Address, Asset, Keypair, Networks, rpc, TransactionBuilder, Account, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  ApprovalMismatch,
  assertSignedEntries,
  credentialAddress,
  entrySigned,
  signRoleEntry,
  validateRoleEntries,
  type CallShape,
  type RoleGrant,
} from '../src/stellar/auth';
import { buildInvokeOperation, invokeParts, loadSpec } from '../src/stellar/codec';
import { assertFeeWithinCap, assertSimulationSuccess, pollTransaction, replaceAuth, transactionHash } from '../src/stellar/submit';

const spec = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
const contractId = 'CBRIAA73VOIKPZYM5G3LGPF3NGCFXLR3IW22MKEYJAB3QBOMTUTRCASK';
const tokenId = Asset.native().contractId(Networks.TESTNET);

function makeCall(id: string, method: string, arg: number): CallShape {
  return { contractId: id, method, args: [xdr.ScVal.scvU32(arg)] };
}

function invocation(call: CallShape, children: CallShape[] = []): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(call.contractId).toScAddress(),
        functionName: call.method,
        args: call.args,
      }),
    ),
    subInvocations: children.map((child) => invocation(child)),
  });
}

function makeEntry(address: string, root: CallShape, children: CallShape[], kind: 'v2' | 'legacy' | 'source' | 'delegated' = 'v2'): xdr.SorobanAuthorizationEntry {
  const invocationRoot = invocation(root, children);
  let credentials: xdr.SorobanCredentials;
  if (kind === 'source') credentials = xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  else if (kind === 'delegated') {
    credentials = xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(
      new xdr.SorobanAddressCredentialsWithDelegates({
        addressCredentials: new xdr.SorobanAddressCredentials({
          address: Address.fromString(address).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 200,
          signature: xdr.ScVal.scvVoid(),
        }),
        delegates: [],
      }),
    );
  } else {
    const payload = new xdr.SorobanAddressCredentials({
      address: Address.fromString(address).toScAddress(),
      nonce: 7n,
      signatureExpirationLedger: 200,
      signature: xdr.ScVal.scvVoid(),
    });
    credentials = kind === 'v2'
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(payload)
      : xdr.SorobanCredentials.sorobanCredentialsAddress(payload);
  }
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: invocationRoot });
}

const buyer = Keypair.random();
const seller = Keypair.random();
const root = makeCall(contractId, 'settle', 1);
const grantB: RoleGrant = { address: buyer.publicKey(), root, children: [makeCall(tokenId, 'transfer', 2)] };
const grantS: RoleGrant = { address: seller.publicKey(), root, children: [makeCall(contractId, 'transfer', 3)] };

describe('authorization validation', () => {
  it('matches by address, not array position, and accepts v2 and legacy G credentials', () => {
    const entries = [makeEntry(seller.publicKey(), root, grantS.children), makeEntry(buyer.publicKey(), root, grantB.children, 'legacy')];
    const result = validateRoleEntries(entries, [grantB, grantS]);
    expect(result.get(buyer.publicKey())).toBe(entries[1]);
    expect(credentialAddress(entries[0]!)).toBe(seller.publicKey());
    expect(entrySigned(entries[0]!)).toBe(false);
  });

  it('rejects substituted recipients, extra children, missing signers and reordering', () => {
    const extra = [makeEntry(buyer.publicKey(), root, [makeCall(tokenId, 'transfer', 2), makeCall(tokenId, 'transfer', 9)]), makeEntry(seller.publicKey(), root, grantS.children)];
    expect(() => validateRoleEntries(extra, [grantB, grantS])).toThrow(ApprovalMismatch);
    const wrongArg = [makeEntry(buyer.publicKey(), root, [makeCall(tokenId, 'transfer', 9)]), makeEntry(seller.publicKey(), root, grantS.children)];
    expect(() => validateRoleEntries(wrongArg, [grantB, grantS])).toThrow(ApprovalMismatch);
    const duplicate = [makeEntry(buyer.publicKey(), root, grantB.children), makeEntry(buyer.publicKey(), root, grantB.children)];
    expect(() => validateRoleEntries(duplicate, [grantB, grantS])).toThrow(ApprovalMismatch);
    const missing = [makeEntry(buyer.publicKey(), root, grantB.children)];
    expect(() => validateRoleEntries(missing, [grantB, grantS])).toThrow(ApprovalMismatch);
    const source = [makeEntry(buyer.publicKey(), root, grantB.children, 'source'), makeEntry(seller.publicKey(), root, grantS.children)];
    expect(() => validateRoleEntries(source, [grantB, grantS])).toThrow(ApprovalMismatch);
  });

  it('signs only the exact participant entry and refuses an expired grant', async () => {
    const entry = makeEntry(buyer.publicKey(), root, grantB.children);
    const signed = await signRoleEntry(entry, buyer, 250);
    expect(entrySigned(signed)).toBe(true);
    expect(validateRoleEntries([signed], [grantB]).size).toBe(1);
    expect(() => assertSignedEntries([signed], [grantB], 251)).toThrow('expired');
    expect(() => assertSignedEntries([signed], [grantB], 200)).not.toThrow();
    await expect(signRoleEntry(entry, seller, 250)).rejects.toThrow(ApprovalMismatch);
  });

  it('refuses a delegated credential type and a wrong root contract', () => {
    const delegated = makeEntry(buyer.publicKey(), root, grantB.children, 'delegated');
    expect(() => credentialAddress(delegated)).toThrow(ApprovalMismatch);
    const otherRoot = makeCall(tokenId, 'settle', 1);
    expect(() => validateRoleEntries([makeEntry(buyer.publicKey(), otherRoot, grantB.children), makeEntry(seller.publicKey(), root, grantS.children)], [grantB, grantS])).toThrow(ApprovalMismatch);
  });
});

describe('transaction assembly and submission', () => {
  const source = Keypair.random();
  const tx = new TransactionBuilder(new Account(source.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(buildInvokeOperation(spec, contractId, 'owner_of', { ticket_id: new Uint8Array(32) }))
    .setTimeout(90)
    .build();

  it('replaces only auth entries and keeps one operation, finite bounds and the same function', () => {
    const original = (tx.operations[0] as { func: xdr.HostFunction }).func;
    const rebuilt = replaceAuth(tx, [makeEntry(buyer.publicKey(), root, grantB.children)]).build();
    const rebuiltOp = rebuilt.operations[0] as { auth?: unknown[]; func: xdr.HostFunction };
    expect(rebuilt.operations).toHaveLength(1);
    expect(rebuiltOp.auth).toHaveLength(1);
    expect(rebuiltOp.func.toXdr('base64')).toBe(original.toXdr('base64'));
    expect(rebuilt.timeBounds?.maxTime).toBe(tx.timeBounds?.maxTime);
    expect(transactionHash(rebuilt)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('enforces the fee cap and interprets simulation errors without a send', () => {
    expect(() => assertFeeWithinCap(tx, 100n)).not.toThrow();
    expect(() => assertFeeWithinCap(tx, 99n)).toThrow('fee cap');
    expect(() => assertSimulationSuccess({ error: 'insufficient balance', events: [] } as unknown as rpc.Api.SimulateTransactionResponse)).toThrow('Simulation rejected');
    expect(() => assertSimulationSuccess({ transactionData: {}, minResourceFee: '1', restorePreamble: { minResourceFee: '1', transactionData: {} } } as unknown as rpc.Api.SimulateTransactionResponse)).toThrow('restoration');
  });

  it('reports a bounded unknown outcome and never labels timeout as failure', async () => {
    let calls = 0;
    const fake = {
      getTransaction: async () => {
        calls += 1;
        if (calls === 1) return { status: 'NOT_FOUND' };
        return { status: 'SUCCESS', latestLedger: 12 };
      },
    };
    const ok = await pollTransaction(fake as unknown as rpc.Server, 'ab'.repeat(32), { timeoutMs: 10, sleep: async () => {}, now: (() => { let n = 0; return () => (n += 5); })() });
    expect(ok.status).toBe('SUCCESS');
    expect(ok.ledger).toBe(12);
    const unknown = await pollTransaction({ getTransaction: async () => ({ status: 'NOT_FOUND' }) } as unknown as rpc.Server, 'ab'.repeat(32), { timeoutMs: 0, sleep: async () => {} });
    expect(unknown.status).toBe('UNKNOWN');
    await expect(pollTransaction(fake as unknown as rpc.Server, 'not-a-hash')).rejects.toThrow('Invalid transaction hash');
  });
});
