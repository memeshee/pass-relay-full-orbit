import { useEffect, useState } from 'react';
import { formatAmount } from '../domain/amount';
import { loadComparisonCatalog, type ComparisonCatalog } from '../evidence/catalog';
import type { CaseEvidence } from '../evidence/record';

const KEY_CASES = ['01', '02', '03', '04', '05', '06', '07', '10', '24', '25'];

function ownerOf(ticket: unknown): string {
  return String((ticket as { owner?: unknown } | undefined)?.owner ?? '');
}
function statusOf(ticket: unknown): string {
  const status = (ticket as { status?: unknown } | undefined)?.status;
  if (typeof status === 'string') return status;
  if (status && typeof status === 'object' && 'tag' in status) return String((status as { tag: unknown }).tag);
  return '';
}
function balanceDelta(e: CaseEvidence, role: 'buyer' | 'upgrader' | 'seller' | 'organizer'): bigint {
  const before = BigInt(e.before.balances[role]?.sac ?? '0');
  const after = BigInt(e.after.balances[role]?.sac ?? '0');
  return after - before;
}

function scenario(e: CaseEvidence): { first: string; interruption: string; final: string } {
  const buyer = e.caseData.buyer;
  const upgrader = e.caseData.upgrader;
  const seller = e.caseData.seller;
  const ga = ownerOf(e.after.tickets.ga);
  const vip = ownerOf(e.after.tickets.vip);
  const names: Record<string, string> = { [buyer]: 'waiting buyer', [upgrader]: 'upgrader', [seller]: 'VIP seller' };
  const finalOwners = `GA-01: ${names[ga] ?? ga.slice(0, 6)} · VIP-01: ${names[vip] ?? vip.slice(0, 6)}`;
  const finalBalances = `Buyer ${formatAmount(balanceDelta(e, 'buyer'))}, upgrader ${formatAmount(balanceDelta(e, 'upgrader'))}, seller +${formatAmount(balanceDelta(e, 'seller'))}, organizer +${formatAmount(balanceDelta(e, 'organizer'))} test XLM`;
  if (e.id === '01' || e.id === '16') return { first: 'No first commitment: the independent VIP purchase was refused before submission.', interruption: 'Not reached: the upgrader keeps GA and the 60/975 extra.', final: `Unchanged: ${finalOwners}. ${finalBalances}.` };
  if (e.id === '02' || e.id === '14' || e.id === '17') return { first: 'GA sale completes. The buyer holds GA-01; the upgrader holds no pass until VIP is bought.', interruption: 'No interruption in this uninterrupted control.', final: `${finalOwners}. ${finalBalances}.` };
  if (e.id === '03' || e.id === '15' || e.id === '18') return { first: 'VIP moves to the comparison Desk under a hard hold; upgrader keeps GA and can sell it.', interruption: 'Seller withdrawal is refused while VIP is held. The upgrader holds no admission pass during the hold.', final: `${finalOwners}. ${finalBalances}. The hold adds temporary VIP custody, not an admission pass.` };
  if (e.id === '04' || e.id === '13' || e.id === '19') return { first: 'No intermediate state: the linked exchange is one commit.', interruption: 'Refused before commit if a seller withdraws; the original GA remains with the upgrader.', final: `${finalOwners}. ${finalBalances}.` };
  if (e.id === '05') return { first: 'GA sale completes; upgrader has no GA pass and received the sale proceeds.', interruption: 'Seller withdraws VIP. The buyer keeps GA-01.', final: `${finalOwners}. ${finalBalances}. The upgrader has neither pass.` };
  if (e.id === '06') return { first: 'VIP is held by the Desk, then GA is sold; seller withdrawal is refused during the hold.', interruption: 'The hold protects VIP until the later purchase.', final: `${finalOwners}. ${finalBalances}.` };
  if (e.id === '07') return { first: 'Linked approvals are enforced, then the seller withdraws before submission.', interruption: 'The prepared linked transaction is included and FAILED; no sale asset moves.', final: `GA-01 remains with the upgrader; VIP-01 remains with the seller. ${finalBalances}.` };
  if (e.id === '10') return { first: 'VIP is reserved and GA is sold. The upgrader holds no GA pass during the hold.', interruption: 'The second sale is withheld through expiry; the held purchase is refused.', final: `${finalOwners}. ${finalBalances}. VIP returns only to the seller; the upgrader has neither pass.` };
  if (e.id === '24') return { first: 'Linked approvals are enforced, then a separate 0.01 test-XLM debit leaves the upgrader short.', interruption: 'The unchanged envelope is included and FAILED; sale assets do not move relative to the perturbed state.', final: `GA-01 remains with the upgrader; VIP-01 remains with the seller. Sale deltas ${finalBalances}.` };
  if (e.id === '25') return { first: 'Seller prefers GA in return, not cash; both holders swap directly.', interruption: 'No three-party exchange is needed; the unused buyer is not charged.', final: `${finalOwners}. ${finalBalances}.` };
  return { first: e.steps[0] ? `${e.steps[0].name} (${e.steps[0].layer})` : 'No step recorded.', interruption: e.steps.slice(1).map((s) => `${s.name}: ${s.layer}`).join('; ') || 'See saved case.', final: `${finalOwners}. ${finalBalances}.` };
}

