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
