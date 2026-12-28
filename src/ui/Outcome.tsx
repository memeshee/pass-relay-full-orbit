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
  busy?: boolean;
}

export function Outcome({ snapshot, issued, onCheckStatus, onRefresh, onReset, busy }: OutcomeProps) {
  const { phase, hash, current, error } = snapshot;
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const copyReceipt = async () => {
    if (!hash) return;
    const url = `${window.location.origin}${window.location.pathname}#proof/${hash}`;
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
        <p className="eyebrow">Confirmed on Testnet</p>
        <h1 id="outcome-heading">VIP is yours.</h1>
        <p className="result-figure">You added {formatAmount(snapshot.quote.quote.extra)} <small>test XLM</small></p>
        <p className="lede">The buyer holds GA-01, you hold VIP-01, and the seller received the agreed net proceeds. The original two passes moved; none were minted in settlement.</p>
        <dl className="terms-list">
          <div><dt>Buyer paid</dt><dd>{formatAmount(snapshot.quote.quote.buyerPays)} test XLM</dd></div>
          <div><dt>You paid</dt><dd>{formatAmount(snapshot.quote.quote.upgraderPays)} test XLM</dd></div>
          <div><dt>Seller received</dt><dd>{formatAmount(snapshot.quote.quote.sellerReceives)} test XLM net</dd></div>
          <div><dt>Organizer royalties</dt><dd>{formatAmount(snapshot.quote.quote.organizerReceives)} test XLM</dd></div>
          <div><dt>Network fee</dt><dd>{snapshot.feeCharged ? `${snapshot.feeCharged} stroops (test)` : 'See the transaction record'}</dd></div>
          <div><dt>Ended at ledger</dt><dd>{snapshot.endLedger}</dd></div>
        </dl>
        {current && (
          <div className="current-check">
            <h2>Current issuer record</h2>
            <p>GA-01 owner: <code>{String(current.tickets.ga.owner)}</code></p>
            <p>VIP-01 owner: <code>{String(current.tickets.vip.owner)}</code></p>
            <p>Eligible now: GA {current.validity.ga ? 'yes' : 'no'} · VIP {current.validity.vip ? 'yes' : 'no'}</p>
            <p className="fine-print">Checked at ledger {current.readLedgers.vip ?? 'unknown'}. This is a fictional Testnet issuer, not venue admission.</p>
          </div>
        )}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onRefresh} disabled={busy}>Check my pass</button>
          {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View transaction</a>}
          <a className="secondary-link" href={`#proof/${hash}`}>Open public proof</a>
          <button type="button" className="text-button" onClick={() => void copyReceipt()}>Copy public receipt</button>
          <button type="button" className="text-button" onClick={onReset} disabled={busy}>Start a fresh case</button>
        </div>
        {copyState === 'copied' && <p className="fine-print" role="status">Public receipt link copied.</p>}
        {copyState === 'manual' && hash && <p className="fine-print" role="status">Copy this public receipt link: <code>{`${window.location.origin}${window.location.pathname}#proof/${hash}`}</code></p>}
        {txUrl && <p className="hash-line">Public receipt: <code>{txUrl}</code></p>}
      </section>
    );
  }
  if (phase === 'withdrawn') {
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">Offer closed on Testnet</p>
        <h1 id="outcome-heading">VIP was withdrawn. You still hold GA-01.</h1>
        <p className="lede">No linked sale funds moved. The seller withdrew the VIP offer before exchange, so the original passes remain with their current holders.</p>
        {current && <p className="fine-print">Issuer record: GA-01 owner {String(current.tickets.ga.owner)} · VIP-01 owner {String(current.tickets.vip.owner)}.</p>}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onRefresh} disabled={busy}>Check my pass</button>
          {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View withdrawal transaction</a>}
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
        <p className="lede" role="status">{error ?? 'The transaction has been submitted. Keep this public reference and check again; do not try to pay again.'}</p>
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
  if (phase === 'failed' || phase === 'declined' || phase === 'expired' || phase === 'issuing' || phase === 'preparing') {
    const heading = phase === 'issuing' ? 'Setting up test passes…' : phase === 'preparing' ? 'Preparing the agreement…' : phase === 'declined' ? 'This attempt was declined.' : phase === 'expired' ? 'This offer expired.' : 'The exchange did not complete.';
    return (
      <section className="outcome-panel" aria-labelledby="outcome-heading">
        <p className="eyebrow">Nothing has been left to chance</p>
        <h1 id="outcome-heading">{heading}</h1>
        <p className="lede" role={phase === 'failed' ? 'alert' : 'status'}>{error ?? 'The app is checking the actual Testnet state before showing a result.'}</p>
        {hash && <p className="hash-line">Reference: <code>{hash}</code></p>}
        {txUrl && <a className="secondary-link" href={txUrl} target="_blank" rel="noreferrer">View transaction</a>}
        {current && <p className="fine-print">Current issuer record: GA-01 owner {String(current.tickets.ga.owner)} · VIP-01 owner {String(current.tickets.vip.owner)}.</p>}
        {(phase === 'failed' || phase === 'declined' || phase === 'expired') && (
          <div className="button-row">
            <button type="button" className="primary-button" onClick={onReset} disabled={busy}>Start a fresh case</button>
          </div>
        )}
      </section>
    );
  }
  return null;
}
