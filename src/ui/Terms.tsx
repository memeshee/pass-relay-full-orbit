import { formatAmount } from '../domain/amount';
import type { MatchResult } from '../domain/types';

interface TermsProps {
  quote: MatchResult;
  endLedger?: number;
  latestLedger?: number;
}

/** The exact money and rights table shown before every participant approves. */
export function Terms({ quote, endLedger, latestLedger }: TermsProps) {
  const q = quote.quote;
  const remaining = endLedger !== undefined && latestLedger !== undefined ? Math.max(0, endLedger - latestLedger) : undefined;
  return (
    <section className="terms-sheet" aria-label="Exact exchange terms">
      <div className="terms-grid">
        <div><span>GA buyer pays</span><strong>{formatAmount(q.buyerPays)} <small>test XLM</small></strong><p>Receives GA-01. Maximum bid {formatAmount(quote.quote.gaFace)}.</p></div>
        <div><span>You add</span><strong>{formatAmount(q.extra)} <small>test XLM</small></strong><p>Your GA sale contributes {formatAmount(q.credit)} toward VIP-01.</p></div>
        <div><span>VIP seller receives</span><strong>{formatAmount(q.sellerReceives)} <small>net test XLM</small></strong><p>Transfers VIP-01 only when the complete exchange settles.</p></div>
        <div><span>Organizer receives</span><strong>{formatAmount(q.organizerReceives)} <small>test XLM</small></strong><p>{q.royalty > 0 ? `${formatAmount(q.rg)} GA royalty + ${formatAmount(q.rv)} VIP royalty.` : 'No royalty in this profile.'}</p></div>
      </div>
      {endLedger !== undefined && (
        <p className="ledger-window">Approval deadline: ledger <strong>{endLedger}</strong> (inclusive){remaining !== undefined ? ` · about ${remaining} ledgers remaining when last checked` : ''}. All approvals cover this one exchange. Network fees are paid separately by the test expense account.</p>
      )}
    </section>
  );
}
