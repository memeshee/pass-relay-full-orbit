export interface FailureExplanation {
  title: string;
  next: string;
  retryable: boolean;
}

/** Turn known provider/contract failure families into plain next steps without inventing a cause. */
export function explainFailure(message: string): FailureExplanation {
  const text = message.toLowerCase();
  if (text.includes('failed to fetch') || text.includes('could not be reached') || text.includes('providerunavailable')) {
    return { title: 'Stellar Testnet could not be reached.', next: 'Keep any public transaction hash and use read-only status checks when service returns. Nothing is resent automatically.', retryable: true };
  }
  if (text.includes('expired') || text.includes('outside window') || text.includes('invalidwindow')) {
    return { title: 'The approval window is closed.', next: 'Start a fresh case and request new signatures. An expired approval cannot be reused.', retryable: true };
  }
  if (text.includes('alreadyused') || text.includes('already used') || text.includes('consumed')) {
    return { title: 'This edition has already been used.', next: 'Check the public case reference. A fresh fictional edition is needed for another exchange.', retryable: true };
  }
  if (text.includes('withdrawn')) {
    return { title: 'The VIP seller withdrew this offer.', next: 'GA-01 stays with the upgrader. Start a fresh case if you want to try again.', retryable: true };
  }
  if (text.includes('extra cap') || text.includes('need 62') || text.includes('cap')) {
    return { title: 'Your spending limit is below the required extra.', next: 'Increase the maximum only if you choose to. The app never changes your budget automatically.', retryable: true };
  }
  if (text.includes('insufficient') || text.includes('buyer cap') || text.includes('seller minimum')) {
    return { title: 'One participant’s funds or limit do not meet the terms.', next: 'Review the exact amounts. No sale funds or passes moved.', retryable: true };
  }
  if (text.includes('approval') || text.includes('signature') || text.includes('authorization')) {
    return { title: 'A required approval is missing or does not match.', next: 'Request fresh approvals for the unchanged terms. No exchange was submitted.', retryable: true };
  }
  if (text.includes('unknown') || text.includes('can’t confirm') || text.includes('timeout')) {
    return { title: 'The outcome is not confirmed yet.', next: 'Keep the public hash and check its status. Do not pay or submit a second time.', retryable: true };
  }
  return { title: 'That action did not complete.', next: 'Read the message, check the current pass and try a fresh case if the offer is closed.', retryable: true };
}

export function StatusNotice({ message, onRetry, retryLabel = 'Try again' }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  const explanation = explainFailure(message);
  return (
    <section className="status-notice" role="alert">
      <h2>{explanation.title}</h2>
      <p>{message}</p>
      <p className="fine-print">{explanation.next}</p>
      {onRetry && explanation.retryable && <button type="button" className="primary-button" onClick={onRetry}>{retryLabel}</button>}
    </section>
  );
}
