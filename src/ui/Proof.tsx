import { useEffect, useState } from 'react';
import { formatAmount } from '../domain/amount';
import { lookupEvidence, lookupLiveCase, parseCaseEvent, parseProofHash, type EvidenceHit, type LiveCaseHit } from '../evidence/lookup';
import type { CaseEvidence } from '../evidence/record';

function owner(value: unknown): string {
  return String((value as { owner?: unknown } | undefined)?.owner ?? '');
}

function ticketStatus(value: unknown): string {
  const status = (value as { status?: unknown } | undefined)?.status;
  if (typeof status === 'string') return status;
  if (status && typeof status === 'object' && 'tag' in status) return String((status as { tag: unknown }).tag);
  return '';
}

export function Proof({ kind, value }: { kind: 'hash' | 'event'; value: string }) {
  const [hit, setHit] = useState<EvidenceHit | null>(null);
  const [liveHit, setLiveHit] = useState<LiveCaseHit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true); setError(null); setHit(null); setLiveHit(null);
    const valid = kind === 'hash' ? parseProofHash(value) : parseCaseEvent(value);
    if (!valid) {
      setError(kind === 'hash' ? 'This proof link is malformed. A proof needs a 64-character lowercase transaction hash.' : 'This case link is malformed. A case needs a canonical unsigned event number.');
      setLoading(false);
      return;
    }
    lookupEvidence(kind, value).then(async (found) => {
      if (!live) return;
      if (found) {
        setHit(found);
        setLoading(false);
        return;
      }
      if (kind === 'event') {
        try {
          const liveCase = await lookupLiveCase(value);
          if (!live) return;
          if (liveCase) { setLiveHit(liveCase); setLoading(false); return; }
        } catch (err) {
          if (!live) return;
          setError(err instanceof Error ? err.message : 'The live case could not be read.');
          setLoading(false);
          return;
        }
      }
      setError('No saved case matches this public reference. It may belong to a different deployment, or it was never part of the recorded comparison.');
      setLoading(false);
    }).catch((err) => {
      if (!live) return;
      setError(err instanceof Error ? err.message : 'The saved evidence could not be read.');
      setLoading(false);
    });
    return () => { live = false; };
  }, [kind, value]);

  if (loading) return <section className="proof-page"><p className="eyebrow">Public evidence</p><h1>Checking saved records…</h1><p className="lede" role="status">Reading the versioned evidence index and verifying file digests. No wallet or signing is involved.</p></section>;
  if (liveHit) return <LiveCaseDetail hit={liveHit} />;
  if (error || !hit) return <section className="proof-page"><p className="eyebrow">Public evidence</p><h1>Reference not available.</h1><p className="error-text" role="alert">{error}</p><p className="fine-print">Saved runs are dated Testnet evidence. They do not prove real venue admission or current ownership after a network reset.</p><a href="#compare">See the comparison</a> · <a href="#upgrade">Start a fresh fictional case</a></section>;
  return <ProofDetail hit={hit} />;
}

