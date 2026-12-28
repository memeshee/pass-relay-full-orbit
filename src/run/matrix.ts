export type MatrixRoute =
  | 'buy-first'
  | 'sell-first'
  | 'held'
  | 'linked'
  | 'sell-then-withdraw'
  | 'hold-sell-withdraw-then-buy'
  | 'linked-stale-withdraw'
  | 'linked-then-withdraw'
  | 'linked-replay'
  | 'hold-withhold-expire'
  | 'linked-lost-response'
  | 'linked-fee-cap'
  | 'linked-fee-exact'
  | 'sell-first-fee'
  | 'held-fee'
  | 'no-buyer'
  | 'resale-disabled'
  | 'outside-window'
  | 'missing-seller'
  | 'late-failed'
  | 'reciprocal-swap'
  | 'admit-once'
  | 'expired-refresh';

export interface MatrixCell {
  id: string;
  profile: 0 | 1 | 2 | 3 | 4;
  route: MatrixRoute;
  title: string;
  expected: string;
  requiredLayer: 'client-stop' | 'simulated-rejection' | 'rpc-rejected' | 'ledger-failed' | 'ledger-success' | 'unknown';
  family: 'baseline' | 'withdrawal' | 'replay' | 'interruption' | 'fee' | 'price' | 'eligibility' | 'approval' | 'failure' | 'counterexample' | 'admission' | 'expiry' | 'admission';
}

