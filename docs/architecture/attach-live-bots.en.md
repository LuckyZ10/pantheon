# Attaching the Seven: blueprint teammates connect to the existing Bots themselves

**English** | [简体中文](attach-live-bots.md)

> Status: **design draft (awaiting the Leader's endorsement)**. The only thing the user decided is one sentence: the first blueprint "continues with the current seven" — teammates on the blueprint connect to these seven Bots themselves and their original conversations, not to archive copies opened as new conversations (2026-12-03, chosen on a selection card, relayed by Hermes in the W279 brief). Everything else is labelled by nature.
> **This is a design draft; for what has been decided, and where it disagrees with this document, [ADR-019](adr/ADR-019-接上活着的Bot用编号当身份证.en.md) prevails** (added 2026-12-04; ADR-019 is endorsed by the Leader, awaiting independent verification). The item-by-item reconciliation is in part one of “Reconciliation” in ADR-019; the body has only two changes: a real Bot ID sample is removed, and one mixed-language phrase is reworded.
> Commits cited: Pantheon main `52e9d4e`; host packages `0.2.2-rc.5`; DS Bot `0.4.3`. All line numbers follow these versions.
> One sentence to remember: **the Bot's stable ID is the identity card; the session ID is only which room it is in right now.**

## Plain-language summary

Today every teammate Pantheon creates for itself is a new conversation — there are seven names on the blueprint, but they are not the same people you talk to every day. This design makes a name on the blueprint point to the Bot itself: click Iris on the blueprint and you reach Iris herself with her original memory.

Only one thing changes: Pantheon used to recognise a teammate by its *conversation ID*, but a Bot's conversation changes (each compaction mints a new ID), so recognition failed. Switch to recognising by *Bot ID* — unchanged from the Bot's birth. Once the person is recognised, waking, sending annotations, and reading the conversation all follow that ID to find which conversation it currently lives in.

Three things need care: Pantheon and DS Bot both mount tools on the same agent (two owners); the conversation shown on the blueprint and the one in the DS Bot chat window may not be the same (cross-talk); the "who you are" that Pantheon writes for a teammate duplicates what DS Bot writes for the Bot (an extra prompt). Each has a written defence.

Four steps to land; after step 2 the user can click a teammate on the blueprint and continue talking.

---

## 1. Why it must change (Theseus's investigation, verified line by line)

I **did not obtain** Theseus's original W277 text (not findable in my conversation). The table below is my own verification of each change point listed in Hermes's brief against mainline source; for the item Theseus marked "inference" I read the host source myself. Everything here comes from reading code and was never run — all **inference**.

| # | Theseus said | What I verified (at `52e9d4e`) | Verdict |
|---|---|---|---|
| 1 | The record has no identity field | `TeamSpec`, `TeamMemberSpec` at `core/src/kernel.ts:144–163`; `NodeRecord` at `core/src/model.ts:95–115`; neither has a "which Bot is this" field | Holds |
| 2 | Birth runs on every startup | `dsh-adapter/src/team.ts:19–45` `bootstrapTeam`: no-op if the blueprint exists; captain without `sessionId` → `agents.create`; member without `sessionId` → `startActivation`; `index.ts:128–130` runs it on every plugin start | Holds |
| 3 | Recognition by session ID | `kernel.ts:211` `nodeBySession: Map<session ID, teammate>`; `:409–415` rebuild; `nodeOfSession` (`:1722`), `briefing` (`:1745`) and every teammate tool look up by session ID | Holds |
| 4 | Waking a cold member does not work (inference) | `agents.ts:167–202`: cold member goes through `subagents().prompt`. Host `dsh-subagent/src/manager.ts:586–619` `resolveCreationAncestry`: the child session header must carry `parentSession` and the projection a `subagent` identity, otherwise `:618` throws `agent "…" is not a member of this subagent tree` (`UNAUTHORIZED`). A DS Bot ordinary root session has neither | **Holds** (I read the host source) |
| 5 | Only one session is read | `agents.ts:137–152` `eventsOf` accepts one ID only; `:218` `conversation` accepts only `node.sessionId` | Holds, and worse than stated: a Bot's history spans several segments, each a session (§3.4) |
| 6 | Annotations go through `agents.send` | `kernel.ts:1456–1461` `notifyAnchor`, `:1463–1469` `notifyEnds` | Holds, but **the kernel needs no change**: change the delivery path inside `agents.send` (§5) |

**How DS Bot recognises a Bot (source)**: the stable identity is `bot.id` (shaped `session-<uuid>`); `bot.sessionId` is the current segment; `threads.js:13` `currentSession = bot => bot?.sessionId ?? bot?.id`; `store.js:1042` `chatOf = botId => sessionIdOf(botOf(botId)?.sessionId) ?? botId`. On a segment change the old segment moves into `bot.segments` and the new one is written to `bot.sessionId` (`threads.js:105–118`).

**Measured on state.json (read-only; only key names and IDs inspected, 2026-12-03)**: for each of the eight, `segments[0].sessionId` equals its own `bot.id`, the current `bot.sessionId` never equals `bot.id`, and segment counts range from 3 to 12.

## 2. How identity is carried (question a)

### 2.1 Which field to add

**My proposal**: add one optional field to `TeamMemberSpec`, `botId?: string` — which Bot this teammate connects to. Add the same `botId?: string` to `NodeRecord`.

- Not named `sessionId`: it is not a session ID.
- Optional: unset means today's behaviour (birth into a new conversation). Both kinds of teammate coexist on one blueprint.
- Placed in `TeamMemberSpec` and `NodeRecord`, no new table: the teammate record already is the single home of "who this is" (ADR-003, one home for each fact).
- This **adds a field**, so by `contracts.md:509` it is a minor version; it does not enter the interface contract (the interface need not know Bot IDs), so **no field is added to the contract surface** — only the kernel's persisted record and the adapter change. Whether this counts as a contract change is **for Atlas to confirm** (the contract is his domain).

### 2.2 Where it comes from

Hermes supplied the eight IDs (attached to the W279 brief); each matches state.json. The IDs are not written into this public document — **one home for each fact**: it goes into the mother blueprint's team-spec file, and this document only points there.

### 2.3 How the existing mother blueprint upgrades

**Source**: the existing `team-spec-pantheon.json` is **not** in `TeamSpec` shape. It is a table keyed by Bot name; each entry has only five keys `name / role / color / work_dir / charter` — no `id`, no `duty`, no `bounds`, and no ID of any kind.

So this is not "add one field" but **regenerate the file**. **My proposal**:

1. Read the eight `bot.id` values from state.json, matched by name;
2. `duty` from `role`; `bounds` left empty for now (whether to split "not my concern" lines out of each Bot's charter is for Athena to decide);
3. Captain = Hermes, members = the other seven;
4. Put the generator in one adapter script and rerun it whenever the eight change — **no hand-copied IDs**.

`importTeam` (`kernel.ts:1768–1806`) is a no-op for a blueprint that already exists, so an already-imported mother blueprint will not upgrade itself. **My proposal**: add one clause to `importTeam` — when the blueprint exists, only fill `botId` into teammates whose names match; touch nothing else. This is a one-time migration and goes into the change stream (undoable).

## 3. Recognition: the kernel looks up by Bot ID, not session ID (questions b, c)

### 3.1 Two indexes, one truth

Today one index, `nodeBySession`, serves everything. **My proposal**:

- keep `nodeBySession` — born teammates and `agent/created` tool mounting still recognise by session;
- add `nodeByBot: Map<Bot ID, teammate>` — teammates with a `botId` are recognised by it;
- wrap every `this.nodeBySession.get(sessionId)` call site (15 sites of `this.nodeBySession.get(` in `kernel.ts`, counted at `52e9d4e`) with `nodeOf(sessionId)`: look up the session first; if not found, translate the session ID to a Bot ID and look up again.

The kernel **does not know** the "session ID → Bot ID" step itself. It needs a Port, filled by the adapter.

### 3.2 What the Port looks like

```
/** Filled by the adapter: which Bot owns this session; undefined for none. */
sessionBot?: (sessionId: string) => string | undefined
/** Filled by the adapter: which session this Bot currently lives in; undefined for none. */
botSession?: (botId: string) => string | undefined
```

Placed in `KernelOptions` (`kernel.ts:176–181`) alongside `store` and `agents`. Unset in tests, behaviour is exactly today's.

**Why the kernel must not read DS Bot's state.json directly**: the kernel depends on no interface and no DSH API (settled choice); state.json is DS Bot's private format, and reading it would bind the kernel to it.

### 3.3 How the adapter fills the two Ports

**My proposal**: the adapter asks the host. DS Bot itself already exposes a service with `ctx.provide('dsBotPlugins', …)` (`plugins/index.js:3103`) — follow that pattern. But Theseus says "DS Bot has no ctx.set", and I **did not find** a service DS Bot currently provides for "look up the session by Bot ID".

So two tiers:

- **Proper path** (needs DS Bot's cooperation, **for Hermes to decide whether to request**): DS Bot additionally `ctx.provide('dsBotRoster', { chatOf, selfOf, botOf })` — three functions it already has (`store.js:1042, 1138`; `store.js:1252` attaches them to `rt`). Pantheon reads `ctx.get('dsBotRoster')` optionally and treats absence as none.
- **Fallback** (DS Bot untouched): the adapter reads DS Bot's HTTP endpoint `GET /v1/bots` (`api/routes.js:1074–1134`), which returns each Bot's `id` and `sessionId`. **But I did not find where the token comes from** (`api/auth.js` is not readable), so this path is left open.

**My judgement**: the proper path is cleaner, and DS Bot has already exposed two services this way, so it is not without precedent. But it is a cross-repository request and not mine to decide.

### 3.4 What happens when the session changes

Three kinds of change, three treatments (all **my proposal**):

| Change | What happens on the DS Bot side | What Pantheon must do |
|---|---|---|
| Compaction segment switch (most common) | `bot.sessionId` points to the new segment; the old one moves into `segments` | **Nothing**. `nodeOf(sessionId)` asks afresh every time, so the new session matches as soon as it arrives. `agent/created` fires again with `source:'resume'` or `'compact'` (host `dsh-agent-loop/src/index.ts:638, 826`), `mountMember` recognises it and remounts tools |
| DSH restart | Every agent is cold | Same. The user clicks a teammate, `resolveAgent` wakes it, `agent/created` remounts |
| User "new conversation" in DS Bot | Same as a compaction switch | Same |

The key point: for a teammate with a `botId`, **`node.sessionId` is no longer the truth** — only "where I last saw it living". The truth is `botSession(botId)`. Therefore:

- `node.sessionId` is still written (other code still uses it to decide "born yet?"), but for a teammate with a `botId` it is **looked up afresh before every use**;
- `conversationIdOf` (`kernel.ts:734`) returns `bot:<botId>` for a teammate with a `botId`, not a session ID — so when the interface merges pushes by `conversationId`, before and after a segment switch it is one conversation (`contracts.md:662`).

### 3.5 How the "original conversation" is read

This is the depth of Theseus's item 5. `eventsOf` (`agents.ts:137–152`) reads only the `node.sessionId` segment. A Bot's history is several segments.

**My proposal**: for a teammate with a `botId`, `AgentPort.conversation` reads `segments` backwards — current segment first; if `limit` is not reached, the previous segment; until enough or exhausted. Each segment is read as before.

**Limitation stated honestly**: between segments DS Bot writes a handoff note (`segments[].hasNote`); Pantheon does nothing special, and whatever the session events read back is what is shown. The paging cursor `beforeMessageId` may not be found across segments — if not found, report "cannot page back to there" per today's rule; never skip silently.

## 4. How birth is skipped (question b)

`bootstrapTeam` (`team.ts:19–45`) — **my proposal**:

```
Captain: has botId → do not create; record node.sessionId = botSession(botId) ?? botId; sealCaptain
Member:  has botId → do not startActivation; record node.sessionId = botSession(botId) ?? botId
```

Three details:

1. **When `botSession` returns `undefined`, use `botId` itself**: measured, each `segments[0].sessionId === bot.id` — the first segment is it. This is a fallback, not a dependency.
2. **Do not send the birth message**. Today birth sends the charter to captain and member as a first message (`team.ts:27–31, 35–40`). Connecting to the Bot itself, its charter is already in its conversation; sending it again would nag it.
3. **Close `assembling` immediately**: `sheet.assembling = false`, captain `assembling = false`, exactly what `sealCaptain` does (`kernel.ts:1809–1815`). There is no "assembling" phase.

## 5. How a cold teammate is woken (question d)

### 5.1 Conclusion

**My proposal**: not via HTTP; use the host's existing opening `sessionController.resolveAgent`, then `agent.followup`.

```
Teammate with botId: sessionController.resolveAgent(botSession(botId) ?? botId)
                      → live: returned directly; cold: the host resumes it itself (concurrent calls on one session deduplicated)
                      → agent.followup(createUserMessage({ content, source: { kind: 'user' } }))
Born teammate:       as before via subagents.prompt (they are subagents by nature; this path works)
```

### 5.2 Why this one

- **Host source** (`dsh-api-session-controller/src/agent.ts:151–210`): `resolveAgent` returns a live one directly, resumes a cold one, deduplicates concurrent calls on one session (`:175–179`); a subagent session returns `session/agent-busy`, a held writer returns `session/writer-held`. DS Bot itself uses it (`delivery.js:16–24`; over a hundred `rt.resolveAgent` sites).
- **`agent/created` fires again** (`dsh-agent-loop/src/index.ts:638`, `source:'resume'`), and Pantheon's `mountMember` recognises it and remounts tools.
- **Why not HTTP**: `POST /v1/bots/:id/messages` is for **out-of-process** callers and needs a token; I did not find where the token comes from (`api/auth.js` is not readable). When an in-process path needs no token, going out of process is wrong. **Is there a token-free path** — this is it.

### 5.3 What `agents.send` becomes

The branches at `agents.ts:167–202` go from two to three (**my proposal**):

```
Teammate with botId → the path in §5.1
Captain / live      → as before (followup)
Cold born teammate  → as before (wake the captain first, then subagents.prompt)
```

`notifyAnchor`, `notifyEnds`, `node.talk`, `task.assign` — **not one kernel line changes**. They all call `agents.send`, and `send` recognises a Bot inside and takes the new path. That is the answer to Theseus's item 6: annotations still go through `agents.send`; what changes is inside `send`.

### 5.4 What if it cannot be woken

When `resolveAgent` returns an error (`session/not-found`, `session/writer-held`, `gateway/internal`), translate to the same two sentences as today's cold member: "This teammate cannot be woken right now; the message was not delivered" / "Try again in a moment; if it still fails, tell the captain first". `KernelError('unknown', …)`, same pair as `agents.ts:200`.

## 6. How annotations reach the Bot itself (question e)

The answer is in §5.3: **still `agents.send`**. Two details (**my proposal**):

- The annotation marker format is unchanged (`contracts.md:513–524`): `[批注 #A]`. When the Bot receives it, it already carries Pantheon's teammate tools (mounted by `mountMember`), so `ack_annotation` is pressable.
- **Confirm the mount before sending an annotation**. After `resolveAgent` returns and before `followup`, check `mounts.has(agent.id)`; if not mounted, call `mountMember` once. `agent/created` is awaited serially (host `dsh-agent/src/runtime-types.ts:291`), so in theory it is mounted by the time it returns; this check is insurance against the ledger and the host disagreeing after a plugin reload.

## 7. The three places Theseus did not finish (question f)

I read the source for all three. **All inference, never run**; each ends with what Theseus must actually run.

### 7.1 Two owners (`unloadPantheon`)

**What it is**: Pantheon mounts tools on teammates, recorded in `MemberMounts` (`tools.ts:388–438`) keyed by **session ID**; on unload `disposeAll` (`:427–437`) unmounts one by one. DS Bot also mounts tools and masks on the same session, recorded in its own `scoped` table, also keyed by **session ID** (`tools.js:2266–2280`).

**Where the risks are**:

1. **DS Bot's mask may hide Pantheon's tools**. `maskPluginTools` (`tools.js:2095–2171`) denies tools by prefix / exact name: `prefixes`, `exact` come from `rt.pluginDeniedRules(botId)`. Whether Pantheon's tool names (`hand_over`, `ack_annotation`, `task_assign`…) appear in some Bot's deny list, **I did not check** — that is the user's configuration in the DS Bot plugins page.
2. **The ledger disagrees after a segment switch**. Pantheon's ledger is by session ID. The Bot compacts into a new segment; `agent/created` fires again on the new session, `mountMember` mounts and records — **the old segment's entry remains**, and `disposeAll` will try to unmount tools on an agent that no longer exists. Each failing `dispose()` in `unmount` lets the rest continue (`:415–421`), so nothing hangs, but an error line is logged.
3. **Unload order**. `unloadPantheon` (`tools.ts:453–461`) unmounts tools, closes the kernel, closes the store last — this order is right. DS Bot's tools are not Pantheon's to manage; Pantheon unloading does not affect DS Bot's — two ledgers are two ledgers.

**How to defend** (**my proposal**):

- Risk 1: `mountMember` already verifies "visible counts, registered does not" (`tools.ts:485–492`; non-empty `missing` throws). That already prevents "hidden and nobody knows". **Add one line**: when something is hidden, log which teammate and which tool, not just the count.
- Risk 2: `MemberMounts` also records a `botId` when present; on `agent/disposed` (host `runtime-types.ts:300`) drop that session's entry. After a segment switch the old agent is always disposed, so the ledger stays clean.
- Risk 3: no defence needed; already right.

**For Theseus to actually run**: ① open one Bot and inspect `agent.ctx.tools.definitions(agent)` for Pantheon's tools and whether `restrict` denied any; ② force a segment switch (send enough to trigger compaction), check whether the old segment's `MemberMounts` entry was dropped and whether unloading the plugin logs an error.

### 7.2 Cross-talk (`onAgentMessage`)

**What it is**: `onAgentMessage` (`kernel.ts:1600–1613`) recognises teammates by session ID, records only `by:'node'` replies, triggers `onNegotiationReply`, records `flow.node-said`, pushes the conversation. What the user says is recorded on the command side. `toMessage` (`agents.ts:45–59`) accepts only `user/message` with `source.kind === 'user'` and `assistant/message`.

**First, a correction to my own evidence gathering**: I first thought that what the user types in the DS Bot chat window would be recorded as `flow.node-said`. Having read `:1605` — `by !== 'node'` returns immediately, so it is **not**.

**Where the real risks are**:

1. **Pantheon cannot see a single message DS Bot delivers**. DS Bot's own delivery uses `source.kind = 'bot'` (`constants.js:41` `SOURCE_KIND = 'bot'`). `toMessage` accepts only `'user'`, so the work Hermes assigns to Iris and the report Iris hands back — open Iris's conversation on the blueprint and **none of these are there**. Only Iris's own replies (`assistant/message`) and what the user typed are present. This is not cross-talk but **missing speech**: the user thinks they see her original conversation, but only half is there.
2. **`conversationOf` strips markers from the user's words** (`kernel.ts:751`, `MARKER_LEADING`): if what the user typed in DS Bot happens to begin with `[批注 #` or similar, it is stripped as a Pantheon marker. Low probability, but it exists.
3. **What Pantheon sends lands in the Bot's conversation as `source.kind:'user'`** (§5.1). In the DS Bot chat window it shows as "said by the user" — the user sees in two windows that they "said" something they never said. This is **real cross-talk**, direction Pantheon → DS Bot.

**How to defend** (**my proposal**):

- Risk 1: `toMessage` also accepts `source.kind === 'bot'`, records `by` as a new value `'teammate'` (neither `'user'` nor `'node'`), copies `text` verbatim. `onAgentMessage` does not record `flow.node-said` for `'teammate'`, same as `'user'`. How the interface displays "what someone else said" is Athena's call — **awaiting design confirmation**.
- Risk 2: `MARKER_LEADING` strips only messages Pantheon itself delivered — by carrying a source field only Pantheon recognises when sending, and checking that field when reading, not guessing by regex. **For Atlas to check whether the host's `MessageSource` allows a custom field**; if not, fall back to stripping only for `by:'node'`.
- Risk 3: what Pantheon sends goes through the host's `source: { kind: 'user', rpcId }` via `sessionController.prompt` (`commands.ts:321–387`), the same path DS Bot uses — the DS Bot chat window recognises its own by `rpcId` prefix (`api/runs.js:1908` uses `api:<keyId>:<runId>:v`). Pantheon uses its own prefix so DS Bot can tell this was not its own. **But whether the DS Bot chat window displays it differently, I did not check**.

**For Theseus to actually run**: ① Pantheon sends one sentence to a Bot; see how the DS Bot chat window displays it (user said / something else); ② in DS Bot have Hermes assign Iris a piece of work, then open Iris's conversation on the blueprint and see whether the assignment is there; ③ in DS Bot type a sentence beginning with `[批注 #1]` and see whether the blueprint conversation strips it.

### 7.3 An extra prompt (`briefingText`)

**What it is**: `briefingText` (`tools.ts:289–313`) writes each teammate one system-prompt section "# You are on this team": identity + charter + bounds + requirements + edges + rules + the captain's five powers, order 10200, looked up live by `context.agent?.id` (`:522–534`). Once connected to the Bot itself, this section **stacks on top of** the `bot.instructions` DS Bot gives the Bot.

**Where the risks are**:

1. **Charter duplicated**. `briefingText` line 293 places the whole charter. The Bot's `instructions` already contain the same charter. The same text appears twice in the system prompt.
2. **Two "who you are" in conflict**. Pantheon says "You are 「Iris（前端开发）」.<duty>"; DS Bot says "You are Iris, the rainbow…". Different wording, same position; the model will most likely tolerate it, but the risk is not zero.
3. **The rules paragraph conflicts with DS Bot's tools**. `briefingText:301` says "for things only the user knows, write them into your result and let the captain ask; do not guess"; `:307` says the captain "uses the host's ask_user_question to ask". DS Bot's rule (`tools.js:2292`) is "Bots cannot use ask_user_question. Ask with ask_user in your own chat" — **the two sentences directly contradict**.

**How to defend** (**my proposal**):

- Risks 1, 2: for a teammate with a `botId`, `briefingText` **omits the charter and the identity sentence** — only what follows "You are on this team": requirements, edges, rules, the captain's powers. The charter is written in one place, DS Bot's (one home for each fact).
- Risk 3: change `briefingText:307` to "only for things the user alone knows, use the host's ask_user to ask" — when Pantheon runs inside DS Bot, `ask_user_question` is already blocked by DS Bot. Whether to change this sentence is **for Atlas to confirm** (he wrote the captain's five powers).

**For Theseus to actually run**: after connecting one Bot, print its entire system prompt (the `ctx.systemPrompt` assembly result) and see whether the charter appears twice and what the two "who you are" look like.

## 8. How many steps to land (question g)

**My proposal**, dependencies top to bottom. Who does each step follows Hermes's split: Atlas implements, Iris interface, Theseus verifies.

| Step | What | Who | Depends on | When done, the user can |
|---|---|---|---|---|
| 1 | Add `botId` to `TeamMemberSpec` and `NodeRecord`; add two Ports `sessionBot`, `botSession` to `KernelOptions`; wrap the 15 `nodeBySession.get` sites with `nodeOf(sessionId)`. With the Ports unset, behaviour is exactly today's (all tests green is the bar) | Atlas | none | See no change |
| 2 | Adapter fills the Ports: `ctx.get('dsBotRoster')` read optionally, `undefined` when absent; `bootstrapTeam` skips birth on `botId`; `agents.send` gains the first branch (`resolveAgent` → `followup`); regenerate the mother blueprint team-spec (eight IDs); `importTeam` one-time migration filling `botId` | Atlas | Step 1; **the proper path needs DS Bot to add `ctx.provide('dsBotRoster')`; the fallback does not** | **Click a teammate on the blueprint and continue talking. Annotations arrive.** The conversation shows only the current segment |
| 3 | `conversation` reads across segments; `conversationIdOf` returns `bot:<id>` for Bots; `toMessage` accepts `source.kind:'bot'` as `'teammate'`; `briefingText` omits charter and identity for Bots; `MemberMounts` records `botId`, `agent/disposed` drops the entry | Atlas; displaying "what someone else said" is Iris + Athena | Step 2 | See the complete original conversation; two owners' ledgers clean |
| 4 | Send via `sessionController.prompt` with an `rpcId` prefix; `MARKER_LEADING` strips by field; `briefingText:307` reworded (for Atlas) | Atlas | Step 3; **Theseus must first run §7.2 ①** | In the DS Bot chat window, what Pantheon sends is no longer "said by the user" |

**The premise of step 2** must be settled first: whether DS Bot adds `dsBotRoster`. If not, take the fallback (HTTP `GET /v1/bots`), but where the token comes from is unknown — **Theseus must check this first**, or step 2 cannot start.

## 9. Settled and open

**Decided by the user** (relayed by Hermes; I have not seen the selection card itself):
- The first blueprint continues with the current seven; no archive copies opened as new conversations.

**Endorsed by the Leader** (W279 brief, verbatim):
- "Everything to change is on the Pantheon side; host and DS Bot need no change" — Theseus's conclusion, read by Hermes from the report. **After verification I have one reservation**: the proper path in §3.3 needs DS Bot to add one `ctx.provide`. It also works without (fallback), but the token must be checked first. **For Hermes to decide**.
- "Is the HTTP endpoint the proper path, where does the token come from, is there a token-free path" — §5.2 answers: not the proper path; token not found; the token-free path is `sessionController.resolveAgent`.

**My proposal** (every "my proposal" label in this document):
- the field is named `botId`, placed in `TeamMemberSpec` and `NodeRecord`, optional;
- two indexes, two Ports;
- waking via `resolveAgent`;
- `briefingText` omits the charter for Bots;
- `toMessage` adds `'teammate'`;
- four steps to land.

**Open**:
- whether DS Bot adds `dsBotRoster` — for Hermes;
- whether `botId` counts as a contract change, whether `briefingText:307` is reworded — for Atlas;
- how "what someone else said" displays in the conversation — for Athena (Iris implements);
- where the HTTP token comes from — for Theseus to check (only if Hermes declines the proper path).

## 10. What Theseus must actually run

Everything is inference from reading code; nothing has been run. Ordered by step:

| # | Run what | Proves what | Step |
|---|---|---|---|
| T1 | One Bot cold; Pantheon `resolveAgent(botSession(botId))` then `followup`; see whether the message arrives and `agent/created` fires | the path in §5.1 works | 2 |
| T2 | Send two sentences concurrently to the same Bot; see `resolveAgent` deduplicate without throwing `writer-held` | concurrency-safe | 2 |
| T3 | Force a compaction segment switch, then send one sentence; see whether it still arrives and `mountMember` remounts | §3.4 needs no handling on switch | 2 |
| T4 | Open one Bot's conversation on the blueprint, side by side with the DS Bot chat window; count what is missing | §7.2 risk 1 "missing speech" | 3 |
| T5 | §7.1 ① ② | two owners | 3 |
| T6 | §7.2 ① ② ③ | cross-talk, marker stripping | 3, 4 |
| T7 | §7.3: print the whole system prompt | extra prompt | 3 |
| T8 | After regenerating the mother blueprint team-spec, run `importTeam`; see all eight `botId` filled and nothing else touched | §2.3 migration | 2 |

## Appendix: what this document did not do

- No ADR written. This is a design draft; once Hermes endorses the premise of step 2, write ADR-019 ("Bot ID as identity card") and promote only what is settled into it.
- `contracts.md` not changed. `botId` stays off the contract surface (§2.1); adding `'teammate'` to `ConversationMessage.by` is a contract change (adding a field value = minor version), left for step 3.
- Did not check which tool names DS Bot's `pluginDeniedRules` denies for each of the eight (§7.1 risk 1) — that is the user's configuration, not in source.
- Did not obtain Theseus's original W277 text. The table in §1 is my own point-by-point check against the brief's list; wording may differ from his original.