function ProofDetail({ hit }: { hit: EvidenceHit }) {
  const e: CaseEvidence = hit.evidence;
  const q = e.caseData;
  const g = BigInt(q.ga_face);
  const v = BigInt(q.vip_face);
  const royalty = BigInt(q.royalty);
  const rg = (g * royalty) / 10_000n;
  const rv = (v * royalty) / 10_000n;
  const credit = g - rg;
  const net = v - rv;
  const extra = v - credit;
  const step = e.steps.find((item) => item.hash);
  return (
    <section className="proof-page" aria-labelledby="proof-heading">
      <p className="eyebrow">Public evidence · {hit.stage} · fictional Testnet passes</p>
      <h1 id="proof-heading">{e.title}</h1>
      <p className="lede">Dated automated protocol evidence from {e.createdAt}. Saved file digests were verified in your browser; this page does not sign or submit anything.</p>
      <div className="proof-banner"><strong>Historical record</strong> — current Testnet ownership can differ after later transfers, admission, expiry or a network reset. This is not real venue admission.</div>
      <div className="proof-columns">
        <div>
          <h2>Observed outcome</h2>
          <dl className="terms-list">
            <div><dt>Actual GA-01 owner after</dt><dd>{owner(e.after.tickets.ga) === q.buyer ? 'Waiting buyer' : owner(e.after.tickets.ga) === q.upgrader ? 'Upgrader' : owner(e.after.tickets.ga) === q.seller ? 'VIP seller' : owner(e.after.tickets.ga)}</dd></div>
            <div><dt>Actual VIP-01 owner after</dt><dd>{owner(e.after.tickets.vip) === q.upgrader ? 'Upgrader' : owner(e.after.tickets.vip) === q.seller ? 'VIP seller' : owner(e.after.tickets.vip)}</dd></div>
            <div><dt>Buyer balance change</dt><dd>{formatAmount(BigInt(e.after.balances.buyer?.sac ?? '0') - BigInt(e.before.balances.buyer?.sac ?? '0'))} test XLM</dd></div>
            <div><dt>Upgrader balance change</dt><dd>{formatAmount(BigInt(e.after.balances.upgrader?.sac ?? '0') - BigInt(e.before.balances.upgrader?.sac ?? '0'))} test XLM</dd></div>
            <div><dt>Seller balance change</dt><dd>{formatAmount(BigInt(e.after.balances.seller?.sac ?? '0') - BigInt(e.before.balances.seller?.sac ?? '0'))} test XLM</dd></div>
            <div><dt>Organizer balance change</dt><dd>{formatAmount(BigInt(e.after.balances.organizer?.sac ?? '0') - BigInt(e.before.balances.organizer?.sac ?? '0'))} test XLM</dd></div>
            <div><dt>Receipt present</dt><dd>{e.after.receipt ? 'yes' : 'no'}</dd></div>
          </dl>
          <h2>Proposed terms in the agreement</h2>
          <dl className="terms-list">
            <div><dt>Case / edition</dt><dd>{String(q.event)}</dd></div>
            <div><dt>Profile</dt><dd>{q.royalty / 100}% seller-side royalty on both sales</dd></div>
            <div><dt>GA buyer pays</dt><dd>{formatAmount(g)} test XLM</dd></div>
            <div><dt>Upgrader adds</dt><dd>{formatAmount(extra)} test XLM</dd></div>
            <div><dt>VIP seller net</dt><dd>{formatAmount(net)} test XLM</dd></div>
            <div><dt>Organizer royalties</dt><dd>{formatAmount(rg + rv)} test XLM</dd></div>
            <div><dt>GA sale contribution</dt><dd>{formatAmount(credit)} test XLM</dd></div>
          </dl>
          <p className="fine-print">These are the proposed terms, not a claim that every leg transferred. Compare them with the observed outcome and the step layers below (for example a refusal, partial sale, failed settlement or reciprocal swap).</p>
          <h2>Original rights, before and after</h2>
          <div className="owner-grid">
            <div><span>Before GA-01</span><code>{owner(e.before.tickets.ga)}</code></div>
            <div><span>After GA-01</span><code>{owner(e.after.tickets.ga)}</code></div>
            <div><span>Before VIP-01</span><code>{owner(e.before.tickets.vip)}</code></div>
            <div><span>After VIP-01</span><code>{owner(e.after.tickets.vip)} · {ticketStatus(e.after.tickets.vip)}</code></div>
          </div>
          <p className="fine-print">Buyer: <code>{q.buyer}</code><br />Upgrader: <code>{q.upgrader}</code><br />Seller: <code>{q.seller}</code></p>
        </div>
        <div>
          <h2>Steps and receipts</h2>
          <ol className="step-list">
            {e.steps.map((item, index) => (
              <li key={`${item.name}-${index}`}>
                <strong>{item.name}</strong> <span className={`step-layer layer-${item.layer}`}>{item.layer}</span>
                {item.pollStatus && <p>Ledger result: {item.pollStatus}{item.ledger ? ` at ledger ${item.ledger}` : ''}{item.feeCharged ? ` · fee ${item.feeCharged} stroops` : ''}</p>}
                {item.hash && <p><a href={`https://stellar.expert/explorer/testnet/tx/${item.hash}`} target="_blank" rel="noreferrer">Open transaction</a> <code>{item.hash}</code></p>}
                {item.error && <p className="fine-print">{item.error}</p>}
              </li>
            ))}
          </ol>
          <h2>Independent evidence file</h2>
          <p className="fine-print">Case {e.id} · attempt {e.attempt} · verdict {e.verdict}. The saved JSON contains raw before/after public state and is checked by an accounting oracle separate from the app's quote code.</p>
          <p><a href={`/evidence/${hit.stage}/cases/${e.id}-${e.attempt}.json`} target="_blank" rel="noreferrer">Open public case JSON</a></p>
          <p className="fine-print">Office <code>{e.manifest.office.id}</code><br />Registry <code>{e.manifest.registry.id}</code><br />Relay <code>{e.manifest.relay.id}</code><br />Native test asset <code>{e.manifest.asset.id}</code></p>
          {step && <p className="fine-print">Deployment manifest revision: {e.manifest.sourceRevision.slice(0, 7)}. Saved run: {e.createdAt}.</p>}
        </div>
      </div>
      <p className="button-row"><a className="primary-button" href="#upgrade">Try a new fictional case</a> <a className="secondary-link" href="#compare">Compare all paths</a></p>
    </section>
  );
}

