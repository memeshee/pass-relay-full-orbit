import { describe, expect, it } from 'vitest';
import { parseCaseEvent, parseProofHash, proofPath, casePath } from '../src/evidence/lookup';

describe('public proof routes', () => {
  it('accepts only strict lowercase hashes and canonical event ids', () => {
    expect(parseProofHash('ab'.repeat(32))).toBe('ab'.repeat(32));
    expect(parseProofHash('AB'.repeat(32))).toBeNull();
    expect(parseProofHash('ab'.repeat(31))).toBeNull();
    expect(parseProofHash('../network.json')).toBeNull();
    expect(parseCaseEvent('0')).toBe('0');
    expect(parseCaseEvent('32258430613623583')).toBe('32258430613623583');
    expect(parseCaseEvent('01')).toBeNull();
    expect(parseCaseEvent('-1')).toBeNull();
    expect(parseCaseEvent('1e3')).toBeNull();
  });

  it('builds read-only proof and case links', () => {
    expect(proofPath('ab'.repeat(32))).toBe(`#proof/${'ab'.repeat(32)}`);
    expect(casePath('123')).toBe('#case/123');
  });
});
