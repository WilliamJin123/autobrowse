---
type: object
cluster: runs
universe: live
status: verified
verified: 2026-12-21 @ HEAD
entity: src/workflows/registry.ts
---

# Flow registry

The private repo `WilliamJin123/autobrowse-flows`: compiled flows one install can copy into another. Written by hand now; the shared-library path that fed it from Wren was cut on 2026-12-21.

## Shape

- Install: `addFlow` — `src/workflows/registry.ts:51`, `autobrowse workflows add <name>`; reads through the GitHub contents API with the GitHub CLI's sign-in, writes `.registry` in the flow's folder.
- Weekly: `reproofPlanned` — `src/workflows/registry.ts:99`, run by the [[probe]]; every flow with a `.plan.json` re-proves; a broken registry flow opens one registry issue.

## Connected to

- **joins:** [[workflow]] (compiled flows, proof), [[probe]]

## If you change this

- **Hits:** the registry repo layout (`index.json`, `flows/<name>/`), `src/app/cli-workflows.ts` (`workflows add`), `src/app/services-state.ts` (`probeUpkeep`).
