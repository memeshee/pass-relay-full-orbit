import { describe, expect, it } from 'vitest';
import { MATRIX, assertMatrix, cellsByFamily, matrixPlan } from '../src/run/matrix';

describe('fixed comparison matrix', () => {
  it('contains exactly 27 ordered cells with immutable IDs', () => {
    expect(() => assertMatrix()).not.toThrow();
    expect(MATRIX).toHaveLength(27);
    expect(matrixPlan().map((c) => c.id)).toEqual(Array.from({ length: 27 }, (_, i) => String(i + 1).padStart(2, '0')));
  });

  it('keeps the planned profiles and special layers explicit', () => {
    expect(MATRIX.find((c) => c.id === '12')?.profile).toBe(1);
    expect(MATRIX.find((c) => c.id === '24')?.requiredLayer).toBe('ledger-failed');
    expect(MATRIX.find((c) => c.id === '25')?.route).toBe('reciprocal-swap');
    expect(MATRIX.find((c) => c.id === '27')?.profile).toBe(0);
    expect(cellsByFamily().baseline).toBe(4);
    expect(Object.values(cellsByFamily()).reduce((a, b) => a + b, 0)).toBe(27);
  });
});
