# The comparison, frozen before live runs

**Judgement — method.** Pass Relay is compared with independent single sales in both orders, a real exclusive VIP reservation, and a reciprocal swap where the seller prefers a downgrade. The comparison is run on fresh editions of the same Testnet issuer and the same original two ticket rights. No external account, third-party ticket, real funds, personal data or private organizer system is used.

## What must hold

At every observed commitment, the upgrader either still holds an eligible GA pass or has received the eligible VIP pass, without spending more than the consented extra amount. After a completed linked exchange the buyer holds the original GA, the upgrader holds the original VIP, the seller receives the agreed net and the organizer receives any royalties. On a linked failure no sale asset moves. A right to purchase is not counted as an admission right; custody of VIP during a hard reservation is reported separately.

The comparison is disproved if an equally funded baseline delivers the same guarantee without additional trust or underwriting, a real organizer already offers the equivalent under the same constraints, a required observation is missing, any partial linked transfer occurs, or an operation is unsafe or inconclusive. The run stops for a founder decision rather than swapping in easier inputs.

## Fixed profiles

Amounts are native Testnet XLM at seven decimal places. `40/100` with a 60 extra budget is the default. The 5% profile charges seller-side royalties on both sales. The `500/1475` profile uses only the posted public [Big Ears pass prices](https://bigearsfestival.org/passes/) as arithmetic inputs for fictional passes; it implies no affiliation, currency conversion or organizer access. The 60/62 royalty case and 975 independent-price case are evaluated by exact atomic arithmetic.

## Controls and stimulus

1. Buy VIP first with only 60 extra: the independent VIP sale needs the full 100 and cannot be paid by the 60 budget alone.
2. Sell GA first: the buyer pays 40 to the upgrader and 0/2 royalty; the upgrader then has enough to buy VIP at 100/105 gross (net 100/95 plus 0/5 royalty). The intermediate state has no GA pass for the upgrader.
3. Hard reservation: the VIP seller transfers the original VIP to the comparison Desk under exclusive consent for the fixed deal end ledger. The seller cannot withdraw it during the hold. After a GA sale with at least 12 ledgers left, the upgrader can buy the held VIP; if the hold expires without purchase, anyone may return the VIP only to the original seller.
4. Linked settlement: all three participants authorize one Relay call. The buyer's 40 sale proceeds are routed directly to the VIP seller, the upgrader pays only the fee-inclusive shortfall, and both original ticket IDs transfer in the same invocation.

A hard reservation protects the VIP while it is held; it does not by itself deliver the upgrader an admission pass. This difference is reported, not hidden. No baseline is deliberately broken.

## Interruptions and failure

The interruption point is immediately after the first committed transfer of the user's GA. The linked path is compared with the independent paths at that point. Cell 07 prepares and enforces a linked transaction, confirms a seller withdrawal through a separate fee payer, then sends the already prepared envelope once; the required outcome is an included failed transaction. Cell 24 introduces a real 0.01 test-XLM debit after enforcement so the unchanged envelope is included and fails for a late shortfall. Cell 27 lets the offer window expire naturally and then uses fresh signatures for the same unconsumed edition. Cells 10 and 26 use sacrificial fresh editions for expiry and admission.

The 27 immutable cells are listed in `pnpm cases --plan`. Attempts, expected negative layers, unknown outcomes and exclusions are recorded; a missing cell is never treated as a pass. Results are added only after live execution and independent verification.

## Wave 1 observed results — 2026-12-28

**Mode:** live Stellar Testnet on the full deployment manifest in `public/evidence/wave1/index.json` (27 of 27 required cells recorded and independently verified; `pnpm verify:proof wave1` and `--offline` both passed). These are automated protocol runs, not independent human or venue validation. Some cells were rerun after transient Testnet/faucet failures; only the recorded passing attempt is published for each cell. No case failed its final oracle.

| Cell(s) | Observed outcome |
|---|---|
| 01, 16 | Buying VIP first was refused by simulation with only the 60 / 975 extra budget; no pass or sale funds moved. |
| 02, 14, 17 | Two independent sales completed in order. After `sell_ga`, the upgrader held no GA pass; after `sell_vip`, both passes and net balances matched. |
| 03, 15, 18 | Hard reservation blocked seller withdrawal during the hold, then the GA sale and held VIP purchase completed. |
| 04, 13, 19 | Linked settlement moved both existing passes and settled in one transaction; at 5% the recorded split is buyer 40, upgrader 62, seller 95, organizer 7; at the independent price profile buyer 500, upgrader 975, seller 1475. |
| 05 | Sell GA first then seller withdraw: buyer kept GA, seller kept VIP, upgrader had no pass. |
| 06 | Reserve → sell GA → seller withdrawal refused → held purchase succeeded. |
| 07, 24 | Prepared and enforced linked envelopes were included and `FAILED` after a real seller withdrawal (07) or a separate 0.01 test-XLM debit (24); sale tickets and sale balances did not move relative to the relevant before-state. |
| 08 | Withdrawal after linked settlement was refused. |
| 09 | The identical envelope was sent again as a transport duplicate; one settlement applied and a fresh call on the consumed case was refused. |
| 10 | With the hard hold and a withheld second sale, the upgrader had no admission pass during the hold. After natural expiry the held purchase was refused, VIP returned only to the seller, and the upgrader ended with neither pass. |
| 11 | Submission response was ignored; read-only lookup by the recorded hash recovered exactly one successful settlement. |
| 12 | At 5% royalties, a 60 extra cap was refused by simulation; 62 was required. |
| 20 | No buyer: client refused before signing or submission; issued state unchanged. |
| 21, 22 | Resale-disabled and premature-window profiles were refused by simulation with state unchanged. |
| 23 | Missing seller approval failed enforcement simulation; no submission; U kept GA. |
| 25 | With a reciprocal downgrade preference, direct swap succeeded and was simpler than a three-party cash exchange. |
| 26 | Sacrificial edition: old holder admission refused, new VIP holder admitted once, repeat refused. |
| 27 | Expired prepared envelope was refused; fresh signatures for the same unconsumed edition with unchanged prices settled once. |

**Limits and trade-offs.** A hard reservation protects VIP during its bounded hold but gives the upgrader no admission pass by itself; it also temporarily moves the original VIP to the comparison Desk. The linked path never takes custody of user funds. All cases used fictional issuer passes and test XLM. The hosted browser run (`public/evidence/wave1/ui.json`) separately observed a linked success, 60-cap refusal, 62-cap success and withdrawal; transient setup failures and one unconfirmed settlement required user-visible retry/read-only status checks and are recorded there. No real organizer, waitlist overlap, price discovery, production custody or legal compliance is claimed.

## Release recheck after Gate 2.5 fixes — 2026-12-28

**Mode:** live Stellar Testnet on the same full deployment manifest, product revision `6af7a51` (`public/evidence/release/index.json`; 27 of 27 cells recorded, `pnpm verify:proof release` and `--offline` passed). The original `public/evidence/wave1/` records were preserved unchanged. The same 27-cell matrix was rerun; no test population was changed. Ledger range for this run was `6494914`–`6495107`.

| Cell(s) | Observed outcome |
|---|---|
| 01, 16 | Buying VIP first was refused in simulation by the contract (`Error(Contract, #10)` / `#10` at the independent profile); no pass or sale funds moved. |
| 02, 14, 17 | Two independent sales completed in order; after `sell_ga` the upgrader held no GA pass; final owners and balances matched the oracle. |
| 03, 15, 18 | Hard reservation blocked withdrawal in simulation, then the GA sale and held VIP purchase completed. |
| 04, 13, 19 | Linked settlement moved both existing passes in one transaction. 04 settled at ledger `6494914` (fee 1,361,500 stroops); 13 at `6495011` (fee 1,367,097); 19 at `6495066` (fee 1,365,584). Fees are decoded from the ledger transaction result and paid separately by the temporary host fee account. |
| 05 | Sell GA first then seller withdraw: buyer kept GA, seller kept VIP, upgrader had no pass. |
| 06 | Reserve → sell GA → seller withdrawal refused in simulation → held purchase succeeded. |
| 07, 24 | Prepared linked envelopes were included and `FAILED` after real seller withdrawal (07, ledger `6494942`, fee 30,752) or a separate 0.01 test-XLM debit (24, ledger `6495107`, fee 30,751); sale tickets and balances did not move relative to the relevant before-state. |
| 08 | Withdrawal after linked settlement was refused in simulation. |
| 09 | The identical envelope was sent again; both step rows share one hash at ledger `6494958` (fee 1,361,500, applied once), and a fresh call on the consumed case was refused in simulation. |
| 10 | Hold started at `6494966`; GA sold at `6494967`; withheld purchase after expiry was refused in simulation; VIP returned to seller at `6494987`; upgrader ended with neither pass. |
| 11 | Submission response was ignored; read-only lookup by the recorded hash recovered one successful settlement. |
| 12 | At 5% royalties, a 60 extra cap was refused in simulation; 62 was required. |
| 20 | No buyer: client refused before signing or submission; issued state unchanged. |
| 21, 22 | Resale-disabled and premature-window profiles were refused in simulation with state unchanged. |
| 23 | Missing seller approval failed enforcement simulation (`Error(Auth, InvalidAction)`); no submission; upgrader kept GA. |
| 25 | With a reciprocal downgrade preference, direct swap succeeded and was simpler than a three-party cash exchange. |
| 26 | Sacrificial edition: old holder admission refused, new VIP holder admitted once, repeat refused. |
| 27 | Expired prepared envelope was refused in simulation; fresh signatures for the same unconsumed edition with unchanged prices settled once. |

**Verification tightening in this recheck.** Every recorded simulation rejection must now identify a contract/auth refusal; a transport or unrelated error is rejected by the oracle and cannot satisfy a negative step. Live verification re-reads every archived transaction hash and each final issuer state; offline verification recomputes digests and the independent accounting oracle. The release run repeats the same profile budgets and uses no new external price inputs. Residual limits are unchanged: Testnet RPC history is finite, automated protocol runs do not establish human demand, and the counterexample (a trusted operator already coordinating both legs) remains open.
