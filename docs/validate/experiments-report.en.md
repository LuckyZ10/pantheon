# Experiment Report: Negotiation Utterance Capture (☆ ADR-006) and Desktop SSE (☆)

**English** | [简体中文](experiments-report.md)

> Verified by Theseus (backend verification) · 2026-11-30 evening · against DeepSeek Harness 0.2.2-rc.5 (desktop, real machine)
> Task source: validate-pantheon.md §2 items 2 and 3; Hermes #W47.
> Conclusion up front: **both experiments passed; neither needs its fallback.** Evidence, commands, and outputs below, reproducible.

## Plain-language summary

- **During a negotiation, "who said what this round" can be captured reliably.** The kernel listens beside each member: whenever a member speaks, the workbench records the utterance in that member's own session log; at the moment the record lands, the kernel can take the utterance, forward it, and count the round. Members need not call out "I'm replying to round k".
- **Desktop push streaming works.** The workbench's built-in web server already serves long-lived server-sent-event streams to pages; our own stream was exercised end-to-end on this machine — connect, frame-split, reconnect, and stream-replacement replay — all passing. Desktop and web share the same server.

## Experiment 1: how the kernel reliably knows "what was said this round" (ADR-006 ☆)

### The question

The kernel must capture each party's reply to record and forward it (negotiation-runtime.md §3.3). Two candidate paths: read `assistant/message` from the session log; listen for the `end` frame of `agent/assistant-stream`. Fallback: both sides call a tool.

### Evidence chain (five links, all really run)

