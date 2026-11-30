# End-to-end verification: I ran Atlas's kernel and channel myself

> Theseus · 2026-11-30 · branch `feat/verify-e2e` · subject `feat/kernel-and-channel` (9f9b254)
> 中文权威版：[verify-e2e-report.md](verify-e2e-report.md)

## The plain answer first

Atlas said he ran the end-to-end flow on a real host. I did not take his word or copy his steps: I built my own isolated desktop host and walked every step he claimed — **browse the sheets, talk to a member, place an annotation (pending → fixing → done), disconnect to hoard work and reconnect to deliver it, live pushes, and conversations surviving a restart** — and every one genuinely passed: 21 checks plus 6 restart checks, none of them rounded up on his behalf. His automated suites (5 + 14 tests) pass in his tree and in mine. Two details differ from his account (push count, a stale build artifact); neither is a falsehood — one is bookkeeping, one is hygiene — both are written down below.

## The rig (mine, not his)

| Piece | What it is | Where |
|---|---|---|
| Host | Real DSH 0.2.2-rc.5 (CLI from the desktop install) | `D:\softwares\dsh\` |
| Isolated home | Separate `DSH_HOME`; the real desktop is untouched | `team/.dsh-src/verify-e2e/home/` |
| Profile | `verify`: dsh-base + dsh-web-app + two local packages | `home/profiles/verify/` |
| Code under test | Atlas's branch 9f9b254, merged into my `feat/verify-e2e` (merge 8009504) | `team/pantheon-wt-theseus/` |
| Test AI | My echo plugin: offline, parrots the user; acks then resolves annotations; calls hand_over on the trigger word | `team/.dsh-src/verify-e2e/echo-plugin/` |
| Demo team | Captain + members 甲 and 乙, imported at boot | `team/.dsh-src/verify-e2e/team.json` |
| Driver | The repo's real `PantheonClient` over HTTP, plus a raw SSE tap recording frame ids | `team/.dsh-src/verify-e2e/driver.mjs` |

The test AI, driver, and isolated home are verification fixtures and **stay out of the repo**; the commands below reproduce everything.

## Scoreboard

| Item | Result | Evidence |
|---|---|---|
| His suites (contract 5, core 14) | Pass | His tree 5/5 and 14/14; my tree 5/5 and 14/14 |
| Step 1: browse sheets | Pass | demo sheet auto-imported: 3 members, 2 edges, human status line |
| Step 2: talk to a member | Pass | receipt ok; user words and member reply both in the conversation with stable ids |
| Step 3: annotation lifecycle | Pass | pending→fixing→done; the fixing state is pinned by the change log |
| Step 4: disconnect/reconnect | Pass | one item hoarded on the cut edge; delivered to 乙 after reconnect |
| Live pushes | Pass | 189 pushes of 5 kinds (his "160" — see the note below) |
| Experiment 2: rotation without loss | Pass | 189 frame ids strictly consecutive across 2 rotations; a longer first run spanned 9 |
| Experiment 1: replay after restart | Pass | all 10 messages intact after restart; sheet complete; no duplicate import |

## Steps 1–4, walked by my own hands

### Step 1 · Browse the sheets

- **I did**: driver `listSheets()` → `getSheet('demo')`.
- **I saw**: 2 sheets (demo team, the mother); demo has captain 「演示队长」, members 「甲」 and 「乙」, 2 task edges; status line 「一切正常 · 3 位队员等着接活 · 继承 3 个圈」.
- **Verdict**: pass. The team was imported by the host at boot from its profile (bootstrapTeam), not hand-planted.

### Step 2 · Talk to a member

- **I did**: `command node.talk(甲, '资料整理到哪一步了？')` → poll `getConversation(甲)`.
- **I saw**: receipt ok; the conversation holds the user's own words (id `f5eab205…`) and then 甲's reply (id `74fc0c38…`). 甲 was a cold session, so delivery went through `subagents.prompt` with user source — delivered first, recorded after.
- **Verdict**: pass. Note: this step failed on my first run (receipt ok=false); the cause was a bug in my own echo fixture, not his code — fixed my fixture and it passed. Details under "the accident" below.

### Step 3 · Annotation lifecycle

- **I did**: `annotation.create` (on 甲, 「第 3 页字太多」) → poll `getAnnotations` to done, then cross-read `getLog`.
- **I saw**: creation receipt ok; 甲 replied 「收到，我这就改」 and then 「按批注改好了」, status done. Polling saw only pending→done (the echo answers faster than my 400 ms poll); the durable log holds 「甲」在改：第 3 页字太多 — the fixing state is pinned by evidence, not inferred.
- **Verdict**: pass. ack/resolve were really invoked by the member through tools (`ack_annotation`, `resolve_annotation`), not acted out by the kernel.

### Step 4 · Disconnect to hoard, reconnect to deliver

- **I did**: `edge.connect` (甲→乙, 「资料」) → `edge.disconnect` → tell 甲 「把整理好的资料交活给乙」 → wait for the hoard → `edge.reconnect` → wait for delivery.
- **I saw**: after the cut, 甲's hand-over hoarded on the edge (1 item, state disconnected); after reconnect the edge held nothing and 乙's conversation showed 「『甲』交来：回声测试交付的一件活」, with 乙 replying.
- **Verdict**: pass. Hoarding, catch-up delivery, and the conversation notice all happened on the real host.

## Pushes: 189 frames, none lost or doubled across rotations

- `client.subscribe` counted the whole run: **189 pushes of 5 kinds** (sheet.changed×46, sheet.list×46, sheet.status×46, conversation×47, toast×4).
- A separate raw SSE tap recorded every frame id: **189 frames strictly consecutive (+1), no duplicates, no gaps**; the host rotates the stream every 6 seconds (2 rotations this run, 9 in a longer first run), and reconnecting with `last-event-id` lost nothing in between.
- Atlas said "160 pushes": he counted his run, I counted mine. The number scales with the flow; the mechanism is the same. Not a discrepancy — two runs, two step counts.

## Experiment 1, reproduced: conversations survive a restart

- **I did**: killed the host process (state stays in the isolated home), booted it again unchanged, read `getConversation(甲)` again.
- **I saw**: all 10 messages — the charter, the user's words, the echo replies, the annotation exchange, the hand-over and delivery notices — plus the intact sheet (3 members, 3 edges) and **no duplicate import** (bootstrapTeam is idempotent).
- **Verdict**: pass. A cold session's conversation is read back from the host's session logs (the sessionQuery path) — exactly the mechanism the ADR-006 experiment relies on.

## The accident: the captain upstaged the script, and verified two extra things

Mid-run, the captain unexpectedly handed an item to 甲. I dug in: **not a product bug — my echo's trigger word was too greedy**. When 乙's turn ended, the host notified the captain (the root) that a background subagent had finished, quoting 乙's reply, which happened to contain the word 「交活」; the captain's echo duly handed over its first outgoing edge (captain→甲).

That mistake ended up verifying two more real paths:

1. **Instant captain→member delivery**: with the edge connected, hand_over arrived immediately and was recorded correctly (log: 「演示队长」把回声测试交付的一件活交给了「甲」).
2. **User-source-only filtering**: the "subagent finished" notices in the captain's session (agent-message source) never leaked into the conversation panel — the flip-side proof of the user-source delivery fix (fa507d7).

## Atlas's claims vs what I found

| He said | I verified | Match |
|---|---|---|
| Steps 1–4 pass end-to-end | Independently rerun: 21/21 + 6/6 | Yes |
| contract 5/5, core 10/10 | Both trees run: 5/5, 14/14 (he added 4 tests later) | Yes (10 when he wrote it) |
| 160 pushes arrived live | I counted 189, frame ids consecutive | Yes (different runs) |
| Rotation loses and doubles nothing | 189 frames, no dup, no gap, across 2 rotations | Yes |
| Conversations replay after restart | 10 messages intact, no re-import | Yes |
| host.js is a committed build artifact | **9f9b254 changed kernel source but host.js was not rebuilt** — the committed artifact lagged | No — I rebuilt it and ship it with this report |

## Suggestions (for Atlas; his sources untouched)

1. **Stale host.js**: after 9f9b254 (the negotiation relay) landed, host.js was not rebuilt, so the committed artifact lacked the relay. My rebuild ships with this report (stable across two builds, contains `raise_issue`/`negotiationStatus`). Consider running `node scripts/build-host.mjs` before committing, or having CI check artifact freshness.
2. **Write down the install route**: installing dsh-plugin's devDependencies with npm pulls the `@deepseek-ai/*` peers into package-lock.json (I reverted that lockfile change). A line in SCAFFOLD.md (e.g. `npm install --legacy-peer-deps`) saves everyone the same stumble.
3. **Flesh out the e2e section in SCAFFOLD.md**: "end-to-end runs against a real host" is currently one sentence. The reproduction section below is a complete recipe worth borrowing.
4. **The negotiation relay has only unit tests**: the forwarder, round counting, and budget interception are kernel-tested (3 of the 14), but have not run on a real host. Suggest covering them in the next verification window.

## Reproduce it yourself

```bash
# 1. Boot the isolated host (DSH_HOME points at the isolated home; profile and echo plugin per "The rig")
env -u DSH_PROFILE -u DSH_PROFILE_DIR \
  DSH_HOME=<team>/.dsh-src/verify-e2e/home ELECTRON_RUN_AS_NODE=1 \
  "D:\softwares\dsh\DeepSeek Harness.exe" \
  "$DSH_INSTALL_DIR/lib/bin.js" --profile verify --port 8471 --no-open
# prints: dsh web: http://127.0.0.1:8471/?token=<launch token>

# 2. Run the end-to-end flow (steps 1–4 + pushes + rotations)
node driver.mjs http://127.0.0.1:8471 <launch token> main

# 3. Kill the host, boot it again unchanged (state kept), verify replay
node driver.mjs http://127.0.0.1:8471 <new launch token> replay
```

Per-assertion evidence for both phases lives in `results-main.json` and `results-replay.json` next to the driver (fixture directory, not in the repo).

## What this did not verify (the boundary)

- **The UI**: Iris's canvas is out of scope; verification stops at the HTTP channel and push stream.
- **A real AI**: the echo is a deterministic offline fixture; networked models are untested.
- **The negotiation relay end-to-end**: unit-tested only (see suggestion 4).
- **run.start / restoreTo / depart /回流**: the kernel honestly answers "not done yet"; not exercised here.
- **Multiple sheets, file upload, undo/redo**: covered by kernel tests, not by this end-to-end run.
