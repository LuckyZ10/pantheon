# W291 conclusion | Step 1 of “attach the seven to the blueprint”, and how to split step 2

[简体中文（权威）](w291-conclusion.md) | **English**

> Status: step 1 **is handed back** (branch `attach-bots-step1`); step 2 is split into pile A and pile B. Pile A is in progress (branch `attach-bots-step2a`): **A1–A3 are done and pushed** (`8c319f1`, `14f1464`, `5c023eb`; what was built and how it was verified is in each commit message); the A3 subsection of section 3 is written as built — the numbers, the reverse results, the limitations and what was not verified are all in it (“B”, as Hermes decided on 12-04); **“an attached teammate whose tools cannot be mounted: speak up but let it through” is done** (a separate commit on the same branch; what was built and how it was verified is in the subsection at the end of section 3 and in that commit's message; the run in the isolated host has not been done yet); A4–A6 are still a plan. Pile B is untouched.
> Versions: Pantheon `701cee3` (the step 1 commit); DS Bot, installed `0.4.3`; DeepSeek Harness `0.2.2-rc.5`. Line numbers follow these versions.
> Every item says where it comes from: **actually run** / **read from code** (not run) / **not done**. Sections 2 to 5 are all read from code, except where marked “Theseus actually ran it”.
> One sentence to remember: **however much of pile A gets built, the user sees no change — the switch that puts a Bot ID onto a blueprint stays in the pile that waits for DS Bot.**

## 1. Step 1, handed back

### What was done

- Branch `attach-bots-step1`, head `701cee3772e0762a1cecf297bab562541df69f57`, cut from `main` at `52748ca`, pushed to the remote; no pull request (checked on GitHub at the time: 0 on this branch). One commit, three files: `packages/core/src/kernel.ts`, `packages/core/src/model.ts`, and the new `packages/core/test/bot-identity.test.ts`.
- `NodeRecord` and `TeamMemberSpec` each gain an optional `botId`; `importTeam` carries it into the captain's and the teammates' records (when unset, the key is absent altogether).
- `KernelOptions` gains two ports: `sessionBot` (session ID → Bot ID) and `botSession` (Bot ID → the session it lives in right now).
- A new index `nodeByBot`; a new `nodeOf(sessionId)`: it looks up by session first; only when that misses does it translate the session ID into a Bot ID and look up again, and the translated result is never stored. All 15 `nodeBySession.get(` call sites now go through it.
- **`botId` is not a UI contract change.** `TeamMemberSpec` and `NodeRecord` are the kernel's persistence types; the contract package `packages/contract/src/schema.ts` does not contain them. `SheetView` and `NodeView` are projected field by field by hand (`projectNode`, `refOf`), so `botId` cannot leak out along them. The rule “adding a field is a minor version” governs the UI contract line — no field was added on that line this time, so `apiVersion` does not move. That a persisted record gained an optional key is left for Daedalus to record in ADR-019.

### Numbers

How they were counted: `npm test` in each package directory, taking the `tests / pass / fail` lines at the tail of the raw log; the typecheck counts `error TS` lines.

| Package | Before (`main` at `52748ca`) | After (`701cee3`, clean tree after the commit) |
|---|---|---|
| core | 73 / 73 / 0 | 78 / 78 / 0 (the 5 extra are the new tests) |
| contract | 8 / 8 / 0 | 8 / 8 / 0 |
| dsh-adapter | 35 / 35 / 0 | 35 / 35 / 0 |
| plugin typecheck | 0 errors | 0 errors |
| repo check (`check-repo`) | not recorded | exit 0 (4 warnings, all inherited from `main`) |

Not one existing test was changed.

### New tests (5)

1. A teammate with `botId`, asked about a new session that is not on its record: `nodeOfSession` and `briefing` recognise it through `sessionBot`, and it is the same teammate as the old session.
2. After a session switch it is still recognised, and it is asked every time: two lookups means two questions; after a third switch it is still found; the previous session is no longer recognised.
3. Without the ports it is exactly the old behaviour: the new session is not recognised, the old one still is, and born teammates are still recognised by session.
4. Two indexes, one truth: by session and via the Bot ID both reach the same teammate; after reopening the kernel both are still there.
5. An imported profile that carries `botId`: the captain and one teammate have it, the other teammate has no such key at all; with `botId` removed, no extra key appears on any record.

### Reverse check

A script temporarily removed the four lines in `nodeOf` that ask the adapter, ran the tests, and restored the file (byte-identical to before). Of the 5 new tests, 3 fail (1, 2 and 4); 3 and 5 do not. The full core run — 78 tests — fails exactly those 3: **none of the existing 73 fails.** All three fail on their own first assertion, “the new session should be recognised”.

### Not done

Left for step 2 by the assignment's scope: the adapter, `bootstrapTeam`, `agents.send`, regenerating the Mother blueprint's spec, the migration that fills `botId` into an existing blueprint, and `conversationIdOf`. The user sees no change.

Three more things, said plainly:

- **In step 1 the `botSession` port exists only in the type; the kernel does not store it as a field.** The step 1 kernel has nowhere to read it (where to deliver is step 2); storing it would be dead code, and the type checker reports “declared but never read”. I did not paper over it with an empty statement.
- **The step 1 commit did not include a rebuilt `host.js`, nor a changelog entry.** Checked: the branch's `packages/dsh-plugin/host.js` contains neither `nodeByBot` nor `sessionBot` — it is still the artifact from before step 1. The assignment said not to open a pull request at that step, so I meant to add it when the two steps were combined into one pull request. But the branch is already on the remote: anyone who uses it to set up a host installs a build without step 1. It must be added together with step 2 before the pull request is opened. The lesson I wrote down for myself was “include it before the first push”; this time I did not follow it.
- **The path from the config file does not pass `botId` yet.** Step 1's test 5 was exercised by calling the kernel's `importTeam` directly. The plugin's `readTeamSpec` (`packages/dsh-adapter/src/index.ts:54–69`), which reads the config file, is written out field by field by hand and has no `botId`. Under the assignment's “do not touch the adapter” that is not a step 1 defect — and it has a useful side effect: **today, even if a spec with `botId` is deployed, not one `botId` lands on a blueprint.** The split in section 3 relies on exactly this.

### Things to say plainly

- Three tests were written wrongly along the way (a fixture held an object taken before the action; an iterator was used as an array; one tool test had a fallback branch). Each was caught while running and fixed or cut; none reached the commit.
- The original hand-back said “three places” in the adapter use the session ID on the record directly. It is **four**: `send`, `status`, `inboxSize` and `conversation` (section 2, item 4).

## 2. Facts for step 2

Line numbers follow `701cee3`.

1. **The `rebuildIndexes` conclusion: the index cannot go stale.** `nodeByBot` is filled only inside `rebuildIndexes()` (`kernel.ts:431`), and every path by which the kernel writes the teammate table is followed straight away by a rebuild: `commit` (write at `:894`, rebuild at `:896`), `commitInQueue` (`:1729`, `:1731`), `importTeam` (`:1873`, `:1875`), `recover` (which applies pending changes at startup; `:463`), and the only direct writer of the teammate table, `attachSession` (`:1744`, `:1745`). How counted: searching `kernel.ts` for `rebuildIndexes()` gives 7 call sites — `load` (`:294`), `recover`, `commit`, `commitInQueue`, `attachSession`, `noteBirthRefused` (`:1767`, writes only the blueprint table) and `importTeam`; searching for `store.nodes.put(` gives only that 1 site in `attachSession`, and `update` and `delete` give 0. So as long as the step 2 migration keeps going through the change stream, `nodeByBot` follows; **never** write the teammate table directly outside the change stream.
2. **But it does not guard against duplicates.** `nodeByBot` is “last write wins”, with no error (`:431`). If one Bot ID is written onto two teammates, messages go to the one written later, and nothing says so. Step 1 does not guard this; see A4.
3. **Only a `NodeRef` sits between the kernel and the teammate port.** The kernel calls the teammate port in 27 places (`send` 21, `status` 3, `conversation` 2, `inboxSize` 1; how counted: searching `kernel.ts` for `this.agents.` followed by each of the four names gives 26 lines for the first three, and `inboxSize` is at `:2383`), and every one of them obtains its `NodeRef` through `refOf(node)`. Neither `NodeRef` (`ports.ts:11–19`) nor `refOf` (`project.ts:103–110`) carries `botId` today — for `agents.send` to recognise “this is the attached Bot itself”, it must first be carried out (A2).
4. **All four adapter functions use the session ID on the record directly.** `send` (`agents.ts:232`), `status` (`:269`), `inboxSize` (`:276`) and `conversation` (`:283`); `node.sessionId` appears 10 times (`:236`, `:238`, `:243`, `:249`, `:253`, `:270`, `:271`, `:277`, `:278`, `:284`). For an attached teammate that ID is only “where it was last seen living”. Theseus actually ran it: sending to the old session before a switch raises no error and returns a receipt, yet nothing shows in the chat window.
5. **The tool-mounting side already recognises a new session.** `mountMember` (`tools.ts:467`) goes through `kernel.nodeOfSession`, which since step 1 asks live via `nodeOf` — when the birth event for a new session arrives, tools are mounted again. Theseus did not verify this (W286 had no Pantheon plugin in the isolated host); it is left for pile A's real-host verification.
6. **A failed mount fails the birth.** When mounting fails inside the birth-event listener, the error is logged and rethrown, and that agent's birth fails (`tools.ts:511–520`; the comment says this is deliberate). For an attached Bot that means Pantheon woke the user's Bot and then muted it — see section 5, risk 1. **An attached teammate (with `botId`) is no longer treated this way**: when the mount fails it speaks up but lets it through, see the subsection at the end of section 3; old teams without `botId` are unchanged.
7. **DS Bot's existing functions do not match the text of #3028.** In the installed `0.4.3`, `botOf` returns the Bot's record (`store.js:994`) and `chatOf` returns the current session (`:1042`); and when `chatOf` cannot find the current session it returns the Bot ID itself, not nothing. The text of #3028 says “`botOf(botId)` returns the current session”. When wiring it up, go by behaviour, not by name (B1).
8. **State of #3028 today** ([Fei-Craft/DS-Bot #3028](https://github.com/Fei-Craft/DS-Bot/issues/3028)): open, labelled “Backlog”, 0 comments, no pull request attached.

## 3. Splitting step 2

### How it is split: where the switch is

Of step 2's five pieces, only one moment actually lets the user “click a teammate and talk”: **a teammate's record carries `botId`, and the roster is available.** Everything before that — reading the roster, the delivery branch, skipping the birth, the kernel half of the migration — is inert as long as no teammate carries `botId`.

Hence:

- **Pile A**: all the code and verification before the switch. Every item is verified to the end with a “fake roster”, including a real Bot on the isolated host.
- **Pile B**: the switch itself and what follows — replacing the fake roster with the one DS Bot really provides, then letting `botId` land on blueprints (passed in from the config file, and migrated onto the existing blueprint), and finally the acceptance on the real workbench.

Two gates must precede the switch (A2 and A3): **if the current session cannot be found, refuse — never fall back to the stale session on the record, nor to the Bot ID itself.** Without those two gates, flipping the switch gives the user a receipt saying “delivered” while nothing shows in the chat window.

### Pile A (no need to wait for DS Bot; can be done now; 6 items)

Each item states four things: what to do, which step 1 port it depends on, how to verify, and what the user can see once it is done.

#### A1 The adapter reads the roster and fills `sessionBot`

- What: at the plugin's wiring point (before the kernel is created in `index.ts`, `:102`), optionally read `ctx.get('dsBotRoster')` — **fetched fresh on every use**, never read once at startup and stored; when present, fill `sessionBot`; when absent, return `undefined`. **Do not add it to `inject`** (`:26`): a host without DS Bot would wait forever and the plugin would never start.
- Depends on: step 1's `KernelOptions.sessionBot` (the kernel already stores it and `nodeOf` already reads it).
- How to verify: (1) a test supplies a fake roster and goes through the plugin's `apply()`: a teammate with `botId` is asked about a new session, and `nodeOfSession` recognises it (step 1's test 1 filled the kernel's port directly; this one goes through the adapter instead); (2) with no roster the kernel's port is empty and the existing adapter tests pass unchanged; (3) assert that `inject` does not contain the roster's name; (4) a Bot that is on no blueprint arrives: the tool-mount listener asks the roster once and returns, and its system-prompt section is empty.
- What the user sees: nothing.

#### A2 `NodeRef` carries `botId`; the four functions gain an “attached Bot itself” branch

- What: add optional `botId` to `NodeRef` and carry it out through `refOf` (nothing else in the kernel changes — all 27 call sites go through it); in the adapter's `send`, `status`, `inboxSize` and `conversation`, check `botId` first: if present, ask the roster live “where does it live right now”, and only deliver or read once that is known; **if it cannot be asked, refuse** — the receipt is not a success, the log keeps the real words, and the user gets two plain sentences (wording from Athena). The `send` path: have the host find the Bot by its current session (the host wakes a cold one itself), then hand the message over as something the user said; if it cannot be woken, translate it into today's two sentences for a cold teammate.
- Depends on: step 1's `nodeOf` and `nodeOfSession` (which recognise the birth event of a new session and mount tools).
- How to verify: unit tests use the same harness as `default-model.test.ts`, which creates real agents. (1) The record holds the old session and the roster says the current one is another: the message lands in the current session and the old one has none; (2) the roster returns nothing: `send` refuses, the receipt is not a success, and the test AI is not called once; (3) a cold Bot: woken first, then delivered to; (4) teammates and captains without `botId`: the existing `cold-wake` and `default-model` tests pass unchanged. Reverse: remove the branch and exactly (1), (2) and (3) fail, nothing else. Real host: an isolated host with both Pantheon and DS Bot, the roster supplied by a test plugin that provides a fake one (in W286 Theseus delivered on an isolated host by taking a real Bot's current session directly) — say something to a real Bot, get a reply, wait for it to switch sessions, say something again. **I have never built such a test plugin**; if it cannot be built, the real-host part moves to pile B.
- What the user sees: nothing (no teammate carries `botId`: the config path does not pass it, and nothing triggers the migration yet).

#### A3 `bootstrapTeam`: a teammate with `botId` is not born (done; “B”, as Hermes decided on 12-04)

- What: when the captain or a teammate carries `botId`, do not create a copy and do not send the birth message. When the current session is found, record it onto the record — **only for the old “has it been born” checks, not as the truth** (before every message or conversation read the roster is asked again, see A2). **When it cannot be found: do not give birth, do not fall back to the old session on the record, do not fall back to the Bot ID itself; and do not block anyone else either** — the team still closes, teammates that can be reached keep talking as usual, and the one that cannot be found is drawn as “needs you”. When the roster catches up later, it recovers by itself without a plugin restart (the adapter records the session it found and leaves one log line).
- The kernel only adds a check and does not touch the old gate: before each of the eight “not born yet, wait” refusals (talk, add a teammate, talk in a circle, start, reassign, hand over, raise an issue, assign a task) it asks the port first. When the port says “unreachable”, the port's two sentences are returned (`needs-you`); when the port says nothing, not one word changes. The “try once” button goes dark with it, for the same reason the kernel refuses.
- When the captain cannot be found, the three original sentences — **all of them placeholders when this section was written**: the wording was set by Hermes on 12-04 and written down by Atlas, not finalized by Athena. The blueprint state is “needs you” (需要你); the captain's nameplate carries that “what is wrong now” sentence (the circle name when the captain can be found); the status bar reads “队长找不到，需要你看一眼” (when the captain and other teammates are missing together: “队长和另 N 位队员找不到，需要你看一眼”). The two sentences were finalized later (section H of Athena's document 07) and the final wording is in, see “the two sentences take their final wording” below; on the main line the nameplate is back to the circle name, on this branch it still carries the sentence (it comes in when the branch is merged).
- In a mixed team where the captain cannot be found and a teammate still has to be born by the captain: it is not forced (forcing = the throw goes up and the whole plugin fails to start), and it is not treated as “birth refused” either (= the whole blueprint is stuck and reachable teammates cannot talk either). Its birth is held in the adapter (`heldBirths`); the team still closes; the nameplate reads “还没出生：队长找不到，没人派它出来”, and the status bar counts a separate sentence, “N 位队员还没出生”. **This teammate is only born after the plugin is reloaded once; this commit does not fix that.**
  - “Recovers by itself” and “needs a reload” are two different paths, not one (Hermes asked on 12-04):
    - **The captain or a teammate recovering — automatic, no reload.** Evidence: adapter A3③ (the roster did not know 甲 when the plugin loaded and catches up later: without a restart the record gets the current session, the nameplate and status bar go back to normal, and a message is delivered), A3⑦ (the captain is back, no restart, the message goes to the captain first and is then passed on to 乙 as before), the first half of A3⑥ (the captain is back and the nameplate returns to the circle name without a restart); reverse round 2 turns the record-keeping into a no-op and exactly A3③ and A1① fail. Mechanism: `status`, `send` and waking the captain ask the roster fresh every time; when it answers, the record is updated (`noteLocated`, asynchronously, without holding up this message).
    - **A held birth — a reload is required.** Evidence: adapter A3⑥ (after the captain is back the nameplate changes to “还没出生：要把万神殿关掉再打开” and `subagents.startActivation` has still been called 0 times; only after the plugin is switched off and on again is it 1); reverse round 4 (that throw is not caught → the plugin does not come up) and round 6 (`status` stops reporting `held` → 乙 is drawn as “等着接活”) each fail exactly this one test. Mechanism: a teammate's birth is only attempted in `bootstrapTeam`, which runs once when the plugin starts; nothing listens for “the roster caught up”, so nothing triggers the birth.
    - **There is a manual-reload limitation**, and it lands on one kind of team only: the captain is an attached Bot, the roster did not know it when the plugin loaded, and the team still has a teammate to be born by it (the K2 mixed team).
- Depends on: A1's roster; `attachSession` (which predates step 1).
- How to verify (**actually run**, all in the fake host of the unit tests): kernel `bot-identity.test.ts` ⑧ two halves for each of the eight gates (port says unreachable → the two sentences; port silent → the old words unchanged), ⑨ the captain phase, ⑩ a held birth (two counts in the status bar), ⑪ all 21 kernel sends go through `refOf`; adapter `attach-bots.test.ts` A3①–⑦ take the real birth path (④⑤ is one test).
  - Numbers (how counted: `npm test` in each package directory, taking the `tests / pass / fail` tail of the raw log; the type check counts `error TS` lines; counting `test(` lines per file agrees — `bot-identity.test.ts` 9 → 13 lines, the ⑧ line yields 8 tests from a loop; `attach-bots.test.ts` 13 → 19):

    | Package | Before (after A2, `14f1464`) | Now (A3, `5c023eb`) |
    |---|---|---|
    | core | 82 / 82 / 0 | 93 / 93 / 0 (+11: the eight ⑧ tests, ⑨, ⑩, ⑪) |
    | contract | 8 / 8 / 0 | 8 / 8 / 0 |
    | dsh-adapter | 57 / 57 / 0 | 63 / 63 / 0 (+6: A3①②③④⑤⑥⑦) |
    | plugin type check | 0 errors | 0 errors |
    | check-repo | exit 0 | exit 0 (the 4 reminders are main's own) |

  - About the type check, as it is: the progress note sent before the interruption said “core 91/91, adapter attach-bots 18/18”; the type check had not been run then. This commit's first green run passed all three packages and reported 9 `error TS` (7 in the two test files this commit wrote, 2 for two unused parameters in `project.ts`). The fixes do not change what any assertion means (the fake port's `status` declares its return type, two `run.start` calls get the contract's `id`, an unused variable goes, `[0]!` becomes assert-then-read); the green run and the ten reverse rounds were run again afterwards, and the table holds the rerun numbers.
  - Ten reverse rounds (each breaks exactly one thing, all three packages run, files restored afterwards; the run recorded here is the one on the tree of `5c023eb`). Every “expected” was written into the plan file before the run and not edited afterwards:
    - eight rounds matched — ① the kernel gate stops refusing: core 9, adapter 5; ② record-keeping becomes a no-op: adapter 2 (A1①, A3③); ③ the button ignores the captain: core 1, adapter 2; ④ “captain unreachable” is not caught at a birth: adapter 1 (A3⑥, the plugin does not come up); ⑤ the attached captain is born as before: adapter 3; ⑥ `status` stops reporting `held`: adapter 1; ⑨ the cold-teammate sentence is no longer translated into the captain's two: adapter 1 (A3⑦); ⑩ the status bar folds held into lost: core 1, adapter 1.
    - two rounds did not match — ⑦ (the status bar stops naming the captain, the nameplate goes back to the circle name): expected adapter 3, got 4; the extra one is A3⑦, which did not exist when the expectation was written, and the expectation was not updated; ⑧ (the line “when the port says nothing, do not refuse” is removed): the expectation was qualitative; actual core 32, adapter 14 — all of it is that gate refusing even when the port says nothing, and refusing with a crash (the logs show a `TypeError`, or a receipt turned into “遇到一个问题，它们正在整理”; the other 7 in core are receipts whose `ok` should be true and is false).
    - after every round three things were identical again: the fingerprints of the 40 source and test files of the three packages, the fingerprint of the whole `git diff`, and the `git status` list.
- Not covered (as it is): the notification sent when the captain has no session (`notifyCaptain`), the checks before taking locks (`requireLiveNode`, `tryLocks`), and the send paths that silently skip when there is no session — no check was added there; a teammate that was born and is cold right now keeps the nameplate “等着接活” while its captain cannot be found, and only gets the captain's two sentences at the moment it is addressed; after the roster catches up, the Pantheon tools on that Bot are only mounted again when its session emits a birth event once more.
- Limitations (as they are; none of them is fixed in this commit): in the very instant the roster catches up, a message sent straight away may first get one “还没出生，稍等” back — the record is updated asynchronously and has not been written yet; the two status-bar sentences (“N 位队员找不到，需要你看一眼”, “N 位队员还没出生”) and the nameplate sentences are all placeholders whose wording is Athena's to finalize — this document only reports the counts.
- **Not verified**: the real host (the production workbench) was not verified, and A3 was not run on an isolated host either — the verification is entirely in the fake host of the unit tests: the roster and the session controller are fixtures and no model is called. Whether an error thrown by `sessionBot` would escape from an event callback is unverified (Theseus has not verified it either).
- What the user sees: nothing.

#### A4 `importTeam`: the migration that fills `botId` (kernel half), plus a refusal of duplicate Bot IDs

- What: (1) when the blueprint already exists, `importTeam` only fills `botId` into the teammates whose names match, touches nothing else, and goes through the change stream so it can be undone; (2) if two teammates on one blueprint carry the same `botId`, refuse and record nothing in the ledger (today this raises no error; see section 2, item 2).
- Depends on: step 1's `nodeByBot` and the `importTeam` that already carries `botId`.
- How to verify: (1) re-verify on the kernel by Theseus's T8 standard: after the fill, only the `botId` key is new and everything else is unchanged character for character; import once more and the whole ledger is byte-for-byte unchanged; (2) undo removes only `botId` and touches no other field (the lesson recorded earlier: undo releases only the fields the command itself changed); (3) entries in the spec that match no name on the blueprint: left alone, with one log line; (4) two teammates with the same ID: refused; reverse: remove the refusal and it fails. Which change kind it is recorded as, and whether the version moves, is for Daedalus to settle in ADR-019 (see “Decisions needed” below).
- What the user sees: nothing (the migration only honours a `botId` in the spec, and before B2 nobody brings one).

#### A5 The script that regenerates the Mother blueprint's spec

- What: a script under the adapter that reads DS Bot's `state.json`, matches each Bot **by name**, and produces a file in the `TeamSpec` shape: duties copied from the roles in the old spec, “what it does not handle” left empty for now, the leader as captain and the rest as teammates; IDs are never copied by hand. A name that matches nothing, a duplicate name, or one ID matching two names makes the script exit with an error. **The output never enters the public repository** (it contains every Bot's ID; it is this machine's private configuration).
- Depends on: step 1's `TeamMemberSpec.botId`.
- How to verify: (1) run it against a read-only copy of the real `state.json`: every `botId` is present and they are all different (Theseus's T8 standard; he got the same result in W286 with his own script); (2) pass the output through the kernel's `importTeam`; (3) the script's own unit tests use a fake `state.json`: one missing, one duplicated, one ambiguous name — each exits with an error.
- What the user sees: nothing (the output is only a file; before B2 it makes no difference whether it is placed in the plugin config or not).

#### A6 `briefingText`: an attached captain is not told to use `ask_user_question`

- What and why: see section 4. **This is not among the five step 2 items you listed; whether it joins pile A is yours to decide.**
- Depends on: the `botId` on the record (the kernel's `briefing()` reads it from the record and stores nothing new).
- How to verify: see section 4.
- What the user sees: nothing.

#### Built: an attached teammate whose tools cannot be mounted — speak up but let it through (“Decisions needed”, item 1; decided by Hermes on 12-04)

- What was built: `mountMember` is split into “recognise who it is” and “mount the tools”. For a teammate with `botId` (an attached Bot itself), **whatever goes wrong in the mounting step** is let through: the Bot itself stays alive and keeps talking; old teams without `botId` still throw, and the birth fails. The let-through is widened nowhere else — errors from the recognition steps still propagate; a teammate recognised only through pending (always Pantheon-born) still throws.
- Speaking up takes two routes: ① the process record keeps **one** truthful line — which teammate, which session, the host's own words, the full stack, and the decision “left as it is so the bot stays usable”; ② the blueprint records “needs you”: the nameplate carries that sentence (what is wrong now + what to do), the sheet is “needs you”, the status line counts it in a sentence of its own (not mixed with “cannot be found”, and no “all normal”), and the summary's “needs me” count includes it. When the captain is the one not fully mounted, the status line names the captain (“the captain cannot assign work”), and **the captain's nameplate carries that sentence instead of the circle name** (the same treatment as “captain not found” — the status line only lets you click “the captain”, so the why and the what-to-do must be on the nameplate; **the next commit puts the circle name back**, see the next section). Once the host is fixed and Pantheon is switched off and on again (the reload mounts tools on live agents), the blueprint recovers by itself.
- The failure ledger is keyed by teammate ID, lives in memory only and belongs to one plugin instance: after a reload it is new; a live teammate that fails again on remount is noted again; a cold teammate is noted when it wakes and the mount fails.
- Numbers (how they were counted: `npm test` in each package directory, taking the `tests / pass / fail` lines at the tail of the raw log; the typecheck figure is the number of `error TS` lines; “before” is the clean tree at `2c14055`, “after” is the clean tree of this commit):

  | Package | Before (`2c14055`) | After (this commit) |
  |---|---|---|
  | core | 93 / 93 / 0 | 95 / 95 / 0 (the 2 extra are new tests) |
  | contract | 8 / 8 / 0 | 8 / 8 / 0 |
  | dsh-adapter | 63 / 63 / 0 | 71 / 71 / 0 (the 8 extra are new tests) |
  | plugin typecheck | 0 errors | 0 errors |
  | check-repo | exit 0 | exit 0 (the 4 reminders are the main line's own) |

  No existing test was changed.

  - 10 new tests. 6 in the adapter's `attach-bots.test.ts` — (1) a cold teammate, the mount fails at the moment it is talked to, it is still woken and the words still arrive, with one truthful line only; (2) it is visible: what the nameplate, sheet, status line and summary each say, and after a session switch the mount succeeds and the blueprint recovers by itself; (3) the captain cannot be mounted: the status line names it, the nameplate carries that sentence, talking to it still arrives, starting is not blocked, one combined sentence with the worker and a count of two; (4) it has been alive all along and the host breaks later: on reload the plugin still starts (this throw used to keep the whole plugin from starting); (5) the old behaviour of an old team is unchanged to the letter; (6) it breaks at the very first plugin load (the original of risk 1): the plugin still starts, the team still closes, the teammate to be born is still born, and a reload recovers. 2 in `tools-mount.test.ts` — an error in recognition still propagates; a teammate recognised through pending still throws. 2 in the kernel's `bot-identity.test.ts` — (12) what the nameplate, sheet, status line and summary each say, the captain's nameplate carries that sentence when the captain is not fully mounted, and recovery afterwards; (13) a paused sheet draws it too.
  - Ten reverse rounds (each breaks exactly one place, all three suites run, restored afterwards; what is recorded is the run on this commit's tree). The “prediction” was written into the plan file before the run and not changed afterwards (recorded on the tree of `6ecdf98` — the next commit puts the captain's nameplate back to the circle name, so round ⑥ now describes the opposite direction):
    - Nine matched — ① let-through removed: adapter 5 (mount-fail tests 1,2,3,4,6; while broken, test 6 is exactly `could not start` + the channel answering 500, and in test 1 the user gets “this teammate cannot be woken right now, the words were not delivered”); ② no ledger note: adapter 4 (2,3,4,6); ③ status line stops counting: kernel 2 (12, 13), adapter 4 (2,3,4,6); ④ not drawn as “needs you”: kernel 2, adapter 4 (same as ③); ⑤ summary stops counting: kernel 1 (12), adapter 3 (2,3,6); ⑥ captain's nameplate back to circle name: kernel 1 (12), adapter 2 (3,6); ⑧ let-through widened to every teammate: adapter 5 (mount-fail test 5 + four older “should have thrown” tests in `tools-mount`; the two pending-based tests still pass); ⑨ port stops reporting: adapter 4 (2,3,4,6); ⑩ no truthful line: adapter 5 (1,2,3,4,6).
    - The one that did not match, corrected afterwards — ⑦ (a successful mount does not clear the note): the first run predicted adapter 2 (2 and 4); it failed 1 only (2). The ledger lives in memory and belongs to one plugin instance, so after a reload it is new anyway and the last stretch of test 4 never depended on clear(); the prediction was corrected and the rerun matched.
    - After every round the same three things were identical: the sha256 of 40 files (the three packages' sources plus the adapter's tests), of the whole `git diff`, and the `git status` listing.
  - Not covered (truthfully): `canRunOf` and `run.start` have no gate — when the captain is not fully mounted the sheet is drawn as “needs you” yet “start” can still be pressed; for the teammate that could not be mounted, the system-prompt section still tells it to use tools (which it does not have) — I suggest deciding that together with A6. **Decided later (Hermes, 12-04): starting is not blocked and the start leaves a message; the next commit built it (see the next section). The system-prompt item goes into A6.**
  - Limitations (truthfully, none of these are fixed in this commit): the ledger lives in memory only, so after a restart nothing is noted until the next mount attempt (a live teammate on reload; a cold teammate when it wakes); the two user-facing sentences are placeholders, the wording is Athena's to finalise — this section only reports counts.
  - **Not verified**: not verified on the real host (the production workbench), and not run in the isolated host either — all verification is in the fake host of the unit tests, the three ways of breaking are made by the fixture, and no model was called. Whether the host emits `agent/created` when a cold Bot is woken was not checked on the real host. On the user's machine the plugin's log is not written to disk, so when this happens the user cannot see that truthful line — this was known before and is unchanged by this commit.
  - What the user sees: nothing (no teammate carries a `botId`: the config path does not pass it, and nobody has triggered the migration yet).

#### Built: the captain's nameplate back to the circle name, the two sentences take their final wording, starting is not blocked but leaves a message (decided by Hermes on 12-04; follows the commit above)

- Why the change: the commit above made the captain's nameplate carry the “the captain cannot assign work…” sentence instead of the circle name, on the grounds that it was “the same treatment as captain not found”. But that very treatment was being changed — section H of Athena's document 07 says “the nameplate keeps its words: still ‘captain · name · N members’” (a small plate made for a short name, with a 15-character sentence in it, gets covered by the card). The place for a long sentence is the standing note under the blueprint page's header.
- Three things changed:
  1. **The nameplate**: when the captain's tools cannot be mounted, the circle name stays (in `project.ts` only the “captain cannot be reached” branch still writes the sentence). That sentence now goes to three places: the status line “队长派不了活，需要你看一眼” (it is there from the moment the mount fails), the words left when “start” is pressed (item 3), and the note under the page header (not delivered to the interface yet).
  2. **The two sentences take their final wording** (`phrases.ts`, Chinese and English as a pair; the English copied word for word from section H of the English version of Athena's document 07):

     | Which | Final words (word for word) | English (word for word) | The former placeholder |
     |---|---|---|---|
     | Member · what happened | 找不到「甲」现在的对话，话送不过去 | Jia's current conversation cannot be found; the message cannot get through | 找不到这位队员现在的聊天窗口，话送不过去 |
     | What you can do (one sentence for member and captain) | 去左边一栏的对话列表里，点开它一次；还不行，先跟别的队员说 | Go to the conversation list in the left column and open it once; if that still does not work, first talk to another member | 在 DeepSeek Harness 左侧的对话列表里点开它一次；还不行，就先跟别的队员说 |
     | Captain · what happened | 找不到队长现在的对话，话送不过去 | The captain's current conversation cannot be found; the message cannot get through | 找不到队长现在的聊天窗口，话送不过去 |

     The member's sentence names who, so it is generated from the name (`attachedUnreachable(name)`); the captain's stays a constant. The interface speaks only Chinese today and there is no English copy in the code; the English lives in this table only. The two “tools cannot be mounted” sentences (section H of document 07 does not cover them) keep their wording; “chat window” and “of DeepSeek Harness” do not appear — that is now a test (neither was in those two sentences to begin with).
     Where the two sentences show today: “what happened” is on the card's badge, in the receipt of a refused message and in the conversation column's note, and the status line only counts it (on this branch the captain's sentence is still on the nameplate); “what you can do” travels only with the receipt of a refused message (the receipt carries both sentences; how the interface lays this one out was not checked) — **this branch has no slot for the note under the page header, so today this sentence has nowhere to stay on screen**; it waits for that note to be wired up (only the main line's commit has `standingNotice`).
  3. **Starting is not blocked, but it leaves a message** (kernel `run.start`). When the captain can be reached and only its tools are not fully mounted, “start” used to go back to how it was, silently: the message reached the captain, the process record said “a run was started”, the captain read it and could not hand out a single piece of work (when the mount step fails, not one tool is mounted), and nothing said why. Now there is no gate: the message is delivered and the run is recorded as before; and a message is left — one toast in the bottom-right corner (it carries the existing sentence “队长派不了活：万神殿给它的本事没给到它手里；要把万神殿关掉再打开，才再给它补一次”, with no “undo”; no new placeholder was written), one “needs you” entry in the process record (“开始了一轮，可是队长派不了活：…”), and one truthful log line. When the captain's tools are fully mounted, none of these three happen.
     The message is left at the moment “start” is pressed because there is no later moment of “failure”: the captain has no tool for handing out work, so it raises no error and the kernel hears nothing.
- Numbers (how they were counted: `npm test` in each package directory, taking the `tests / pass / fail` lines at the tail of the raw log; the typecheck figure is the number of `error TS` lines; “before” is the clean tree at `6ecdf98`, “after” is this commit's tree):

  | Package | Before (`6ecdf98`) | After (this commit) |
  |---|---|---|
  | core | 95 / 95 / 0 | 96 / 96 / 0 (the 1 extra is a new test) |
  | contract | 8 / 8 / 0 | 8 / 8 / 0 |
  | dsh-adapter | 71 / 71 / 0 | 73 / 73 / 0 (the 2 extra are new tests) |
  | plugin typecheck | 0 errors | 0 errors |
  | check-repo | exit 0 | exit 0 (the 4 reminders were already there) |

  - Existing tests changed in 2 files, in every case because the assertion was about the very behaviour that was changed, or held the old sentence word for word: the adapter's `attach-bots.test.ts` (one log regular expression each in A2② and A3④⑤ now holds the new sentence; the captain-nameplate assertions of mount-fail tests 3 and 6 now expect the circle name “领袖”, with title and comment updated; the 5 places that compared with `ATTACHED_UNREACHABLE.message` now compare with `attachedUnreachable('甲').message`, same meaning); the kernel's `bot-identity.test.ts` (test 12's captain-nameplate assertion now expects the circle name, with title and comment updated).
  - 3 new tests. In the adapter's `attach-bots.test.ts` — “the final two sentences…” (three sentences word for word, the two words that must not appear); “mount-fail test 7…” (with the captain's tools not fully mounted, “start” is really pressed through the channel: not blocked, the message reaches the captain, the run is recorded, `getLog` has one more entry under “needs you”, the nameplate is the circle name). In the kernel's `bot-identity.test.ts` — test 14 (the port says the captain's tools are not fully mounted and “start” is pressed: not blocked; one toast carrying the port's sentence; one “needs you” entry in the process record; one log line; with the captain fully mounted none of the three happen).
  - Eight reverse rounds (each breaks exactly one place, all three suites run, restored afterwards; only the places this commit touched). The predictions were written into the plan files before the run and **all eight matched**: ① captain's nameplate carries the sentence again: kernel 1 (12), adapter 3 (mount-fail 3, 6, 7); ② the member's sentence back to the placeholder: adapter 2 (final sentences, A2②); ③ the captain's sentence back to the placeholder: adapter 2 (final sentences, A3④⑤); ④ “what you can do” back to the placeholder: adapter 1 (final sentences); ⑤ toast removed: kernel 1 (14); ⑥ process-record entry removed: kernel 1 (14), adapter 1 (mount-fail 7); ⑦ a gate put in front of start: kernel 1 (14), adapter 1 (mount-fail 7); ⑧ log line removed: kernel 1 (14). In every round everything else passed, and the 8 contract tests passed every time. After every round the same three things were identical: the sha256 of 40 files (the three packages' sources plus the adapter's tests), of the whole `git diff`, and the `git status` listing.
  - Reverse round not done: the wiring in `agents.ts` that generates the sentence from the name was not broken on its own (the log regular expression in A2② holds “甲”; a wrong name would fail it).
  - Left as it is (truthfully):
    - The note under the page header: this branch has no slot for it (only the main line's commit does), so “what you can do” has nowhere to stay on screen today.
    - The nameplate when the captain cannot be reached: on this branch it still carries the sentence (A3's original treatment); on the main line it is back to the circle name and comes in when the branch is merged. The main line was not merged into this branch (the task did not ask for it; `kernel.ts`, `project.ts`, `phrases.ts`, `agents.ts` and the tests on both sides would all conflict).
    - Section H of Athena's document 07 later settled two more things that the task did not name: the status line “N 位队员还没出生” becomes “N 位队员还没上岗，需要你看一眼”; “出生” (born) becomes “上岗” (on duty) on the interface (five sentences word for word plus nine places in the kernel). None of these were touched.
    - What the toast looks like on the real interface has not been seen (verified up to the kernel's push); neither the real host nor the isolated host was run.

### Pile B (must wait for DS Bot's #3028; 4 items)

#### B1 Replace the fake roster with the one DS Bot really provides

- Where it is stuck: the #3028 maintainers have not picked it up. A fake roster in the isolated host can only fool a test; on the real workbench there is no way at all to look up the current session by Bot ID — the HTTP route cannot obtain a token (Theseus checked).
- How to hook up once it arrives: check three things first. (1) **Name and behaviour**: what is needed is “given a Bot ID, return the session it is in right now; return nothing when it cannot be found”; in `0.4.3` the one that returns the record is `botOf` and the one that returns the session is `chatOf`, which does not match the text of #3028. (2) **What it returns when it cannot find it**: `0.4.3`'s `chatOf` returns the Bot ID itself, not nothing — using that directly as the “current session” builds “deliver to the old session, nothing shows in the chat window” right into the port; read the current session off the record, and treat empty as empty. (3) **When it is provided**: Pantheon reads it optionally, so if DS Bot loads later than Pantheon the read at startup gets nothing — which is why A1 fetches fresh on every use (I did not check which loads first). After the checks, point A1's port at it; the four functions in A2 do not change a line.
- How to verify: on the real workbench the plugin starts and reads the roster, and every teammate on the blueprint has a current session.
- If #3028 is declined or goes unanswered: the alternative Theseus proposed is “the user creates a read-only token in DS Bot and enters it in the Pantheon config”, over HTTP — it needs the user's hands, and the API is off by default. It is in neither pile; that is yours to decide separately.

#### B2 Flip the switch: the config file passes `botId` in; deploy the regenerated spec

- Where it is stuck: as soon as `readTeamSpec` passes it, a newly imported blueprint carries `botId`; if the roster is absent then (B1 not done), it falls into A3's refusal. So it must come after B1.
- How to hook up: add `botId` to `readTeamSpec`; the tripwire test in pile A's acceptance (below) may only change at this point.
- How to verify: on the real workbench, with the plugin config pointing at the regenerated spec: every teammate on the blueprint is the Bot itself — click a teammate on the blueprint and talk; the sentence is visible in DS Bot's chat window, and the reply is visible on the blueprint.

#### B3 Run the migration once on the Mother blueprint that already exists

- Where it is stuck: the same reason as B2 — the migration puts `botId` on records, and it cannot run without the roster.
- How to hook up: call A4's migration once; back up that blueprint's storage first.
- How to verify: re-verify on the real blueprint by the T8 standard; undo once and redo once, and after the two the record matches the pre-migration one character for character.

#### B4 Acceptance on the real workbench (step 2's “what the user can do once it is done”)

- Where it is stuck: real Bots exist only on the real workbench; Theseus's isolated host has only one test Bot.
- The checklist, each item seen with one's own eyes: (1) click a teammate on the blueprint and continue the conversation — the message reaches the Bot itself; (2) a note is delivered and it can press the acknowledgement tool; (3) wait for it to switch sessions (one compaction) and say something again — it still arrives and the tools are mounted again; (4) after a restart it can still be talked to; (5) two messages at once raise no error; (6) sending to the old session is refused, not “delivered”; (7) the number of newly opened sessions in the host is 0 — no one is a copy; (8) the conversation on the blueprint is the current segment (only the current segment is visible — an honest limitation of step 2).

### Acceptance for pile A as a whole

Holding the line “do not let the user think they can click and talk when they cannot”:

- The existing tests of all three packages pass unchanged (the line when this was written: core 78, contract 8, dsh-adapter 35; after A1–A3: core 93, contract 8, dsh-adapter 63. A2 changed one assertion of one existing test — step 1's ①, whose `nodeOfSession` result gained the `botId` field — and its commit message names it; nothing else was changed).
- **A tripwire test**: a config file contains `botId`; after `readTeamSpec`, not one lands on the blueprint. It may only change when B2 flips the switch — whoever wires up the switch early breaks this test first.
- Isolated real host: a team that attaches no Bots behaves as today for birth, talking, notes and cold recovery.
- When the pull request is opened, the first sentence of its body states: in this version the user sees no change; to click and talk, DS Bot must still take #3028.

### Decisions needed before the switch is flipped

These are decisions, not work items:

1. **What to do when tools cannot be mounted on an attached Bot** (section 5, risk 1).
2. **The fallback “use the Bot ID itself when the current session cannot be found” does not enter the production path.** The design treats it as a fallback; Theseus actually ran it and found that sending to the old session raises no error but shows nothing, and the text of #3028 itself says “that fallback must not be used to connect to existing sessions in the real environment”. It may be used in the isolated fixture; on the production path, not found means not found.
3. **Which change kind the migration is recorded as.** The blueprint's content has not changed — only the way teammates are recognised. I suggest a minor, undoable change; Daedalus's ADR-019 governs.
4. **Whether the `botSession` port stays on the kernel.** In the step 2 list every place that reads it is in the adapter (A2, A3); the kernel reads it nowhere. I suggest keeping it only in the adapter and removing it from `KernelOptions`, so as not to leave a port that will never be read. It is Daedalus's design and I have left him a note; if he disagrees, his call stands.

> **Decided by Hermes on 12-04**: item 1 — speak up but let it through (a teammate with `botId` whose tools cannot be mounted does not fail its birth; the blueprint records “this teammate's tools are not fully mounted” and the log tells the truth), and it is actually run once in the isolated host before entering the production path (Theseus T5①) — **this item is done, see the subsection at the end of section 3; the run in the isolated host has not been done yet**; item 2 — adopted; items 3 and 4 — left to Daedalus in ADR-019, and until then built as “a minor, undoable change that goes through the change stream” and “the kernel reads `botSession` nowhere”. Section 4 (A6) is adopted; the duplicated charter is not moved earlier.

## 4. Should `briefingText:307` be changed

**Verdict: change it — but not globally into the sentence the design proposes; branch on identity. And it cannot wait for step 4: it must be in place before the switch is flipped.**

That line (`tools.ts:307`) is written today for every captain: “Only for matters only the user knows do you use the host's ask_user_question to ask; do not decide on the user's behalf.” There are two kinds of captain:

1. **A born captain** (a session Pantheon created itself): the tool in its hands is the host's `ask_user_question`. DS Bot's block only governs Bot sessions (`tools.js:2291` first asks “is this a Bot session”); `ask_user` is a tool DS Bot gives Bots, and a born captain does not have it. So **it must not be changed globally to “use ask_user to ask”** — that would make the sentence wrong for born captains. The same kind of error was fixed once in PR #27 (an ordinary captain wrongly received “ask the user directly”).
2. **An attached captain** (the Mother blueprint's captain is the Bot itself): DS Bot blocks `ask_user_question` for Bot sessions (`tools.js:2292`: “Bots cannot use ask_user_question. Ask with ask_user in your own chat, or ask in your reply”). With today's sentence it would go and press a tool it cannot press; whether it then writes the question in its reply or decides on the user's behalf, nobody controls — a quiet kind of wrong.

- **Why it must change**: the second kind of captain is present the moment step 2's switch is flipped. The design schedules the rewording for step 4, with step 3 in between — all that time it would be reading a wrong sentence.
- **How**: the kernel's `briefing()` (`kernel.ts:1818`) adds one more thing to the brief, “is this the attached Bot itself” (taken from the `botId` on the record; nothing new is stored); `briefingText` (`tools.ts:289`) branches only in the captain paragraph: the born captain's five lines stay **unchanged to the character**, and the attached captain's line takes on the meaning “ask the user in your own conversation; if you cannot, write the question in your reply”. Line 301 (the teammates' rule “write it into your result and let the captain ask”) and the closing sentence of line 309 (“when you yourself are the Mother captain … ask the user directly”) need no change. This sentence is written for the model, not as interface copy; as with the five captain abilities before, I write it.
- **How to verify**: (1) the born captain's whole brief is character-for-character identical to today's (the test compares the full text of those five lines directly); (2) the attached captain's paragraph contains no `ask_user_question` and does contain “your own conversation”; (3) the existing test “every captain tool the brief mentions is in the captain's hands” still passes for the born captain. Reverse: remove the branch and (2) fails while (1) does not. Whether that captain really cannot press `ask_user_question` under a real model is read from DS Bot's source, not run — it belongs to B4's acceptance.
- **One adjacent item that is not on your list**: for every attached teammate the charter would appear twice in the system prompt (one from Pantheon, one from DS Bot). The design schedules it for step 3; it lives in the same function as this line, and whether to bring it forward together is yours to decide. I have not counted it as part of A6.

## 5. Risks

1. **A failed tool mount would mute the user's Bot — the biggest one; it must be decided before the switch is flipped.** Today, when mounting fails, the listener logs it and rethrows, and that agent's birth fails; for a captain Pantheon born itself that is deliberate (living with half a toolkit is worse). But an attached Bot was not born by us: if the user's DS Bot plugin configuration denies one of Pantheon's tool names, `mountMember`'s “visible or it does not count” check throws, and that Bot can no longer be woken — not only from the blueprint; delegation to it inside DS Bot cannot wake it either. My suggestion: for a teammate with `botId`, when mounting fails, speak up but let it through — record “this teammate's tools are not fully mounted” on the blueprint, write the truth in the log, and do not fail its birth. Read from code, not run; Theseus's T5 (1) is exactly what verifies it, and it must be run before B. **(This is built: a teammate with `botId` is let through, see the subsection at the end of section 3. Two things remain — the real-host run, and Pantheon-born teammates still throwing, which is deliberate.)**
2. **Falling back to the stale session when the current one cannot be found.** See “Decisions needed”, item 2; the refusals in A2 and A3 are what guard against it.
3. **A duplicate Bot ID raises no error.** See section 2, item 2, and A4.
4. **The conversation's ID on the blueprint changes after a session switch.** When a teammate with `botId` switches sessions, the conversation ID changes with it, and the interface treats it as a different conversation (`conversationIdOf`, `kernel.ts:750`). The design schedules it for step 3 (a stable ID by Bot ID); state it plainly in step 2's acceptance.
5. **The mount ledger is keyed by session ID, and the old session's entry remains after a switch** (`MemberMounts`, `tools.ts:388`): on plugin unload it tries to unmount from an agent that is already gone, most likely leaving one error log line, without getting stuck (the design's inference, not run). The design schedules it for step 3; in B4, item (3), look at whether that log line appears and what it says.
6. **Step 1's artifact is stale.** See section 1, “Not done”.
