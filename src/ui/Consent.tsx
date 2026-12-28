import type { SessionSnapshot, Role } from '../domain/state';
import type { IssuedCase } from '../stellar/issue';

interface ConsentProps {
  snapshot: SessionSnapshot;
  issued?: IssuedCase;
  onPrepare: () => void;
  onApprove: (role: Role) => void;
  onDecline: (role: Role) => void;
  onWithdraw: () => void;
  onSubmit: () => void;
  busy?: boolean;
}

const roleCopy: Record<Role, { label: string; action: string; gives: string; gets: string }> = {
  buyer: { label: 'Waiting buyer', action: 'Approve as GA buyer', gives: 'Pays the GA price to the seller and organizer.', gets: 'Receives GA-01 if the whole exchange settles.' },
  seller: { label: 'VIP seller', action: 'Approve as VIP seller', gives: 'Transfers VIP-01 if the whole exchange settles.', gets: 'Receives the agreed net proceeds.' },
  upgrader: { label: 'You · GA holder', action: 'Approve my extra and exchange', gives: 'Pays only the extra amount and transfers GA-01 if VIP transfers to you.', gets: 'Receives VIP-01 in the same exchange.' },
};

export function Consent({ snapshot, issued, onPrepare, onApprove, onDecline, onWithdraw, onSubmit, busy }: ConsentProps) {
  const { phase, roles, quote } = snapshot;
  const q = quote.quote;
  const allApproved = roles.buyer === 'approved' && roles.seller === 'approved' && roles.upgrader === 'approved';

  if (phase === 'ready') {
    return (
      <section className="consent-panel" aria-labelledby="consent-heading">
        <p className="eyebrow">Passes issued · review next</p>
        <h1 id="consent-heading">Your GA is still yours.</h1>
        <p className="lede">Nothing changes hands until each participant approves this exact exchange.</p>
        <dl className="terms-list">
          <div><dt>GA-01 → waiting buyer</dt><dd>Buyer pays {formatValue(q.buyerPays)} test XLM</dd></div>
          <div><dt>VIP-01 → you</dt><dd>You add {formatValue(q.extra)} test XLM</dd></div>
          <div><dt>VIP seller receives</dt><dd>{formatValue(q.sellerReceives)} test XLM net</dd></div>
          <div><dt>Organizer receives</dt><dd>{formatValue(q.organizerReceives)} test XLM royalties</dd></div>
        </dl>
        {issued && <p className="fine-print">Edition {issued.event.toString()} · expires at ledger {snapshot.endLedger} (inclusive). Network fees are paid separately by the test expense account.</p>}
        <div className="button-row">
          <button type="button" className="primary-button" onClick={onPrepare} disabled={busy}>Review approvals</button>
          <button type="button" className="text-button danger" onClick={onWithdraw} disabled={busy}>Have the VIP seller withdraw</button>
        </div>
        <p className="fine-print">“Withdraw” is a real Testnet action by the seller. It is different from declining an unsigned offer.</p>
      </section>
    );
  }

  if (phase === 'preparing') {
    return <section className="consent-panel"><p className="eyebrow">Preparing the agreement</p><h1>Building one exact exchange…</h1><p className="lede" role="status">The app is simulating the contract call and checking each participant's actions. No approval has been requested yet.</p></section>;
  }

  if (phase === 'collecting' || phase === 'authorized') {
    return (
      <section className="consent-panel" aria-labelledby="consent-heading">
        <p className="eyebrow">One exchange · three approvals</p>
        <h1 id="consent-heading">{allApproved ? 'Ready to exchange.' : 'Your GA is still yours.'}</h1>
        <p className="lede">Each approval covers this one exchange only. One person controls all three Testnet accounts in this tab.</p>
        <ul className="approval-list">
          {(Object.keys(roleCopy) as Role[]).map((role) => {
            const status = roles[role];
            return (
              <li key={role} className={`approval-row status-${status}`}>
                <div>
                  <strong>{roleCopy[role].label}</strong>
                  <p>{roleCopy[role].gives} {roleCopy[role].gets}</p>
                </div>
                <span className="status-label">{status === 'approved' ? 'Approved' : status === 'declined' ? 'Declined' : 'Waiting'}</span>
                {status === 'waiting' && phase === 'collecting' && (
                  <div className="button-row">
                    <button type="button" className="secondary-button" onClick={() => onApprove(role)} disabled={busy}>{roleCopy[role].action}</button>
                    <button type="button" className="text-button danger" onClick={() => onDecline(role)} disabled={busy}>Decline</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {allApproved && (
          <div className="primary-action">
            <button type="button" className="primary-button" onClick={onSubmit} disabled={busy}>Exchange now · add {formatValue(q.extra)} test XLM</button>
            <p className="fine-print">One transaction transfers both original passes and pays the seller and organizer. If anything is no longer valid, nothing moves.</p>
          </div>
        )}
        {!allApproved && (
          <p className="fine-print">Approve as each role in turn. You can also <button type="button" className="text-button danger inline" onClick={onWithdraw} disabled={busy}>have the VIP seller withdraw</button> before exchange.</p>
        )}
        {issued && <p className="fine-print">Edition {issued.event.toString()} · end ledger {snapshot.endLedger} (inclusive). Approvals expire with that ledger.</p>}
      </section>
    );
  }
  return null;
}

function formatValue(value: bigint): string {
  const whole = value / 10_000_000n;
  const frac = (value % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}