export function Compare() {
  const [catalog, setCatalog] = useState<ComparisonCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [family, setFamily] = useState(() => (typeof window !== 'undefined' ? window.sessionStorage.getItem('pass-relay-compare-family') ?? 'all' : 'all'));
  useEffect(() => { try { window.sessionStorage.setItem('pass-relay-compare-family', family); } catch { /* storage unavailable */ } }, [family]);
  useEffect(() => {
    let live = true;
    loadComparisonCatalog().then((loaded) => { if (live) setCatalog(loaded); }).catch((err) => { if (live) setError(err instanceof Error ? err.message : 'The saved comparison could not be read.'); });
    return () => { live = false; };
  }, []);
  if (error) return <section className="compare-page"><p className="eyebrow">Saved comparison</p><h1>Comparison unavailable.</h1><p className="error-text" role="alert">{error}</p><p className="fine-print">No positive result is generated when the evidence files are missing or inconsistent.</p><a href="#upgrade">Try a new fictional case</a></section>;
  if (!catalog) return <section className="compare-page"><p className="eyebrow">Saved comparison</p><h1>Loading the Testnet runs…</h1><p className="lede" role="status">Verifying evidence digests and reading the saved steps. No wallet or network write is involved.</p></section>;
  const cases = KEY_CASES.map((id) => catalog.cases[id]).filter((e): e is CaseEvidence => Boolean(e));
  const families = ['all', ...Array.from(new Set(cases.map((e) => e.family)))];
  const shown = family === 'all' ? cases : cases.filter((e) => e.family === family);
  return (
    <section className="compare-page" aria-labelledby="compare-heading">
      <p className="eyebrow">Saved Testnet comparison · {catalog.stage} · {catalog.createdAt.slice(0, 10)}</p>
      <h1 id="compare-heading">What if the seller leaves?</h1>
      <p className="lede">The same original GA and VIP passes, the same issuer and the same funded test accounts. These are recorded Testnet protocol runs, not a venue partnership or human trial.</p>
      <div className="compare-controls">
        <label htmlFor="family-filter">Show case family</label>
        <select id="family-filter" value={family} onChange={(event) => setFamily(event.target.value)}>{families.map((name) => <option key={name} value={name}>{name === 'all' ? 'All key controls' : name}</option>)}</select>
        <span className="fine-print">{shown.length} of {cases.length} key cases · {catalog.manifest.office.id.slice(0, 10)}… deployment</span>
      </div>
      <div className="compare-table-wrap">
        <table className="compare-table">
          <caption>Observed outcomes from saved evidence. Links open the exact case JSON or a public proof.</caption>
          <thead><tr><th scope="col">Case</th><th scope="col">After first commitment</th><th scope="col">After interruption</th><th scope="col">Final holder and spend</th><th scope="col">Evidence</th></tr></thead>
          <tbody>
            {shown.map((e) => {
              const s = scenario(e);
              const hash = e.steps.find((step) => step.hash)?.hash;
              return <tr key={e.id} id={`compare-${e.id}`} data-case={e.id}><th scope="row"><span className="case-id">{e.id}</span><strong>{e.title}</strong><small>{e.route}</small></th><td data-label="After first commitment">{s.first}</td><td data-label="After interruption">{s.interruption}</td><td data-label="Final holder and spend">{s.final}</td><td data-label="Evidence"><a href={`#case/${String(e.caseData.event)}`}>Case {e.id}</a>{hash && <><br /><a href={`#proof/${hash}`}>Proof</a></>}<br /><a href={`/evidence/${catalog.stage}/cases/${e.id}-${e.attempt}.json`} target="_blank" rel="noreferrer">JSON</a></td></tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="fine-print">Hard hold results protect VIP only while held and temporarily move it to the comparison Desk. Cell 25 is a deliberate counterexample where a direct swap is simpler. Cells 24 and 07 require an included failed transaction; see the case JSON for raw before/after state and transaction links. No competitor's private system was run; the independent-sale and hold controls were implemented in this project.</p>
      <div className="button-row"><a className="primary-button" href="#upgrade">Try a new fictional case</a><a className="secondary-link" href="/network.json">Network manifest</a></div>
    </section>
  );
}
