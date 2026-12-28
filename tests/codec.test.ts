import { readFileSync } from 'node:fs';
import { Address, Keypair, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  buildInvokeOperation,
  bytesToHex,
  decodeResult,
  encodeArgs,
  hexToBytes,
  invokeParts,
  loadSpec,
  scAddressToString,
  scValEquals,
} from '../src/stellar/codec';

const spec = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
const g = Keypair.random().publicKey();
const contractId = 'CBRIAA73VOIKPZYM5G3LGPF3NGCFXLR3IW22MKEYJAB3QBOMTUTRCASK';

describe('contract codec', () => {
  it('encodes a typed registry call and extracts the invoke host function', () => {
    const operation = buildInvokeOperation(spec, contractId, 'create_event', {
      event_id: 7n,
      organizer: g,
      royalty_bps: 500,
      resale_cap_bps: 10000,
      metadata_uri: 'urn:pass-relay:quarry:v1',
    });
    const parts = invokeParts(operation);
    expect(parts.hostFunction.type).toBe('hostFunctionTypeInvokeContract');
    const args = (parts.hostFunction as unknown as { invokeContract: { args: xdr.ScVal[] } }).invokeContract.args;
    expect(args).toHaveLength(5);
    expect(scAddressToString(xdr.ScAddress.fromXdr(Address.fromString(g).toScAddress().toXdr()))).toBe(g);
    expect(scValEquals(args[0]!, xdr.ScVal.scvU64(7n))).toBe(true);
  });

  it('encodes a bytesN ticket key and refuses unknown methods', () => {
    const id = hexToBytes('ab'.repeat(32));
    const values = encodeArgs(spec, 'owner_of', { ticket_id: id });
    expect(values).toHaveLength(1);
    expect(bytesToHex(id)).toBe('ab'.repeat(32));
    expect(() => encodeArgs(spec, 'not_a_method', {})).toThrow();
    expect(() => hexToBytes('AB')).toThrow();
  });

  it('decodes a native Address result and unwraps an Ok Result', () => {
    const address = Address.fromString(g).toScVal();
    expect(decodeResult(spec, 'owner_of', address)).toBe(g);
    const ok = xdr.ScVal.scvVec([xdr.ScVal.scvU32(1)]);
    expect(decodeResult({ funcResToNative: () => ({ isOk: () => true, isErr: () => false, unwrap: () => ok }) } as never, 'get_event', ok)).toBe(ok);
  });

  it('rejects a contract Err result without returning data', () => {
    const fake = { funcResToNative: () => ({ isOk: () => false, isErr: () => true, unwrapErr: () => ({ message: 'AAAA' }) }) };
    expect(() => decodeResult(fake as never, 'get_event', xdr.ScVal.scvVoid())).toThrow('refused get_event');
  });
});
