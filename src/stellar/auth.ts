import { authorizeEntry, Keypair, xdr } from '@stellar/stellar-sdk';
import { callArgs, scAddressToString, scValEquals } from './codec';
import { TESTNET } from './network';

export interface CallShape {
  contractId: string;
  method: string;
  args: xdr.ScVal[];
}

export interface RoleGrant {
  address: string;
  root: CallShape;
  /** Exactly the direct sub-invocations this address authorizes, in call order. */
  children: CallShape[];
}

export class ApprovalMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalMismatch';
  }
}

export function shapeFromInvocation(invocation: xdr.SorobanAuthorizedInvocation): CallShape {
  if (invocation.function.type !== 'sorobanAuthorizedFunctionTypeContractFn') {
    throw new ApprovalMismatch('An authorization requested something other than a contract call.');
  }
  const call = invocation.function.contractFn;
  return {
    contractId: scAddressToString(call.contractAddress),
    method: String(call.functionName.toString()),
    args: call.args,
  };
}

export function shapeFromHostFunction(host: xdr.HostFunction): CallShape {
  const call = callArgs(host);
  return {
    contractId: scAddressToString(call.contractAddress),
    method: String(call.functionName.toString()),
    args: call.args,
  };
}

export function sameCall(actual: CallShape, expected: CallShape): boolean {
  return (
    actual.contractId === expected.contractId &&
    actual.method === expected.method &&
    actual.args.length === expected.args.length &&
    actual.args.every((arg, index) => {
      const other = expected.args[index];
      return other !== undefined && scValEquals(arg, other);
    })
  );
}

/** Only an ordinary G-address credential is accepted for a participant approval. */
export function credentialAddress(entry: xdr.SorobanAuthorizationEntry): string {
  const credentials = entry.credentials;
  let payload;
  if (credentials.type === 'sorobanCredentialsAddressV2') payload = credentials.addressV2;
  else if (credentials.type === 'sorobanCredentialsAddress') payload = credentials.address;
  else throw new ApprovalMismatch('Expected an address-bound approval, not a source-account or delegated credential.');
  const address = scAddressToString(payload.address);
  if (!address.startsWith('G')) throw new ApprovalMismatch('Participant approval must belong to a G account.');
  return address;
}

export function entrySigned(entry: xdr.SorobanAuthorizationEntry): boolean {
  const credentials = entry.credentials;
  const payload =
    credentials.type === 'sorobanCredentialsAddressV2'
      ? credentials.addressV2
      : credentials.type === 'sorobanCredentialsAddress'
        ? credentials.address
        : null;
  return payload !== null && payload.signature.type !== 'scvVoid';
}

/**
 * Match simulation entries by credential address, never by array position.
 * The complete invocation for each expected role must match byte-for-byte,
 * with no additional or missing positive transfer or ticket transfer.
 */
export function validateRoleEntries(
  entries: readonly xdr.SorobanAuthorizationEntry[],
  grants: readonly RoleGrant[],
): Map<string, xdr.SorobanAuthorizationEntry> {
  const expectedAddresses = new Set(grants.map((grant) => grant.address));
  if (expectedAddresses.size !== grants.length || entries.length !== grants.length) {
    throw new ApprovalMismatch('The number of participant approvals does not match the agreement.');
  }
  const byAddress = new Map<string, xdr.SorobanAuthorizationEntry>();
  for (const entry of entries) {
    const address = credentialAddress(entry);
    if (!expectedAddresses.has(address)) throw new ApprovalMismatch('An approval names an unexpected signer.');
    if (byAddress.has(address)) throw new ApprovalMismatch('An approval for the same signer appears more than once.');
    byAddress.set(address, entry);
  }
  for (const grant of grants) {
    const entry = byAddress.get(grant.address);
    if (!entry) throw new ApprovalMismatch('A required participant approval is missing.');
    const actualRoot = shapeFromInvocation(entry.rootInvocation);
    if (!sameCall(actualRoot, grant.root)) {
      throw new ApprovalMismatch('The authorized contract call does not match the agreement.');
    }
    const actualChildren = entry.rootInvocation.subInvocations;
    if (actualChildren.length !== grant.children.length) {
      throw new ApprovalMismatch('The approval contains a different set of actions for this participant.');
    }
    for (let index = 0; index < actualChildren.length; index += 1) {
      const child = actualChildren[index];
      const expected = grant.children[index];
      if (!child || !expected || !sameCall(shapeFromInvocation(child), expected) || child.subInvocations.length > 0) {
        throw new ApprovalMismatch('An approved payment or transfer differs from the agreement.');
      }
    }
  }
  return byAddress;
}

/** Sign the exact simulation entry for this G address. Returns a fresh signed copy. */
export async function signRoleEntry(
  entry: xdr.SorobanAuthorizationEntry,
  signer: Keypair,
  validUntilLedger: number,
  expectedAddress: string = signer.publicKey(),
): Promise<xdr.SorobanAuthorizationEntry> {
  if (credentialAddress(entry) !== expectedAddress || expectedAddress !== signer.publicKey()) {
    throw new ApprovalMismatch('This signer does not own the authorization entry.');
  }
  if (!Number.isInteger(validUntilLedger) || validUntilLedger <= 0) {
    throw new ApprovalMismatch('A valid expiration ledger is required.');
  }
  const signed = await authorizeEntry(entry, signer, validUntilLedger, TESTNET.passphrase, expectedAddress);
  if (!entrySigned(signed) || !sameCall(shapeFromInvocation(signed.rootInvocation), shapeFromInvocation(entry.rootInvocation))) {
    throw new ApprovalMismatch('The signed approval did not match the requested invocation.');
  }
  return signed;
}

export function assertSignedEntries(
  entries: readonly xdr.SorobanAuthorizationEntry[],
  grants: readonly RoleGrant[],
  latestLedger?: number,
): Map<string, xdr.SorobanAuthorizationEntry> {
  const byAddress = validateRoleEntries(entries, grants);
  for (const [address, entry] of byAddress) {
    if (!entrySigned(entry)) throw new ApprovalMismatch('A participant approval is unsigned.');
    const credentials = entry.credentials;
    const payload = credentials.type === 'sorobanCredentialsAddressV2' ? credentials.addressV2 : credentials.type === 'sorobanCredentialsAddress' ? credentials.address : null;
    if (!payload) throw new ApprovalMismatch('Unsupported participant credential.');
    if (latestLedger !== undefined && payload.signatureExpirationLedger < latestLedger) {
      throw new ApprovalMismatch(`The approval for ${address.slice(0, 6)}… has expired. Request fresh consent.`);
    }
  }
  return byAddress;
}
