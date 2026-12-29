# Validation record

## What has actually been checked

- **Automated protocol comparison:** all 27 Wave 1 cells ran on Stellar Testnet and passed the independent accounting oracle and live ownership/balance re-read (`public/evidence/wave1/index.json`, `pnpm verify:proof wave1`). This is evidence about the mechanism, not about human demand. A post-review release recheck repeated the same 27 cells at product revision `6af7a51` (`public/evidence/release/index.json`, `pnpm verify:proof release` live and `--offline` passed); actual ledger fees are decoded, duplicate replay steps share one counted transaction, and transport errors cannot satisfy expected contract refusals.
- **Automated hosted browser journey:** a logged-out Chromium run completed a 40/100 linked exchange, a 60-cap refusal, a 62-cap 5%-royalty settlement, and a seller withdrawal (`public/evidence/wave1/ui.json`). Transient setup failures and one unconfirmed settlement required user-visible retry/read-only status checks; those misses are recorded. The release browser run (`public/evidence/release/ui.json`) rechecked the hosted counter after the Gate 2.5 fixes.
- **Automated three-context journey:** three isolated Chromium contexts exchanged files, the host explicitly approved the exact upgrader terms, and the participants completed a separate linked case; a fresh seller context then withdrew a second case (`tests/join.spec.ts`, local production preview).
- **Automated recovery/accessibility:** controlled RPC outage, missing comparison evidence, malformed proof links, keyboard focus, four viewport widths and axe audits (`tests/recovery.spec.ts`, `tests/visual.spec.ts`, `tests/access.spec.ts`).
- **First-use automation:** `tests/first-use.spec.ts` checks the price-first screen, explicit fee refusal at 60, fee split at 62, and safe next-step links without coaching. This is not an observation of a human user.

## What remains unverified

- **Human participants: 0.** No uncoached fan was observed; no comprehension, trust, completion, sharing or repeat-use claim is made.
- **Operator data: none.** No organizer provided a de-identified sold-out cohort or reservation policy. Compatible overlap, real waitlist volume, operator willingness to integrate, fee tolerance and support cost are unknown.
- **Issuer permission and production:** no real issuer or venue endorsed this work. The passes are fictional; Testnet XLM has no real value.
- **Counterexample:** a ticketing operator that already guarantees both legs at the same cost may not need Pass Relay. Accessible public alternatives (EMEC buy-first, 3cket inventory-based upgrades, CashorTrade reciprocal trades, MQTrades resale/upgrades) were reviewed during discovery on 2026-12-28; no equivalent sold-out operator workflow was confirmed, but absence of public evidence is not proof it does not exist.

## Protocol for founder-authorized validation

1. With explicit permission, ask one operator or registry maintainer for an anonymized sold-out edition request window: eligible counts of GA buyers, upgrading GA holders and cash-only VIP holders by time, price cap, consent and existing reservation policy. Record denominator, exclusions, impossible matches and time collisions. Zero overlap or an equivalent hold at equal cost weakens the thesis.
2. With consenting fans, give only the goal “join a friend in VIP with 60 extra”; measure first action, prediction of what remains after refusal, perceived fee, completion and trust without prompting. Record failures and abandonment, not only successes.
3. Ask one Stellar developer or sponsor mentor to inspect a public proof and state what the evidence fails to establish. Preserve dissent.
4. Publish only authorized aggregates and keep raw notes private. No outreach, personal data collection or endorsement claims were made during the build.
