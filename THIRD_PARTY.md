# Third-party software and assets

Pass Relay's original source is MIT licensed (see `LICENSE`). The following components remain under their own licenses and are included with attribution:

| Component | Version / pin | Use in Pass Relay | License / source |
|---|---|---|---|
| Tickie Soroban Ticket Registry | Release `v0.1.0_contracts_ticket_registry_ticket-registry_cli27.0.0`, commit `b3b70e9232c389edae47fe9b4f2abc15086f1f2b`; binary SHA-256 `85e001a34f3f0acc8f93007a2e8945b26bedb5f19d0b3662b782ed9cb350acac` | Unmodified fictional ticket registry binary on Testnet; no Tickie deployment, key or endorsement is used | MIT, Copyright (c) 2026 Tickie SAS. Source and license retained under `vendor/tickie/` |
| `@stellar/stellar-sdk` | 17.4.0 | Browser and Node contract encoding, simulation, signing helpers and RPC client | Apache-2.0, Stellar Development Foundation; https://github.com/stellar/js-stellar-sdk |
| Soroban SDK | 30.0.0 | Rust contracts and tests | Apache-2.0, Stellar Development Foundation; https://github.com/stellar/rs-soroban-sdk |
| React / React DOM | 19.3.1 | Static user interface | MIT, Meta Platforms, Inc.; https://github.com/facebook/react |
| Barlow Condensed | 6.0.1 | Display typography | SIL Open Font License 1.1, Jeremy Tribby / Fontsource; bundled locally |
| Public Sans Variable | 6.0.1 | Reading typography | SIL Open Font License 1.1, USWDS / Fontsource; bundled locally |
| IBM Plex Mono | 6.0.1 | Evidence and amount typography | SIL Open Font License 1.1, IBM / Fontsource; bundled locally |
| Vite, TypeScript, Vitest, Playwright, tsx | pinned in `package.json` / `pnpm-lock.yaml` | Build, typecheck and test tooling only | MIT / Apache-2.0 / BSD-3-Clause as declared by each package |

No venue artwork, Ticketmaster or other ticketing-provider assets, stock photos, or copied UI are included. The Quarry Weekender name, pass illustration, logo mark and interface are original fictional material. Stellar Testnet XLM has no real-money value. This repository is not affiliated with or endorsed by Tickie, Stellar Development Foundation, any festival or any ticketing provider.
