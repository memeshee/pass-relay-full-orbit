# Pass Relay

**Sell my general admission pass only if I get the VIP pass in the same exchange.**

A fictional sold-out festival counter for Stellar Testnet: a fan can use the sale of their current GA pass to pay for a VIP upgrade, and if the upgrade falls through they keep their GA pass.

[Live app](https://pass-relay-full-orbit.vercel.app) · [See the saved comparison](https://pass-relay-full-orbit.vercel.app/#compare) · [Public evidence](https://pass-relay-full-orbit.vercel.app/evidence/wave1/index.json)

## Result and limits

**Observed on Stellar Testnet, 2026-12-28 UTC:** all 27 planned comparison cases were recorded and independently checked (`pnpm verify:proof wave1` passed live and offline). In the default case, a waiting buyer paid 40 test XLM, the upgrader added 60, and the VIP seller received 100; both original passes moved in one transaction. A linked exchange after seller withdrawal or a late shortfall was included and failed without moving sale assets relative to the relevant before-state. A 5% royalty profile refused a 60 cap and settled at 62 (seller 95, organizer 7). An independent 500/1475 price profile settled with the upgrader adding exactly 975.

**Gate 2.5 hardening:** ledger-confirmed outcomes stay confirmed when a later issuer read fails; fresh results open a live `#case/<event>` proof instead of an unresolvable saved-proof link; eligibility comes from the issuer for the current holder; invalid or unavailable inputs disable setup; and the three-browser host must explicitly approve the exact upgrader terms before signing. The 27-case release recheck is recorded under [`public/evidence/release`](public/evidence/release/index.json).

**Demo video:** [watch the 1:52 narrated walkthrough](https://pass-relay-full-orbit.vercel.app/demo/pass-relay-demo.mp4) (subtitles included; the product runs on the live app, with a saved release proof and the comparison).

**Primary limitation:** this is a fictional issuer, fictional passes and free Testnet XLM. There is no venue organizer integration, real admission, human first-use study or operator cohort data. A central operator that already guarantees both legs at the same cost may not need this product. The saved evidence is dated Testnet history; it is not a production audit.

## Try it in 60 seconds

No login, wallet extension or secret is required.

1. Open [the live counter](https://pass-relay-full-orbit.vercel.app). It opens on the priced example: VIP 100 − GA sale 40 = **you add 60**.
2. Select **Change the offers**, choose **5% seller royalty**, and set **Maximum I’ll add** to `60`. The quote refuses and explains that the fees leave 38 from GA, so 62 is needed. The test budget stays 62; the cap is never raised automatically.
3. Set the cap to `62` and see the fee split (seller 95, organizer 7). The **Set up this exchange** button creates fresh fictional Testnet accounts and two original passes; this takes roughly 40–60 seconds and needs working Testnet RPC/Friendbot. Each participant approves separately in one-tab mode, or use [three-browser mode](https://pass-relay-full-orbit.vercel.app/#host).
4. Inspect [the saved comparison](https://pass-relay-full-orbit.vercel.app/#compare) or a [saved linked proof](https://pass-relay-full-orbit.vercel.app/#proof/a5c2af6740ca604b7e5bfd771a88b9d2044f73fa523ba14e515ac11eeb6d1682) without spending anything. A fresh settled result also opens a live `#case/<event>` proof read from the current issuer and Relay contracts. The comparison includes a reciprocal-swap counterexample and the hold's temporary-custody trade-off.

Testnet RPC and Friendbot occasionally return transient `Failed to fetch` errors. The app stops with a plain refusal, keeps any public transaction hash, and offers read-only **Check status** rather than sending a second transaction.

## Who it is for and why

**Initial user:** a GA holder at a sold-out independent weekend festival whose friends are in VIP, who can only afford the difference, and who has a buyer for their GA. **Initial customer:** the ticketing operator that controls issuance, transfer rules and a GA waitlist.

Existing paths ask the fan to front another purchase before refunding the old ticket, find a reciprocal downgrade partner, or sell first and risk becoming stranded. A successful ordinary GA sale can leave the fan with no admission before a VIP sale completes. Pass Relay makes one closed exchange conditional on all three authorized outcomes: the buyer receives the existing GA, the upgrader receives the existing VIP, and the cash-only seller receives the agreed net. A simple reciprocal trade, spare inventory or an equivalent operator reservation can be better; the saved comparison includes those controls. Network fees are paid separately by the temporary host fee account, not deducted from a participant's consented sale amount.

**Why now:** an open MIT ticket registry binary and Soroban contract authorization/payments make it possible to test linked ownership and settlement on the same Testnet. This is a new combination, not an invention of atomicity or ticket resale.

## How it works

- **Office** is the fictional issuer/check-in authority for Quarry Weekender. It mints exactly two original rights per fresh edition and cannot reassign them. It can close the VIP offer on the seller's authorization.
- **Relay** has no admin, no mint and no per-leg entry point. `settle(deal)` requires the buyer, upgrader and seller to authorize the complete deal, validates the issuer/registry/policy/fees, routes payments, transfers the two existing rights and stores one durable receipt. Any failed leg reverts the whole invocation.
- **Desk** is comparison-only. It offers independent sales, a bounded exclusive VIP hold that returns VIP only to the original seller after expiry, and a reciprocal swap. Relay never calls Desk.
- **Browsers** generate temporary Testnet keys in memory. One-tab mode exposes the three roles on one screen; three-browser mode hands unsigned requests and signed approvals as JSON files over a private channel chosen by the participants. No private key or signed approval goes to a server.

### Flow diagram

![Who gives up what, and when the GA can leave](docs/exchange.svg)

**Text equivalent:** The waiting buyer pays 40 test XLM; the upgrader adds 60 test XLM and authorizes only that extra; the VIP seller transfers VIP-01 and receives 100 net. Relay checks both existing rights and the issuer policy, then routes the four possible payment legs and transfers GA-01 and VIP-01 in one invocation. Before the commit the upgrader keeps GA-01. In the 5% royalty profile the observed split is buyer 40 + upgrader 62 = seller 95 + organizer 7. If the VIP seller withdraws first (case 07) or any leg fails, the linked transaction fails and nothing moves; a confirmed withdrawal before a prepared linked envelope still leaves both passes and sale balances unchanged. The hard hold control temporarily moves VIP-01 to Desk and blocks withdrawal, but gives the upgrader no admission pass during the hold.

## Innovation and Stellar integration

The matching/consent rules, fee-aware accounting, failure handling and independent evidence oracle are original to this project. Stellar provides the shared execution boundary: separate holder authorizations over the same invocation, native test-asset transfers and writes to the existing ticket registry succeed or fail together. There is no real-money token, no new tradable asset and no external partner award.

- **No partner prizes applied for.** Full Orbit has one ranked pool: Working product 30 (tie-breaker), Innovation 25, Market fit 25, Code quality 20.
- **Office:** `CAIJI6PKML2BYUXNV66CH43WP5QBXK3H4NUCUDDZWKBYXEJQSBKRD7FH`
- **Registry (unmodified Tickie release):** `CCVKFN5YUBOZR72OEYHXAEKU56HNIQCX74N2K3IHVUUNDOPO5LOPI6TF`
- **Relay:** `CDQ7GT74S5H6TKNALSYRI4FGIA7EK7W6DGNGE3RZJMMASXV274EDSVZ4`
- **Comparison Desk:** `CDGG5L4U2DJBBIVN6CMK3MUZDJ2YM6LBN7HIZYJQ4YDAQ3AUYLWHFOPG`
- **Native Testnet SAC:** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

The exact deployment, hashes and steps are in [`public/network.json`](public/network.json). Representative transactions: [linked settlement](https://stellar.expert/explorer/testnet/tx/a5c2af6740ca604b7e5bfd771a88b9d2044f73fa523ba14e515ac11eeb6d1682), [seller withdrawal](https://stellar.expert/explorer/testnet/tx/8ab71d4a52fab5eee22fdbe2f2599f25c8cd0bbd18300d43bfcc35dde578418a), [included failed late-shortfall transaction](https://stellar.expert/explorer/testnet/tx/0a15d85e12a2c6f5ec2c08d7959bebe4ed1bb098abac34f755d55b4dbb8186b7). All 27 cases and their before/after public state are under [`public/evidence/wave1`](public/evidence/wave1/index.json).

## Running locally

Prerequisites: Node 22.12+ (pinned `.node-version` is 24.24.0), pnpm 11.29.1. Rust stable, `wasm32v1-none` and Stellar CLI 30.0.1 are only needed to rebuild contracts, not to run the demo.

```bash
pnpm install --frozen-lockfile
pnpm demo          # builds and serves http://127.0.0.1:4173
```

No `.env` values or credentials are needed for the app. `.env.example` documents optional `CHROMIUM_PATH` and `CI` for tests only.

Other commands:

```bash
pnpm typecheck
pnpm test          # unit/invariant tests
pnpm build         # typecheck + production bundle + revision record
pnpm candidate     # pinned WASM parity, unit tests, guarded staging, local browser checks
pnpm guard         # repository/evidence credential and forbidden-file boundary
pnpm verify:proof release            # live re-read of the 27-case release evidence
pnpm verify:proof release --offline  # archived digest + independent accounting oracle
pnpm verify:proof wave1              # original Wave 1 evidence, preserved
```

Deployment and proof scripts (only if you intend to use Testnet): `pnpm deploy:testnet --full`, `pnpm spike`, `pnpm cases release`, `pnpm ship`. They require a clean tracked working tree for deployment/publishing and never store deployment keys. `pnpm stage --dry` is invoked as `pnpm run stage --dry` because pnpm has a built-in `stage` command.

## Architecture

| Layer | What it does |
|---|---|
| `contracts/shared` | Pinned Tickie registry import, public case/deal/receipt/hold types and pure policy helpers |
| `contracts/office` | Fictional issuer, bound registry admin, two-right issuance, terminal withdrawal and fictional admission |
| `contracts/relay` | Three-party linked settlement, exact fee-aware routing, durable receipt |
| `contracts/desk` | Comparison-only independent sales, bounded VIP hold and reciprocal swap |
| `src/domain` | Strict amount parsing, fee-inclusive quote, closed-set matcher and session reducer |
| `src/stellar` | Testnet transport, authorization-tree validation, signing helpers, readback and guest file handoff |
| `src/run` | Shared session, live backend, comparison controls and matrix definitions |
| `src/evidence` | Evidence schema, independent accounting oracle, saved catalog and live case lookup |
| `src/ui` | Original static React counter, three-browser host/guest pages, saved proof and comparison |
| `scripts` | Deploy, spike, cases, verify, stage/ship, candidate, guard and browser runners |

No application backend is required: the browser signs temporary Testnet keys in memory and talks only to pinned Stellar Testnet origins. Evidence is static JSON; no analytics, cookies or user database exist. See [`docs/safety.md`](docs/safety.md) for authority and trust boundaries and [`docs/comparison.md`](docs/comparison.md) for the research method.

## Verification and evidence

- [`docs/comparison.md`](docs/comparison.md) records the frozen method, observed outcomes, failures and trade-offs.
- [`public/evidence/release/index.json`](public/evidence/release/index.json) lists the 27-case post-review release recheck with SHA-256 digests; [`public/evidence/wave1/index.json`](public/evidence/wave1/index.json) preserves the original run. Each case JSON contains raw before/after public ownership, balances and transaction steps. The independent oracle recomputes holder/balance outcomes without importing the app's quote code.
- [`public/evidence/wave1/ui.json`](public/evidence/wave1/ui.json) and `public/evidence/release/ui.json` record the hosted browser runs, including transient setup misses.
- [`docs/validation.md`](docs/validation.md) states what is verified and what is unverified (zero human participants, zero operator data).
- [`docs/safety.md`](docs/safety.md) describes authority, privacy, invariants and residual risks.
- [`THIRD_PARTY.md`](THIRD_PARTY.md) lists reused software, licenses and attribution.

**What is real:** contracts, pinned registry binary, Testnet transactions, browser signatures, evidence files. **What is simulated/fictional:** event, passes, issuer and all offers. **What is not done:** real payments, real venue admission, organizer integration, production custody, real-user validation or a security audit.

## Provenance and licenses

Original application and contract code was built during this hackathon period by the `memeshee` project with an AI coding agent (OpenCode) under founder direction and gate approvals. The Tickie Soroban Ticket Registry is reused byte-for-byte as an unmodified MIT release binary (`vendor/tickie/`); its copyright and license remain with Tickie SAS. Other libraries and fonts are listed in [`THIRD_PARTY.md`](THIRD_PARTY.md). No venue artwork, stock photos, third-party deployment keys or external ticket data are included.

## Limitations and roadmap

- **First:** validate real sold-out demand with one authorized operator's de-identified cohort and compare any existing reservation policy at equal cost. Zero overlap or an equivalent guarantee reopens the direction.
- **Second:** production work would need legal review of resale, fee disclosure, consumer rights, refunds, settlement and local event rules, plus an independent security audit and operator support model.
- **Technical:** Ticket TTL/rent and RPC retention are real Testnet constraints; proof operations use a 50 test-XLM fee cap and saved runs are dated history. Guest keys are in-memory only; closing a guest tab requires a fresh fictional edition.
- **Non-goals:** open marketplace, ranking, real-money trading, fiat rails, external wallet integrations, venue imports, cancellation refunds after settlement, new token, AI features or production custody.

MIT licensed. Stellar Testnet only; not affiliated with or endorsed by Tickie, Stellar Development Foundation, any festival or ticketing provider.