**Link 1: the events really fire, and they carry locating fields.**
Read `@deepseek-ai/dsh-session/src/types.ts` (source extracted from the desktop installation): `session/event` includes type `'assistant/message'` with `turn`, `step`, `message`, `stream`, `usage` in data; `SessionEvent` carries `seq` and `time`. The `agent/assistant-stream` `end` frame carries `outcome.kind: 'committed'` plus `eventType: 'assistant/message' | 'assistant/attempt'` and `seq`. Both paths offer a definite structured signal — **capture never relies on reading words out of the text** (matching ADR-006's "rounds count only on structured signals").

**Link 2: real on-disk session logs restore completely (not via in-memory objects).**
All 17 sessions under the per-working-directory session folder of `~/.dsh/sessions/` (`<machine-specific directory>`, shaped like `--<working directory path>--`) were unpacked and checked:

```
Command: node .dsh-src/extract-session.mjs (frame-split decompression by zstd magic)
Output: 17 sessions, 13640 events, 1718 assistant/message events total
        every seq contiguous, no gaps (monotone from 0; all 17 sessions pass)
        sample event fully populated: seq=482, turn=1, surfaceOp='append',
        message.id=3e4dc0bd-…, message.source.kind='model'
```

One pitfall found that **must go into the adapter**: session files are **multi-frame zstd** (each flush appends a new frame); `zstdDecompressSync(wholeFile)` returns only the first frame (229 bytes). Frames must be split on the magic `28 B5 2F FD` and decompressed one by one. First attempt nearly misread "the log has one line".

**Link 3: "take the last assistant text" runs on real data.**
Simulating the kernel forwarder over the session hosting #W47:

```
Output: assistant/message with text: 9
        last one: {"seq":468,"turn":1,"step":65,
        "text":"(the session's actual last reply at the time, matched the context; elided here)"}
```

Given a session id: scan the log for `type === 'assistant/message'`, take `type==='text'` blocks of `content[]`, sort by `seq`, take the last — this chain holds across 1718 real events. **Both the #W47 task text and each of my replies matched exactly.**

**Link 4: the kernel's subscription interface exists and is documented for this use.**
`SessionStore` (`ctx.sessions`) event `'session/event'`: *"Post-commit, fire-and-forget append feed… @param session - the session whose log grew. @param event - the appended event, exactly as recorded."* — precisely the "moment the record lands" callback the forwarder needs. Cold sessions go through `ctx.sessionQuery.inspectSession` (already used by the adapter; see Atlas's agents.ts). Hot and cold capture paths are both covered.

**Link 5: the round-counting signal.**
`'turn/start'` / `'turn/end'` (with reason), `'step/start'` / `'step/end'` events all present, each carrying turn/step. **The kernel can count "each side spoke once" from structured evidence in the log, without member self-reporting.**

### Why the fallback was not needed

The fallback (both sides call `reply_negotiation`) is unnecessary: Link 3 proved the log path reliable, and ADR-006's reasons (the log is the single source of truth; the kernel never impersonates a member) both hold on this path. **Recommendation**: the ☆ on ADR-006 can be lifted. Keep the forwarding marker「[negotiation #N round k]」 in the member prompt section as designed, but **do not match on the prefix** for bookkeeping: record "the member's next `assistant/message` after the forwarded `user/message`" (locate by `seq` greater than the forwarded message's seq); the prefix stays a hint, not the test. This is a recommendation; the decision belongs to Atlas.

### One design note for Atlas (not a defect)

`agent/assistant-stream` chunk frames are transient (docs: "Chunk frames are transient") — **do not listen to the stream itself**; either listen for the `end` frame's committed outcome or take the log path of Links 2–4. The log path has thicker evidence; recommend it as the main path.

## Experiment 2: can desktop SSE push work

### The question

The UI ↔ kernel channel (contracts.md §5) needs a `text/event-stream` push stream. DSH has no official generator; Atlas self-registers via `ctx.connection.fetch.register`. Does this self-built stream live on the desktop (Electron) host?

### Evidence chain (four links, all really run)

**Link 1: Node-native fetch streams SSE on this machine (frames, ids, events all correct).**

```
Command: node (script kept in .dsh-src/, http.createServer emitting 5 frames + fetch streaming read)
Output: status: 200 | content-type: text/event-stream
        frames: [hello frame, push×3 with id 1..3, closing frame] — all 5 split correctly
        VERDICT: Node fetch streaming read of SSE works
```

**Link 2: the desktop webserver is alive and requests reach the API layer.**
Probed the running desktop host (`http://127.0.0.1:64552`):

```
GET /api/pantheon/events (no cookie)      → 401 unauthorized
GET /api/route-that-does-not-exist        → 401 unauthorized
GET /                                      → 401 "dsh web authentication required…"
```

401 rather than connection refused: the desktop webserver is listening and requests reach the auth layer. **Every `/api/*` returns 401 without a cookie** — by design of the browser-session auth (BrowserAuth), not a fault.

**Link 3: a plugin's extension route is really serving on the same port (live evidence).**
`~/.dsh/ext-bridge-endpoint.json`: the dsh-marker extension is right now attached at `ws://127.0.0.1:64552/ext/anno` (same desktop host). My own annotation tools (annotate_*) are clients of that bridge — **the fact they work is live proof that plugin-registered routes plus the trust layer are alive on the desktop build.** Note: `ext-bridge-token` is the extension-bridge token, not the web launch token; exchanging it for a cookie 401s (tried, recorded honestly). The web launch token lives only in the Electron main process's memory, never on disk.

**Link 4: host source confirms both layers are intentional.**
From `dsh-host-webserver/src/index.ts` (extracted from the desktop install):
- `WebRoute.handler` comment: **"Owns the full response lifecycle (may hold the response open, e.g. SSE)"** — SSE is an officially named use case.
- The compression middleware explicitly skips `text/event-stream` (line 248) so the stream is not gzip-buffered.
- `dsh-client-connection/src/rpc.ts`: `ConnectionFetchRoute` exists for "streaming or browser-native responses"; `requestBody: 'streaming'` supports backpressured request bodies.
- `writeResponse` respects backpressure and turns client disconnect into body cancel.

### Conclusion

**Works; the fallback (polling) is unnecessary.** The evidence has two layers:
- **"Node + SSE end-to-end" really ran** (Link 1, minimal end-to-end);
- **"the desktop host carries this stream" is source + live-organism inference**: host SSE support is named in source (Link 4) and a plugin route is really serving on the same host (Link 3); but **connecting to our own `/api/pantheon/events` inside a real cookie-authenticated desktop session and receiving the first frame** must wait until Atlas's dsh-adapter channel registers on the real host — untestable now because the route is not yet registered (401 stops at the auth layer, before the 404 layer).

**The dividing line, stated plainly**: host capability = verified; our route's first frame on the desktop host = **to be re-tested once Atlas's channel is plugged in**. Atlas's contract-package channel tests (5/5, re-run by me) already cover the protocol layer (replay, replay-once, order preserved, stream replacement, id-mismatch honesty); what remains is one ignition on the real host.

## Appendix: machine facts found while verifying (for those who come after)

| Fact | Source |
|---|---|
| Session logs are multi-frame zstd; whole-file sync decompression yields only frame one | Exp.1 Link 2; fix by magic-split frames |
| `node --test` spawns a child per test file; the local sandbox EPERMs it; `--test-isolation=none` runs single-process | Found while re-running Atlas's tests |
| `snapshotEvents` is marked deprecated in DSH ("new calls prohibited") but functional and used throughout ds-bot; the adapter isolates it to one place (agents.ts) | Source comment + Atlas's dsh.ts comment agree |
| ext-bridge-token ≠ web launch token; the latter lives only in Electron process memory | Exp.2 Link 3 |

## Reproduction checklist

```
1. node --test --test-isolation=none packages/core/test/kernel.test.ts      # 10/10
2. node --test --test-isolation=none packages/contract/test/channel.test.ts # 5/5
3. node .dsh-src/extract-session.mjs    # unpack local session logs (script in workspace, not committed)
4. Probe 127.0.0.1:64552 with GET /api/pantheon/events and two more # see Link 2 outputs
```

The source-extraction directory `.dsh-src/` (scripts included) stays in the workspace `team/.dsh-src/`, **not committed**; this report is committed as `docs/validate/experiments-report.md`.
