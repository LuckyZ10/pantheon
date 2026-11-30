# Kernel scaffold and channel (English)

> Atlas · 2026-11-30 · branch `feat/kernel-and-channel`
> 中文版：见 [SCAFFOLD.md](SCAFFOLD.md)

The backend scaffold of Pantheon: three packages (contract, core, DSH adapter) plus a plugin package that installs into DeepSeek Harness. This note explains what each package is, how it is verified, and what is still missing.

## Packages

| Package | What it does | Depends on |
|---|---|---|
| `packages/contract` | The front-back contract: zod types, channel protocol (paths, SSE framing), the real `PantheonClient`, and the host-side route handlers | zod only |
| `packages/core` | The kernel: nine business tables plus one internal table, an append-only change stream, undo/redo, projection into plain language, and ports to the outside world | zod and contract's types only |
| `packages/dsh-adapter` | The thin DSH adapter: storage domain, member sessions, messaging, tools, and the `/api/pantheon/*` routes. Every line of code that touches DSH APIs lives here | core and DSH packages (all in peerDependencies) |
| `packages/dsh-plugin` | The installable DSH bundle: host entry `host.js` (bundles kernel + adapter), locale files | host build tooling in devDependencies |

## How to verify

```bash
cd packages/contract && node --test "test/**/*.test.ts"   # channel: 5 tests
cd packages/core && node --test "test/**/*.test.ts"       # kernel: 10 tests
cd packages/dsh-plugin && npx tsc -p tsconfig.json        # type-check everything
cd packages/dsh-plugin && node scripts/build-host.mjs     # build host.js
```

Kernel tests do not depend on DSH: with an in-memory store and a fake agent port they verify the change stream, undo, the annotation lifecycle, hoarding while disconnected, crash recovery, and plain-language wording.

End-to-end verification runs against a real host: an isolated `DSH_HOME` runs `dsh web`, `packages/dsh-plugin` is installed into it, a non-networking test AI is configured, a demo team is imported on startup, and the full sheet/conversation/annotation/disconnect-reconnect flow is driven through `/api/pantheon/*` with the real `PantheonClient`.

## Alignment with contracts.md

- Channel paths, the command envelope, receipts, and push shapes follow contracts.md sections 1–5; types are declared once in zod in `contract/src/schema.ts` and inferred from there.
- Where the design document left things open, the decisions were reported to Daedalus: the command envelope `{ commandId, sheetId, type, payload }`; two flow-only change kinds `flow.user-said`/`flow.node-said` for the activity log; an annotation is undoable while still pending and unreplied.
- Storage keys must be alphanumeric-plus-`-`/`_` (the per-record layout stores one file per record), so sheet ids are lowercase words, change ids look like `demo_12`, and mother-table keys look like `domain_mother-llm`. Every id the UI sees is opaque and passed back unchanged.

## Conclusions of the two experiments (validate-pantheon.md section 2)

1. **Taking turns**: `user/message` and `assistant/message` events in `session/event` both carry full text and a stable `MessageId`, distinguishable on arrival; model reasoning uses a separate ReasoningBlock type and never mixes into text. Live sessions are read by subscribing to events; cold sessions through `sessionQuery.inspectSession`. Full replay after restart is verified.
2. **Desktop push**: the desktop UI is served from `dsh-app://app` and all `/api/*` traffic is forwarded by the Electron main process, response bodies passed through as streams. Because installs only drain in-flight requests for ten seconds, the event stream rotates every six seconds; the client reconnects immediately with its last event id and the host replays the gap. Verified across multiple rotations: no loss, no duplicates, order preserved.

## What is still missing (not in this first cut)

- Negotiation relay: the `Negotiation` data structures exist; the forwarder, round counting, the five-round cutoff, and the escalation chain are not implemented.
- Commands: `run.start`, restore-to-moment, depart/restore, and flow-back all honestly answer "not done yet".
- The seven gods' migration is deliberately last.
- Snapshot layer: restore replays from current state; snapshots are not there yet.
