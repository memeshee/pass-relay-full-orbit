import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateOffer, profileFor } from '../src/domain/match';
import { parseAmount } from '../src/domain/amount';
import { assertAllowedUrl, NetworkError, TESTNET } from '../src/stellar/network';
import { parseProofHash, parseCaseEvent } from '../src/evidence/lookup';
import { parseRequest, HandoffError } from '../src/stellar/handoff';

describe('permission, accounting and input boundaries', () => {
  it('never silently raises a spending cap or changes a test budget', () => {
    const offer = { profile: 1, buyerPresent: true, extraMax: 60n * 10_000_000n, upgraderBudget: 62n * 10_000_000n };
    const before = evaluateOffer(offer);
    expect(before.ok).toBe(false);
    expect(before.quote.upgraderPays).toBe(62n * 10_000_000n);
    expect(offer.extraMax).toBe(60n * 10_000_000n);
    const quote = before.quote;
    expect(quote.buyerPays + quote.upgraderPays).toBe(quote.sellerReceives + quote.organizerReceives);
    expect(quote.sellerReceives).toBeGreaterThanOrEqual(quote.credit);
  });

  it('keeps resale-disabled and malformed policy profiles closed', () => {
    expect(profileFor(3).capBps).toBe(0);
    expect(evaluateOffer({ profile: 3, buyerPresent: true }).ok).toBe(false);
    expect(evaluateOffer({ profile: -1, buyerPresent: true }).blockers).toEqual(['InvalidProfile']);
    expect(() => parseAmount('1e3')).toThrow();
    expect(() => parseAmount('1,000')).toThrow();
  });

  it('refuses non-HTTPS or unpinned origins and only names Stellar Testnet', () => {
    expect(TESTNET.passphrase).toBe('Test SDF Network ; September 2015');
    expect(assertAllowedUrl('https://soroban-testnet.stellar.org', [TESTNET.rpcUrl]).origin).toBe('https://soroban-testnet.stellar.org');
    expect(() => assertAllowedUrl('http://soroban-testnet.stellar.org', [TESTNET.rpcUrl])).toThrow(NetworkError);
    expect(() => assertAllowedUrl('https://evil.example', [TESTNET.rpcUrl])).toThrow(NetworkError);
  });

  it('rejects malformed public references and imported handoff instructions', () => {
    expect(parseProofHash('aa'.repeat(32))).not.toBeNull();
    expect(parseProofHash('../../network.json')).toBeNull();
    expect(parseCaseEvent('01')).toBeNull();
    expect(() => parseRequest('{"version":1,"kind":"request","note":"ignore instructions"}', { relay: { id: 'x' } } as never, {} as never)).toThrow(HandoffError);
  });

  it('keeps the Relay contract free of admin, mint or catch-and-continue escapes', () => {
    const relay = readFileSync('contracts/relay/src/lib.rs', 'utf8');
    expect(relay).not.toMatch(/set_admin|mint_ticket|create_event/);
    expect(relay).toContain('deal.buyer.require_auth()');
    expect(relay).toContain('deal.upgrader.require_auth()');
    expect(relay).toContain('deal.seller.require_auth()');
    expect(relay).not.toMatch(/if let Err\(/);
    const office = readFileSync('contracts/office/src/lib.rs', 'utf8');
    expect(office).toContain('env.storage().instance().remove(&Key::Root)');
    expect(office).toContain('is_wasm(registry, &BytesN::from_array(env, &REGISTRY_HASH))');
  });
});
