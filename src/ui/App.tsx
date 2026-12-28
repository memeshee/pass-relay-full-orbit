import { useEffect, useMemo, useState } from 'react';
import { contract, rpc } from '@stellar/stellar-sdk';
import { assertNetwork, createServer, TESTNET } from '../stellar/network';
import { hashWasm, manifestFromJson, type NetworkManifest } from '../stellar/read';
import { loadSpec, type Spec } from '../stellar/codec';
import { LiveBackend, type Specs } from '../run/exchange';
import { Session } from '../run/session';
import type { OfferInput } from '../domain/types';
import type { Role, SessionSnapshot } from '../domain/state';
import { formatAmount } from '../domain/amount';
import { Quote } from './Quote';
import { Consent } from './Consent';
import { Outcome } from './Outcome';

interface Loaded {
  manifest: NetworkManifest;
  session: Session;
  baseReserve: number;
  protocol: number;
}

async function loadSpecFile(path: string, expectedHash: string): Promise<Spec> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load the pinned contract interface (${path}).`);
  const wasm = new Uint8Array(await response.arrayBuffer());
  if (hashWasm(wasm) !== expectedHash) throw new Error(`The contract interface ${path} does not match the pinned deployment.`);
  return loadSpec(wasm);
}

async function boot(): Promise<Loaded> {
  const response = await fetch('/network.json');
  if (!response.ok) throw new Error('No Testnet deployment manifest is available.');
  const manifest = manifestFromJson(await response.json());
  if (!manifest.desk) throw new Error('The comparison deployment is incomplete.');
  const [office, relay, registry, desk] = await Promise.all([
    loadSpecFile('/contracts/office.wasm', manifest.office.wasmSha256),
    loadSpecFile('/contracts/relay.wasm', manifest.relay.wasmSha256),
    loadSpecFile('/contracts/registry.wasm', manifest.registry.wasmSha256),
    loadSpecFile('/contracts/desk.wasm', manifest.desk.wasmSha256),
  ]);
  const server = createServer();
  const snapshot = await assertNetwork(server);
  const sacClient = await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase });
  const specs: Specs = { office, relay, registry, desk, sac: sacClient.spec };
  const backend = new LiveBackend(server, manifest, specs);
  const session = new Session(backend, snapshot.baseReserve, { profile: 0, buyerPresent: true });
  return { manifest, session, baseReserve: snapshot.baseReserve, protocol: snapshot.protocolVersion };
}

export function App() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    boot().then((result) => {
      if (!live) return;
      setLoaded(result);
      setSnapshot(result.session.snapshot);
      result.session.subscribe((next) => { if (live) setSnapshot(next); });
    }).catch((error) => {
      if (live) setLoadError(error instanceof Error ? error.message : 'The Testnet service is unavailable.');
    });
    return () => { live = false; };
  }, []);

  const issued = loaded?.session.currentIssued;
  const passTier = snapshot?.phase === 'settled' ? 'VIP' : 'GA';
  const passSeat = passTier === 'VIP' ? 'VIP-01' : 'GA-01';
  const passLabel = snapshot?.phase === 'settled' ? 'Your pass' : issued ? 'Your pass · issuer confirmed' : 'Example pass';

  const run = async (operation: () => Promise<void>) => {
    setActionError(null);
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'That action did not complete.');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <main className="shell">
        <header className="site-header"><Brand /></header>
        <section className="loading-state" role="alert">
          <p className="eyebrow">Testnet unavailable</p>
          <h1>We couldn’t open a new case.</h1>
          <p>{loadError}</p>
          <p className="fine-print">No pass was created or changed. Try again when Stellar Testnet is available. Past public evidence is still readable from its saved links.</p>
          <button type="button" className="primary-button" onClick={() => window.location.reload()}>Try again</button>
        </section>
      </main>
    );
  }
  if (!loaded || !snapshot) {
    return (
      <main className="shell">
        <header className="site-header"><Brand /></header>
        <section className="loading-state" role="status">
          <p className="eyebrow">Pass Relay · Quarry Weekender</p>
          <h1>Checking Stellar Testnet…</h1>
          <p>Loading the pinned ticket interface and network state. Nothing is being signed or sent.</p>
        </section>
      </main>
    );
  }

  const { session } = loaded;
  const phase = snapshot.phase;
  const q = snapshot.quote.quote;
  const showQuote = phase === 'draft' || phase === 'superseded';

  return (
    <div className="app-frame">
      <header className="site-header">
        <Brand />
        <div className="header-right">
          <span className="testnet-badge">Testnet · no real money</span>
          <a className="compare-link" href="#compare">Compare</a>
        </div>
      </header>
      <main className="shell">
        <div className="counter-layout">
          <div className="pass-column">
            <p className="pass-kicker">{passLabel}</p>
            <div className={`pass ${passTier === 'VIP' ? 'pass-vip' : 'pass-ga'}`} role="img" aria-label={`${passLabel}: ${passSeat}, fictional Quarry Weekender pass, no venue admission`}>
              <div className="pass-face">
                <p className="pass-event">QUARRY / WEEKENDER</p>
                <svg className="pass-art" viewBox="0 0 360 120" aria-hidden="true">
                  <path d="M0 104 L0 92 H28 V78 H54 V86 H78 V62 H98 V72 H122 V54 H142 V70 H172 V88 H360 V120 H0 Z" fill="currentColor" opacity="0.9" />
                  <path d="M0 112 L52 104 H88 V112 H134 L164 86 H192 L218 98 H360 V120 H0 Z" fill="#C6462C" />
                  <circle cx="272" cy="42" r="19" fill="#C6462C" />
                  <path d="M190 120 L300 34" stroke="currentColor" strokeWidth="2.5" strokeDasharray="1 0" opacity="0.65" />
                </svg>
                <p className="pass-footer">Fictional event · No venue admission</p>
              </div>
              <div className="pass-stub">
                <span className="pass-tier">{passTier}</span>
                <span className="pass-seat">{passSeat}</span>
                <span className="pass-demo">Demo pass</span>
              </div>
            </div>
            <p className="custody-line">{passTier === 'VIP' ? 'VIP-01 is now held by your test account.' : 'GA-01 is still held by your test account.'} <span>No spare passes · Testnet example</span></p>
            <details className="involved">
              <summary>Who is involved?</summary>
              <p>A waiting buyer wants your GA. You hold GA and want VIP. A VIP holder is leaving and wants cash only. The fictional issuer, Office, checks the original passes.</p>
            </details>
          </div>
          <div className="task-column">
            {showQuote && (
              <Quote
                offer={session.currentOffer}
                quote={snapshot.quote}
                phase={phase}
                busy={busy}
                onChange={(offer: OfferInput) => { setActionError(null); try { session.updateOffer(offer); } catch (error) { setActionError(error instanceof Error ? error.message : 'Terms could not be changed.'); } }}
                onIssue={() => void run(() => session.issue())}
              />
            )}
            <Consent
              snapshot={snapshot}
              issued={issued}
              busy={busy}
              onPrepare={() => void run(() => session.prepare())}
              onApprove={(role: Role) => void run(() => session.approve(role))}
              onDecline={(role: Role) => { try { session.decline(role); } catch (error) { setActionError(error instanceof Error ? error.message : 'Could not decline.'); } }}
              onWithdraw={() => void run(() => session.withdraw())}
              onSubmit={() => void run(() => session.submit())}
            />
            <Outcome
              snapshot={snapshot}
              issued={issued}
              busy={busy}
              onCheckStatus={() => void run(() => session.checkStatus())}
              onRefresh={() => void run(async () => { await session.refreshCurrent(); })}
              onReset={() => { setActionError(null); try { session.reset(); } catch (error) { setActionError(error instanceof Error ? error.message : 'Could not start a fresh case.'); } }}
            />
            {actionError && <p className="error-text action-error" role="alert">{actionError}</p>}
          </div>
        </div>
        <section className="proof-strip" aria-label="Proof and context">
          <div><p className="eyebrow">What this proves</p><p>One exchange, not two hopeful sales. See the <a href="#compare">comparison and counterexample</a> from real Testnet runs.</p></div>
          <div><p className="eyebrow">Current quote</p><p>{formatAmount(q.extra)} test XLM extra · GA {formatAmount(q.gaFace)} · VIP {formatAmount(q.vipFace)}</p></div>
        </section>
      </main>
      <footer className="site-footer">
        <span>Stellar Testnet · fictional Quarry Weekender passes</span>
        <span>Original app code MIT · ticket registry credit in the repository</span>
        <span><a href="#compare">What this proves</a> · <a href="/network.json">Network manifest</a></span>
      </footer>
    </div>
  );
}

function Brand() {
  return (
    <a className="brand" href="#upgrade" aria-label="Pass Relay home">
      <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#FFD35B" /><path d="M2 9h9v13H2z M13 2h9v13h-9z" fill="#122825" /><circle cx="11" cy="15" r="2" fill="#FFD35B" /><circle cx="13" cy="9" r="2" fill="#FFD35B" /></svg>
      <span>Pass Relay</span>
    </a>
  );
}
