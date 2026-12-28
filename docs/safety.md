# Safety and trust boundaries

**Scope.** This is a fictional Testnet demonstration, not a production ticket marketplace or a security audit. The system uses only Stellar Testnet XLM, fictional passes and temporary keys. It does not process real payments, real admission, personal data, or third-party tickets.

## Authority

- **Office** is the only issuer/admin for Quarry Weekender editions. Its constructor stores a temporary root; `bind` consumes that root once after verifying the pinned registry hash and admin, and removes it. `issue` requires the host's authorization, creates exactly two original rights and stores an immutable case. `withdraw` requires the seller's authorization and closes both quote paths without moving the VIP. `admit` requires the holder's authorization and the bound issuer's admin check-in; it is used only on a sacrificial verification edition.
- **Relay** has no admin, no minting method and no public per-leg entry point. `settle` requires the buyer, upgrader and seller to authorize the complete `Deal`; it validates issuer, ownership, validity, policy and fees, then routes token transfers and the two existing registry rights in one transaction. Any failed leg reverts the whole invocation. A durable per-event receipt prevents a second settlement even with fresh signatures.
- **Desk** is comparison-only. It is never called by Relay. It offers independent sales, a bounded exclusive VIP hold, expiry return only to the original seller, and a reciprocal swap for profile 0. Holding VIP temporarily gives the Desk custody of a fictional pass, never user funds.
- **Guest keys** are generated in browser memory with `Keypair.random()` and never sent to a server, stored in a URL, logged, or exported as private keys. A guest approval file is a signed capability for one exact deal until its ledger deadline or earlier on-chain closure. Buyers cannot recall an issued approval; sellers can submit a separate on-chain withdrawal from their tab, which races settlement fairly. The host cannot sign for guest roles. Temporary test expense accounts pay network fees and are distinct from participant accounts.
- **Static hosting** serves only the built app, pinned contract interfaces, public manifest and public evidence. There is no backend, no analytics, no cookies and no user database. The Testnet deployment account was generated in memory by the deploy script and not retained; no deployment secret exists in this repository.

## Invariants checked in owned fixtures

1. Linked settlement moves exactly the original GA/VIP ids, never mints, and conserves sale value: buyer debit + upgrader extra = seller net + organizer royalties.
2. A linked failure (withdrawal or late shortfall) changes neither ticket ownership nor sale balances relative to its before-state; the late 0.01 test-XLM perturbation is reported separately.
3. Withdrawal after a completed settlement is refused; replaying the identical envelope is at most one settlement; a fresh call on a consumed case is refused.
4. A hard hold blocks seller withdrawal while active, permits GA sale only with enough remaining window, and after expiry returns VIP only to the original seller. It is not an admission pass.
5. Admission follows the current holder and succeeds at most once. It is checked only on a sacrificial edition.
6. Guest handoff parsing rejects oversized, malformed, extra-field, wrong-role, wrong-account, changed-deal and unsigned files; signature helpers validate the complete action tree and expiration.
7. No input can choose an arbitrary RPC host, network, contract address or recipient; network and origin checks are pinned to Stellar Testnet.

## Data and lifecycle

- On-chain records contain public addresses, ticket ids, case terms, receipts and events only. No names, emails, identity documents or private keys are written on-chain or included in evidence.
- Evidence exports contain only already-included public transaction hashes, statuses, fees, ledger numbers, public case state and signer addresses. They contain no signed authorization entries, unsubmitted envelopes, seeds or cookies.
- Testnet can reset periodically and RPC retains a bounded transaction window. Saved runs are dated historical evidence; live proof lookups re-read current state and label outages. A timeout is unknown, never a success or a failure.
- Browser temporary keys vanish on reload; lost guest tabs require a fresh fictional edition. Guests should delete downloaded approval files after use.

## Residual risks and limits

- Stellar Testnet, RPC and Friendbot availability are external dependencies; transient fetch/setup failures were observed during hosted tests and are handled by refusal, retry by the user or read-only status checks.
- The pinned Tickie registry is an MIT third-party binary, not an audited dependency of this project; its `mint_ticket` extends ticket TTL and can make issuance cost more test XLM than a typical 1-XLM guard. Proof operations use a 50 test-XLM cap; real funds are never used.
- A production operator would need legal review of resale, consumer rights, fee disclosure, refunds, settlement, custody and local event rules. No venue organizer or real ticketing integration is claimed.
- A central operator that already guarantees both legs at the same cost may not need this product. That market assumption remains unvalidated by real users.
- The repository is not a substitute for an independent security audit.
