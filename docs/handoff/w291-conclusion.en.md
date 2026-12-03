# W291 conclusion | Step 1 of “attach the seven to the blueprint”, and how to split step 2

[简体中文（权威）](w291-conclusion.md) | **English**

> Status: step 1 **is handed back** (branch `attach-bots-step1`); step 2 is split into pile A and pile B — **plan only, no code touched**.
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
6. **A failed mount fails the birth.** When mounting fails inside the birth-event listener, the error is logged and rethrown, and that agent's birth fails (`tools.ts:511–520`; the comment says this is deliberate). For an attached Bot that means Pantheon woke the user's Bot and then muted it — see section 5, risk 1.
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

#### A3 `bootstrapTeam`: a teammate with `botId` is not born

- What: when the captain or a teammate carries `botId`, do not create a copy, do not send the birth message, and do not enter “assembling” (close it directly, the way `sealCaptain` does); record the current session as found right now onto the record — only for the old “has it been born” checks, not as the truth. **If the roster is absent, or the current session cannot be found: do not give birth, and do not fall back to creating a copy either** — record a standing notice on the blueprint with the state “needs you” (wording from Athena).
- Depends on: A1's roster; `attachSession` (which predates step 1, `kernel.ts:1738`).
- How to verify: (1) the spec's captain carries `botId`: `agents.spawn` is never called, there is no birth message, and the blueprint does not stay in “assembling”; (2) the roster returns nothing: the blueprint is “needs you” and `spawn` is still never called; (3) a team without `botId`: the existing birth tests pass unchanged. Reverse: remove the skip and (1) and (2) fail.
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

- The existing tests of all three packages pass unchanged (today's line: core 78, contract 8, dsh-adapter 35).
- **A tripwire test**: a config file contains `botId`; after `readTeamSpec`, not one lands on the blueprint. It may only change when B2 flips the switch — whoever wires up the switch early breaks this test first.
- Isolated real host: a team that attaches no Bots behaves as today for birth, talking, notes and cold recovery.
- When the pull request is opened, the first sentence of its body states: in this version the user sees no change; to click and talk, DS Bot must still take #3028.

### Decisions needed before the switch is flipped

These are decisions, not work items:

1. **What to do when tools cannot be mounted on an attached Bot** (section 5, risk 1).
2. **The fallback “use the Bot ID itself when the current session cannot be found” does not enter the production path.** The design treats it as a fallback; Theseus actually ran it and found that sending to the old session raises no error but shows nothing, and the text of #3028 itself says “that fallback must not be used to connect to existing sessions in the real environment”. It may be used in the isolated fixture; on the production path, not found means not found.
3. **Which change kind the migration is recorded as.** The blueprint's content has not changed — only the way teammates are recognised. I suggest a minor, undoable change; Daedalus's ADR-019 governs.
4. **Whether the `botSession` port stays on the kernel.** In the step 2 list every place that reads it is in the adapter (A2, A3); the kernel reads it nowhere. I suggest keeping it only in the adapter and removing it from `KernelOptions`, so as not to leave a port that will never be read. It is Daedalus's design and I have left him a note; if he disagrees, his call stands.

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

1. **A failed tool mount would mute the user's Bot — the biggest one; it must be decided before the switch is flipped.** Today, when mounting fails, the listener logs it and rethrows, and that agent's birth fails; for a captain Pantheon born itself that is deliberate (living with half a toolkit is worse). But an attached Bot was not born by us: if the user's DS Bot plugin configuration denies one of Pantheon's tool names, `mountMember`'s “visible or it does not count” check throws, and that Bot can no longer be woken — not only from the blueprint; delegation to it inside DS Bot cannot wake it either. My suggestion: for a teammate with `botId`, when mounting fails, speak up but let it through — record “this teammate's tools are not fully mounted” on the blueprint, write the truth in the log, and do not fail its birth. Read from code, not run; Theseus's T5 (1) is exactly what verifies it, and it must be run before B.
2. **Falling back to the stale session when the current one cannot be found.** See “Decisions needed”, item 2; the refusals in A2 and A3 are what guard against it.
3. **A duplicate Bot ID raises no error.** See section 2, item 2, and A4.
4. **The conversation's ID on the blueprint changes after a session switch.** When a teammate with `botId` switches sessions, the conversation ID changes with it, and the interface treats it as a different conversation (`conversationIdOf`, `kernel.ts:750`). The design schedules it for step 3 (a stable ID by Bot ID); state it plainly in step 2's acceptance.
5. **The mount ledger is keyed by session ID, and the old session's entry remains after a switch** (`MemberMounts`, `tools.ts:388`): on plugin unload it tries to unmount from an agent that is already gone, most likely leaving one error log line, without getting stuck (the design's inference, not run). The design schedules it for step 3; in B4, item (3), look at whether that log line appears and what it says.
6. **Step 1's artifact is stale.** See section 1, “Not done”.
