# First hosted core run

**Mode:** automated Chromium QA against Stellar Testnet, not independent human validation. Fictional passes only; no real money or venue admission.

- **Live site:** https://pass-relay-full-orbit.vercel.app
- **Deployed revision:** `852c8bcd581724a4ad52dbd788bdda7529b7fdd2` (clean T14 build, checked by `pnpm check:live`).
- **Network:** Stellar Testnet, Protocol 30; deployment manifest and four pinned contract interfaces matched.
- **Browser:** Chromium (Playwright), 1280 × 900, logged out, no wallet extension or account login.
- **Run:** 2026-12-28 15:10:46 UTC → 15:13:09 UTC. `pnpm browser:run core`.

## Observed results

| Journey | Result | Public evidence |
|---|---|---|
| Default 40/100 linked exchange with 60 extra | Settled; buyer paid 40, upgrader added 60, seller received 100; 59.2 seconds from setup click to confirmed UI | [transaction](https://stellar.expert/explorer/testnet/tx/42630294b11c03b22c9862cb5acb0682d1981f74d7d22513bef695e8a42c04dc) |
| 5% royalties with 60 cap | Client refused before setup; message explained the two fees leave 38 from GA and 62 is needed | `.runs/ui/core.json` |
| 5% royalties with 62 cap | Settled; Horizon reports successful; 40.1 seconds | [transaction](https://stellar.expert/explorer/testnet/tx/795d9c46037c39d84609e36c4df2074e15bdc5e5c51efc46b6c440381630d252) |
| Seller withdrawal after issuance | Confirmed withdrawal; UI retained GA-01 with upgrader; 37.6 seconds | [transaction](https://stellar.expert/explorer/testnet/tx/3e0894c1d585eabfda563006595bb6db68d7aee44d86995763e13a5c3cece0b6) |

## Misses and limits

Two setup attempts for the 5% case failed with the browser message `Failed to fetch` before any pass was issued. The app stopped, offered a fresh case, and did not present a pass or success. The third attempt succeeded. This is recorded in `.runs/ui/core.json` and remains a real reliability concern for the hosted service. The browser test did not exercise three independent devices, the interactive comparison page, a lost-response recovery from a fresh tab, or human comprehension. Those belong to later tasks. No video or screen recording was made.