function LiveCaseDetail({ hit }: { hit: LiveCaseHit }) {
  const { issued, state, manifest } = hit;
  const receipt = state.receipt;
  return (
    <section className="proof-page" aria-labelledby="live-proof-heading">
      <p className="eyebrow">Live Testnet read · fictional Quarry Weekender passes</p>
      <h1 id="live-proof-heading">Live Testnet case</h1>
      <p className="lede">This is a fresh read of the original issuer and Relay contracts for event {issued.event.toString()}. It is not a saved comparison case. No wallet, approval or signing is involved.</p>
      <div className="proof-banner"><strong>Live read</strong> — checked from Testnet RPC at read ledger {state.readLedgers.vip ?? state.readLedgers.ga ?? 'unknown'}. Ownership or status may change later. This is fictional admission, not a real venue ticket.</div>
      <div className="proof-columns">
        <div>
          <h2>Current rights</h2>
          <div className="owner-grid">
            <div><span>GA-01 owner</span><code>{String(state.tickets.ga.owner)}</code></div>
            <div><span>VIP-01 owner</span><code>{String(state.tickets.vip.owner)}</code></div>
            <div><span>GA status</span><code>{ticketStatus(state.tickets.ga)} · {state.validity.ga ? 'eligible now' : 'not eligible now'}</code></div>
            <div><span>VIP status</span><code>{ticketStatus(state.tickets.vip)} · {state.validity.vip ? 'eligible now' : 'not eligible now'}</code></div>
          </div>
          <p className="fine-print">Buyer: <code>{issued.buyer}</code><br />Upgrader: <code>{issued.upgrader}</code><br />Seller: <code>{issued.seller}</code><br />Organizer: <code>{issued.organizer}</code></p>
          <p className="fine-print">Withdrawn: {state.withdrawn ? 'yes — the VIP offer is closed' : 'no'} · Linked settlement receipt: {receipt ? 'present' : 'not present'}</p>
        </div>
        <div>
          <h2>Terms of this edition</h2>
          <dl className="terms-list">
            <div><dt>GA price</dt><dd>{formatAmount(BigInt(issued.ga_face))} test XLM</dd></div>
            <div><dt>VIP price</dt><dd>{formatAmount(BigInt(issued.vip_face))} test XLM</dd></div>
            <div><dt>Royalty</dt><dd>{issued.royalty / 100}% seller-side on both sales</dd></div>
            <div><dt>Current read ledger</dt><dd>{state.readLedgers.ga ?? state.readLedgers.vip ?? 'unknown'}</dd></div>
            <div><dt>Pass validity until (ledger time)</dt><dd>{String(issued.until)}</dd></div>
          </dl>
          <p className="fine-print">Office <code>{manifest.office.id}</code><br />Registry <code>{manifest.registry.id}</code><br />Relay <code>{manifest.relay.id}</code><br />Native test asset <code>{manifest.asset.id}</code></p>
        </div>
      </div>
      <p className="button-row"><a className="primary-button" href="#upgrade">Try a new fictional case</a> <a className="secondary-link" href="#compare">Compare all paths</a></p>
    </section>
  );
}