const cells: MatrixCell[] = [
  { id: '01', profile: 0, route: 'buy-first', title: 'Buy VIP first with only the 60 extra budget', expected: 'Simulation refuses the full 100 VIP sale; no pass or sale funds move.', requiredLayer: 'simulated-rejection', family: 'baseline' },
  { id: '02', profile: 0, route: 'sell-first', title: 'Sell GA first, then buy VIP', expected: 'Both independent sales complete; the intermediate state has no GA for the upgrader.', requiredLayer: 'ledger-success', family: 'baseline' },
  { id: '03', profile: 0, route: 'held', title: 'Reserve VIP, sell GA, then buy the held VIP', expected: 'The hold blocks seller withdrawal; the two independent sales complete.', requiredLayer: 'ledger-success', family: 'baseline' },
  { id: '04', profile: 0, route: 'linked', title: 'Linked settlement on the same terms', expected: 'Both existing rights move and 40/60/100 settles in one transaction.', requiredLayer: 'ledger-success', family: 'baseline' },
  { id: '05', profile: 0, route: 'sell-then-withdraw', title: 'Sell GA first, then VIP seller withdraws', expected: 'GA belongs to the buyer; the upgrader has neither pass and has received only 40.', requiredLayer: 'ledger-success', family: 'withdrawal' },
  { id: '06', profile: 0, route: 'hold-sell-withdraw-then-buy', title: 'Hard hold blocks withdrawal before the two sales finish', expected: 'Withdrawal is refused while VIP is held; the held purchase then delivers VIP.', requiredLayer: 'simulated-rejection', family: 'withdrawal' },
  { id: '07', profile: 0, route: 'linked-stale-withdraw', title: 'Withdraw after linked approvals are enforced', expected: 'The prepared linked transaction is included and fails; GA stays with U and sale funds do not move.', requiredLayer: 'ledger-failed', family: 'withdrawal' },
  { id: '08', profile: 0, route: 'linked-then-withdraw', title: 'Try to withdraw after linked settlement', expected: 'Withdrawal is refused; the settled ownership is final.', requiredLayer: 'simulated-rejection', family: 'withdrawal' },
  { id: '09', profile: 0, route: 'linked-replay', title: 'Replay the identical envelope and try a fresh consumed-case call', expected: 'At most one settlement applies; the fresh call is refused and no second receipt exists.', requiredLayer: 'simulated-rejection', family: 'replay' },
  { id: '10', profile: 0, route: 'hold-withhold-expire', title: 'Withhold the second sale until the hard hold expires', expected: 'There is a period with no admission pass for the upgrader; after expiry VIP returns to S and the held purchase is refused.', requiredLayer: 'simulated-rejection', family: 'interruption' },
  { id: '11', profile: 0, route: 'linked-lost-response', title: 'Lose the submission response locally', expected: 'Read-only lookup by the recorded hash confirms one settlement; no second send.', requiredLayer: 'ledger-success', family: 'interruption' },
  { id: '12', profile: 1, route: 'linked-fee-cap', title: '5% royalties with a 60 cap', expected: 'Quote and simulation refuse; GA nets 38, so 62 is required.', requiredLayer: 'simulated-rejection', family: 'fee' },
  { id: '13', profile: 1, route: 'linked-fee-exact', title: '5% royalties with a 62 cap', expected: 'Linked settlement pays buyer 40, upgrader 62, seller 95 and organizer 7.', requiredLayer: 'ledger-success', family: 'fee' },
  { id: '14', profile: 1, route: 'sell-first-fee', title: 'Independent sales at 5% royalties', expected: 'Same final balances and both sales succeed; intermediate state still lacks GA.', requiredLayer: 'ledger-success', family: 'fee' },
  { id: '15', profile: 1, route: 'held-fee', title: 'Hard hold at 5% royalties', expected: 'Same final balances and both sales succeed after the hold.', requiredLayer: 'ledger-success', family: 'fee' },
  { id: '16', profile: 2, route: 'buy-first', title: 'Buy first at the independent 500/1475 prices', expected: 'Simulation refuses the 1475 VIP sale with only 975 extra.', requiredLayer: 'simulated-rejection', family: 'price' },
  { id: '17', profile: 2, route: 'sell-first', title: 'Sell first at 500/1475', expected: 'Both sales succeed; seller receives 1475 and upgrader spends 975.', requiredLayer: 'ledger-success', family: 'price' },
  { id: '18', profile: 2, route: 'held', title: 'Hard hold at 500/1475', expected: 'Hold and both sales succeed; same final net amounts.', requiredLayer: 'ledger-success', family: 'price' },
  { id: '19', profile: 2, route: 'linked', title: 'Linked settlement at 500/1475', expected: 'One linked settlement spends 975 extra and pays seller 1475.', requiredLayer: 'ledger-success', family: 'price' },
  { id: '20', profile: 0, route: 'no-buyer', title: 'No buyer for GA', expected: 'Client refuses before signing or submission; issued state is unchanged.', requiredLayer: 'client-stop', family: 'eligibility' },
  { id: '21', profile: 3, route: 'resale-disabled', title: 'Resale disabled by issuer policy', expected: 'Client and simulation refuse; no pass or funds move.', requiredLayer: 'simulated-rejection', family: 'eligibility' },
  { id: '22', profile: 4, route: 'outside-window', title: 'Premature admission window', expected: 'Client and simulation refuse even if the registry status is Valid.', requiredLayer: 'simulated-rejection', family: 'eligibility' },
  { id: '23', profile: 0, route: 'missing-seller', title: 'Missing seller approval', expected: 'Host refuses and enforcement simulation fails; no submission; U still owns GA.', requiredLayer: 'simulated-rejection', family: 'approval' },
  { id: '24', profile: 0, route: 'late-failed', title: 'Late shortfall after enforcement', expected: 'Unchanged linked envelope is included and FAILED; no sale funds or tickets move relative to the perturbed state.', requiredLayer: 'ledger-failed', family: 'failure' },
  { id: '25', profile: 0, route: 'reciprocal-swap', title: 'Reciprocal downgrade preference', expected: 'Direct swap succeeds; a simpler alternative wins this different job.', requiredLayer: 'ledger-success', family: 'counterexample' },
  { id: '26', profile: 0, route: 'admit-once', title: 'Admission follows the new holder once', expected: 'Old holder refused; new holder admitted once; repeat refused; sacrificial case only.', requiredLayer: 'ledger-success', family: 'admission' },
  { id: '27', profile: 0, route: 'expired-refresh', title: 'Expired approval and refreshed offer', expected: 'Expired envelope refused; new authorization for the same unconsumed edition settles once.', requiredLayer: 'ledger-success', family: 'expiry' },
];

export const MATRIX: readonly MatrixCell[] = Object.freeze(cells);

export function assertMatrix(cellsToCheck: readonly MatrixCell[] = MATRIX): void {
  if (cellsToCheck.length !== 27) throw new Error(`Expected 27 cells, found ${cellsToCheck.length}.`);
  cellsToCheck.forEach((cell, index) => {
    if (cell.id !== String(index + 1).padStart(2, '0')) throw new Error(`Cell order mismatch at ${cell.id}.`);
  });
}

export function matrixPlan(): Array<Pick<MatrixCell, 'id' | 'profile' | 'route' | 'title' | 'requiredLayer' | 'family'>> {
  assertMatrix();
  return MATRIX.map(({ id, profile, route, title, requiredLayer, family }) => ({ id, profile, route, title, requiredLayer, family }));
}

export function cellsByFamily(): Record<string, number> {
  assertMatrix();
  return MATRIX.reduce<Record<string, number>>((out, cell) => {
    out[cell.family] = (out[cell.family] ?? 0) + 1;
    return out;
  }, {});
}
