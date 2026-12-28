import { Address, Contract, contract, Operation, xdr } from '@stellar/stellar-sdk';

export type Spec = contract.Spec;

export function bytesToHex(bytes: Uint8Array | ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid lowercase hexadecimal value.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function loadSpec(wasm: Uint8Array): Spec {
  return contract.Spec.fromWasm(wasm);
}

export function encodeArgs(spec: Spec, method: string, args: Record<string, unknown>): xdr.ScVal[] {
  return spec.funcArgsToScVals(method, args);
}

/** Build a single-operation invocation from a verified WASM interface. */
export function buildInvokeOperation(
  spec: Spec,
  contractId: string,
  method: string,
  args: Record<string, unknown>,
): xdr.Operation {
  const scArgs = encodeArgs(spec, method, args);
  const invoke = new Contract(contractId).call(method, ...scArgs) as unknown as xdr.Operation;
  if (invoke.body.type !== 'invokeHostFunction') throw new Error('Expected an invokeHostFunction operation.');
  return invoke;
}

export interface InvokeParts {
  operation: xdr.Operation;
  hostFunction: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
}

export function invokeParts(operation: xdr.Operation): InvokeParts {
  const body = operation.body;
  if (body.type !== 'invokeHostFunction') throw new Error('Operation body is not invokeHostFunction.');
  const inner = body.invokeHostFunctionOp;
  return { operation, hostFunction: inner.hostFunction, auth: inner.auth };
}

/** Decode a contract return value, unwrapping SDK Result wrappers and rejecting contract errors. */
export function decodeResult(spec: Spec, method: string, value: xdr.ScVal | string): unknown {
  const decoded = spec.funcResToNative(method, value) as unknown;
  if (decoded && typeof decoded === 'object' && 'isOk' in decoded && 'isErr' in decoded) {
    const result = decoded as { isOk(): boolean; isErr(): boolean; unwrap(): unknown; unwrapErr(): { message: string } };
    if (result.isErr()) throw new ContractCallError(method, result.unwrapErr().message);
    return result.unwrap();
  }
  return decoded;
}

export class ContractCallError extends Error {
  constructor(
    public readonly method: string,
    public readonly detail: string,
  ) {
    super(`The contract refused ${method}.`);
    this.name = 'ContractCallError';
  }
}

export function scAddressToString(address: xdr.ScAddress): string {
  return Address.fromScAddress(address).toString();
}

export function scValEquals(a: xdr.ScVal, b: xdr.ScVal): boolean {
  return bytesToHex(a.toXdr()) === bytesToHex(b.toXdr());
}

export function callArgs(host: xdr.HostFunction): xdr.InvokeContractArgs {
  if (host.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Only direct contract invocations are supported.');
  }
  return (host as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
}
