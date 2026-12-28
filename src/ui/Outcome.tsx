import { useState } from 'react';
import type { SessionSnapshot } from '../domain/state';
import type { IssuedCase } from '../stellar/issue';
import { formatAmount } from '../domain/amount';

interface OutcomeProps {
  snapshot: SessionSnapshot;
  issued?: IssuedCase;
  onCheckStatus: () => void;
  onRefresh: () => void;
  onReset: () => void;
  onRetry?: () => void;
  canRetry?: boolean;
  busy?: boolean;
}

function shortAddress(value: string): string {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

export function Outcome({ snapshot, issued, onCheckStatus, onRefresh, onReset, onRetry, canRetry, busy }: OutcomeProps) {
  const { phase, hash, current, error, readError } = snapshot;
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const proofHref = snapshot.event ? `#case/${snapshot.event}` : hash ? `#proof/${hash}` : undefined;
  const copyReceipt = async () => {
    if (!proofHref) return;
    const url = `${window.location.origin}${window.location.pathname}${proofHref}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  };
  const txUrl = hash ? `https://stellar.expert/explorer/testnet/tx/${hash}` : undefined;

  if (phase === 'settled') {
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">Confirmed on Testnet ledger {snapshot.ledger ?? 'unknown'}</p>
        <h1 id="outcome-heading">VIP is yours.</h1>
        <p className="result-figure">You added {formatAmount(snapshot.quote.quote.extra)} <small>test XLM</small></p>
        <p className="lede">The ledger confirms both original passes moved: the buyer holds GA-01 and you hold VIP-01. The seller and organizer received the agreed sale proceeds; no passes were minted in settlement.</p>
        <dl className="terms-list">
          <div><dt>Buyer paid</dt><dd>{formatAmount(snapshot.quote.quote.buyerPays)} test XLM</dd></div>
          <div><dt>You paid</dt><dd>{formatAmount(snapshot.quote.quote.upgraderPays)} test XLM</dd></div>
          <div><dt>Seller received</dt><dd>{formatAmount(snapshot.quote.quote.sellerReceives)} test XLM net</dd></div>
          <div><dt>Organizer royalties</dt><dd>{formatAmount(snapshot.quote.quote.organizerReceives)} test XLM</dd></div>
          <div><dt>Network fee</dt><dd>{snapshot.feeCharged ? `${snapshot.feeCharged} stroops (test), paid separately by the temporary host fee account` : 'Not decoded from this record; see the transaction'}</dd></div>
          <div><dt>Settlement ledger</dt><dd>{snapshot.ledger ?? 'See the transaction'}</dd></div>
          <div><dt>Approval deadline (ledger)</dt><dd>{snapshot.endLedger ?? 'unknown'}</dd></div>
        </dl>
        {readError && (
          <div className="current-check" role="status">
            <h2>Settlement confirmed; issuer refresh unavailable</h2>
            <p>The ledger result above stands. Reading the latest issuer record failed: <span className="fine-print">{readError}</span></p>
            <p className="fine-print">Use <strong>Check my pass</strong> to re-read current ownership. Do not send the exchange again.</p>
          </div>
        )}
        {current && (
          <div className="current-check">
            <h2>Current issuer record</h2>
            <p>GA-01 owner: <code title={String(current.tickets.ga.owner)}>{shortAddress(String(current.tickets.ga.owner))}</code></p>
            <p>VIP-01 owner: <code title={String(current.tickets.vip.owner)}>{shortAddress(String(current.tickets.vip.owner))}</code></p>
            <p>Issuer eligibility for the current holder: GA {current.validity.ga ? 'yes' : 'no'} · VIP {current.validity.vip ? 'yes' : 'no'}</p>
            <p className="fine-print">Read at ledger {current.readLedgers.ga ?? current.readLedgers.vip ?? 'unknown'} (separate from the settlement ledger). Fictional Testnet issuer, not venue admission.</p>
          </div>
        )}
        {!current && !readError && <p className="fine-print" role="status">Reading the current issuer record… The settlement itself is already confirmed.</p>}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onRefresh} disabled={busy}>Check my pass</button>
          {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View transaction</a>}
          {proofHref && <a className="secondary-link" href={proofHref} target="_blank" rel="noreferrer">Open public proof</a>}
          <button type="button" className="text-button" onClick={() => void copyReceipt()}>Copy public receipt</button>
          <button type="button" className="text-button" onClick={onReset} disabled={busy}>Start a fresh case</button>
        </div>
        {copyState === 'copied' && <p className="fine-print" role="status">Public receipt link copied.</p>}
        {copyState === 'manual' && proofHref && <p className="fine-print" role="status">Copy this public receipt link: <code>{`${window.location.origin}${window.location.pathname}${proofHref}`}</code></p>}
        {txUrl && <p className="hash-line">Transaction: <code>{txUrl}</code></p>}
      </section>
    );
  }
  if (phase === 'withdrawn') {
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">Offer closed on Testnet ledger {snapshot.ledger ?? 'unknown'}</p>
        <h1 id="outcome-heading">VIP was withdrawn. You still hold GA-01.</h1>
        <p className="lede">The seller withdrew the VIP offer before exchange, so no linked sale funds moved and the original passes remain with their current holders.</p>
        {readError && <p className="fine-print" role="status">Withdrawal confirmed; issuer refresh unavailable ({readError}). Use Check my pass to re-read current ownership.</p>}
        {current && <p className="fine-print">Current issuer record: GA-01 owner {shortAddress(String(current.tickets.ga.owner))} · VIP-01 owner {shortAddress(String(current.tickets.vip.owner))}. Read at ledger {current.readLedgers.ga ?? 'unknown'}.</p>}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onRefresh} disabled={busy}>Check my pass</button>
          {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View withdrawal transaction</a>}
          {proofHref && <a className="secondary-link" href={proofHref} target="_blank" rel="noreferrer">Open public proof</a>}
          <button type="button" className="text-button" onClick={onReset} disabled={busy}>Start a fresh case</button>
        </div>
      </section>
    );
  }
  if (phase === 'unknown' || phase === 'confirming' || phase === 'sending' || phase === 'withdrawing') {
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">Outcome not confirmed</p>
        <h1 id="outcome-heading">{phase === 'sending' || phase === 'confirming' || phase === 'withdrawing' ? 'Checking the Testnet result…' : 'We can’t confirm the exchange yet.'}</h1>
        <p className="lede" role="status">{error ?? 'The transaction was submitted. Keep this public reference and check again; do not try to pay again.'}</p>
        {hash && <p className="hash-line">Transaction hash: <code>{hash}</code></p>}
        {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View transaction on Stellar Expert</a>}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onCheckStatus} disabled={busy}>Check status</button>
          <button type="button" className="text-button" onClick={onReset} disabled={busy}>Start a fresh case</button>
        </div>
        <p className="fine-print">A timeout is not a failure. The app will not submit a second transaction automatically.</p>
      </section>
    );
  }
  if (phase === 'failed' || phase === 'declined' || phase === 'expired' || phase === 'issuing') {
    const noSend = phase === 'failed' && !hash;
    const heading = phase === 'issuing' ? 'Setting up test passes…' : phase === 'declined' ? 'This attempt was declined.' : phase === 'expired' ? 'This offer expired.' : noSend ? 'Nothing was sent.' : 'The transaction was included but failed.';
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">{noSend ? 'Safe pre-send refusal' : 'Recorded outcome'}</p>
        <h1 id="outcome-heading">{heading}</h1>
        <p className="lede" role={phase === 'failed' ? 'alert' : 'status'}>{error ?? 'The app is checking the actual Testnet state before showing a result.'}</p>
        {hash && <p className="hash-line">Reference: <code>{hash}</code></p>}
        {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View transaction</a>}
        {current && <p className="fine-print">Current issuer record: GA-01 owner {shortAddress(String(current.tickets.ga.owner))} · VIP-01 owner {shortAddress(String(current.tickets.vip.owner))}.</p>}
        {(phase === 'failed' || phase === 'declined' || phase === 'expired') && (
          <div className="button-row">
            {canRetry && onRetry && <button type="button" className="primary-button" onClick={onRetry} disabled={busy}>Try exchange again</button>}
            <button type="button" className={canRetry ? 'secondary-button' : 'primary-button'} onClick={onReset} disabled={busy}>Start a fresh case</button>
          </div>
        )}
        {noSend && <p className="fine-print">No transaction hash exists, so nothing reached the ledger. A retry uses the same signed terms and still enforces the ledger deadline.</p>}
      </section>
    );
  }
  return null;
}
