import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contract, xdr } from '@stellar/stellar-sdk';

const WASM = readFileSync('vendor/tickie/registry.wasm');

describe('vendored Tickie registry', () => {
  it('is the exact MIT release asset', () => {
    expect(createHash('sha256').update(WASM).digest('hex')).toBe(
      '85e001a34f3f0acc8f93007a2e8945b26bedb5f19d0b3662b782ed9cb350acac',
    );
    expect(readFileSync('vendor/tickie/LICENSE', 'utf8')).toContain('MIT License');
    expect(readFileSync('vendor/tickie/LICENSE', 'utf8')).toContain('Tickie SAS');
  });

  it('exposes only the inspected registry interface', () => {
    const spec = contract.Spec.fromWasm(WASM);
    const names = spec.funcs()
      .map((f: { name: { toString(): string } }) => f.name.toString())
      .sort();
    expect(names).toEqual([
      '__constructor',
      'check_in',
      'create_event',
      'get_admin',
      'get_event',
      'get_ticket',
      'is_valid',
      'mint_ticket',
      'owner_of',
      'revoke',
      'set_admin',
      'transfer',
    ]);
    expect(spec.findEntry('transfer')).toBeTruthy();
    expect(xdr.ScVal.scvU32(1).value).toBe(1);
  });
});
