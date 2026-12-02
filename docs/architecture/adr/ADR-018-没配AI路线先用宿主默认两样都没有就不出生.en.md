# ADR-018 · No AI route configured: use the host default first; with neither, the team is not born

**English** | [简体中文](ADR-018-没配AI路线先用宿主默认两样都没有就不出生.md)

> **Plain-language summary:** For a team to work, every teammate has to know “which AI to use”. Until now Pantheon recognised only the route written in its own configuration; with nothing written, nobody had an AI: the team was born all the same, failed at the first message, and pointed the wrong way, saying “AI authorisation is not set up yet”. Now there are three steps: first the route written in Pantheon's configuration; with none, the model you picked in DeepSeek Harness under “Settings → Models”; with neither, the team is not born and the blueprint says outright “this team has no AI configured yet” and where to configure it. Once you have configured it, switch Pantheon off and on again, and it is born.

- Status: **Draft** (2026-12-02). The direction is approved by Hermes (W242, W251), and the fix has been assigned to Atlas on this basis (W250). **The details yield to what Atlas actually lands**: when his list arrives, check it line by line, change whatever does not match here, then set the status to “Decided”.
- Scope: who decides which AI route a teammate uses; what happens when there is none; what the blueprint says. Choosing an AI tier per teammate (“the AI that answers questions”) is not in this one.
- Authoritative definitions: the “Decisions” section below. The places in `contracts.md` §7's error table and in `packages/contract/src/schema.ts` are synced by Atlas's pull request; this ADR records only reasons and boundaries.
- The two sentences (sentence 2, sentence 3) use the drafts below for now; **Athena has the final say on the words**, and if she changes them hers prevail. Page names follow the host's own wording (its Chinese guide, since the sentences are shown in Chinese).

## Background

- Atlas found in W235 (verified by reading the code, not by running it): with no `modelRoute` configured nobody has a model, on the warm path too. The comment at `agents.ts:64`, “with none configured the host default is used”, is untrue; `index.ts:31` describes `modelRoute` as “for development and testing”.
- As written (commit of reference `9fa7929`): `index.ts:92` passes `modelRoute` down as `agentOptions` only when the configuration has it; `agents.ts:218, 233` pass nothing without it. The host does not apply a default model to agents created through `ctx.agents.create` and `startActivation`; the entry point has to ask `agentDefaultModel` itself (README.zh.md:28 of dsh-agent-default-model: “因此创建 agent 的入口查询它，而不必重新实现默认值”).
- Birth does not check for a model; the error `has no provider/model` is thrown the first time a model is used (dsh-agent-loop/src/agent.ts:294–296). So today a team configured without a route is born already broken: nothing on the blueprint shows a problem until someone talks to it.
- The error message also points the wrong way: `humanProblem` (`agents.ts:34`) lumps `no provider` in with “AI authorisation is not set up yet”, which is exactly what the host's message runs into. The route is missing; authorisation is not the problem.
- The host part was read from the source and documentation of DSH 0.2.2-rc.5, not run; paths are relative to `dsh/node_modules/@deepseek-ai/` inside `app.asar`.

## Decisions

**D1 · One function decides the route: explicit beats the host default.** If the configuration has `modelRoute`, use it; if not, read the host's default model — `ctx.get('agentDefaultModel')`, read optionally and not added to `inject` (the same way `agents.ts:76` reads `agents`). Hand out a “live” getter the way the host's own entry point does, not a copied value (dsh-api-session-controller/src/agent.ts:453–461 reads it through getters). “Following changes” affects only teammates that have never answered: once a teammate has, the route is recorded in the session itself (dsh-agent/src/model-selection.ts:105–110). Changing `modelRoute` therefore does not change teammates that have answered — the host's rule. The comments at `index.ts:31` and `agents.ts:64` become “with none configured the host default is used”.

**D2 · With neither, refuse before birth.** Inside `agents.spawn`, before any session is created in the host, throw `KernelError('needs-you', sentence 2, sentence 3)` (precedent `team.ts:21`). Do not leave an empty, model-less session in the host.

**D3 · This throw must not silence the whole plugin.** [As written] Birth happens inside `ready` (`index.ts:128–130`); once `ready` rejects, every read and write returns “Something went wrong; they are sorting it out” (`index.ts:143–150`, `contract/src/host.ts:106`). So the one place at `index.ts:129` catches only `needs-you`, records the reason per D4, and lets `ready` complete; every other error is thrown into it as before (the rule at `index.ts:101–102`: fail honestly).

**D4 · The reason is recorded on the blueprint's record, and everything on the blueprint is derived from it.** Writing only the host log is not enough: the blueprint stays “assembling” while the status bar says “All fine · N teammates waiting for work” (`project.ts:246–247`), the talk button is dark, and nobody knows why.

- Where it lives: the blueprint record (`SheetRecord`, `model.ts:20–50`) gains one internal field holding the two sentences of the refused birth (suggested `birthBlocked?: { message; hint }`; Atlas names it). After the adapter catches the error it calls one kernel method to write it, the same road as `sealCaptain` (`kernel.ts:1813`); when birth succeeds, `sealCaptain` removes it.
- Blueprint status: `deriveSheetStatus` (`project.ts:212–223`) checks it first and returns `needs-you`, ahead of `assembling`. A refused blueprint is not assembling; it is waiting for you.
- Nameplates: teammates not yet born fall to `idle` “waiting for work” today (`project.ts:71–100`); when refused, the suggestion is `needs-you` with sentence 2 as the `note`. Whether that applies to captain and teammates alike or to the captain only is **for Athena to confirm**.
- Status bar: when refused, `statusLineOf` (`project.ts:232–250`) writes sentence 2 as its first segment, neither “All fine” nor “N teammates waiting for work”.
- Table of contents: `counts.needsYou` (`project.ts:479`) counts it, the same addition as the Mother captain's overload; the card's `status` follows as `needs-you`.
- “Try it” and talking: `canRunOf` (`kernel.ts:2461–2465`) and `run.start` (`:1275`) check it first, `cantRun` returns `'needs-you'`, and the refusal throws sentences 2 and 3; `node.talk` (`:972`) today returns `assembling` “not born yet” / “wait a moment”, and when refused changes to `needs-you` with sentences 2 and 3. `can.talk` (`project.ts:136`) stays dark. The decision and the projection come from one function.
- Trying again: once it is configured, switching Pantheon off and on runs `bootstrapTeam` again — the captain still has no session id, so it is born again (`team.ts:8, 27–31`). That is what the second half of sentence 3 rests on. On the host side configuring a model needs no restart (guide/index.zh.md:9); what needs restarting is the Pantheon plugin.

**No field is added to the contract wire.** Everything above — `SheetView.sheet.status`, `statusLine`, `badge.state`, `badge.note`, `SheetSummary.counts.needsYou`, `cantRun` — uses existing fields and existing values (`contracts.md:60–62, 71, 78, 89`). Only when each value is taken changes.

**One message must change: `humanProblem` (`agents.ts:31–38`).** Drop `no provider` from the regular expression on line 34; “AI authorisation is not set up yet” is kept for a real 401, 403 or missing API key. Add a case in front of it that recognises the host's `has no provider/model` and returns sentence 2. It returns one sentence only (`:31`, `:184`), so sentence 3 cannot go through it; sentence 3 is given together with sentence 2 only when birth is refused.

**The two sentences (drafts).**

- Sentence 2: “现在用不了 AI：这支队伍还没配 AI”
- Sentence 3: “去 DeepSeek Harness 的「设置 → 模型」里选一个；选好了，在「插件」里把万神殿关掉再打开”

Where the page names come from: the host user guide dsh/docs/user/guide/index.zh.md:9, “打开**设置 → 模型**”; the plugin manager's README.zh.md:14 for the **Plugins** entry in the sidebar, and `:85` for the switch calling `pluginManager.setPluginEnabled`.

## Division of work

**Atlas** (W250)

1. The route function (D1): change the two places that pass it, `index.ts:92` and `agents.ts:218, 233`, and the two comments per D1.
2. Refusing before birth (D2, D3): `spawn` in `agents.ts`, `bootstrapTeam` in `team.ts`, `index.ts:129`.
3. Recording it on the record and pushing it out (D4): the seven points above.
4. Change `humanProblem` as above.
5. Tests: (a) only `modelRoute` configured — teammates use it; (b) none configured, host default present — the host default is used; (c) neither — `spawn` throws `needs-you`, no new session exists in the host, `ready` completes and reads and writes work, the blueprint is `needs-you`, the status bar says sentence 2, the table of contents counts it, `cantRun` is `needs-you`, `node.talk` and `run.start` return the two sentences; (d) after configuring and restarting, birth succeeds and the internal field is gone; (e) `humanProblem` recognises `has no provider/model`, and 401 still returns “authorisation is not set up yet”.

**Athena** (via Hermes): final wording of the two sentences; what the nameplates look like when refused (third point of D4).

**Iris**: no change this time. Every sentence on the blueprint comes from the backend and the interface copies it. The interface does not read `cantRun` yet (it appears nowhere under `packages/dsh-plugin/src/client`); wiring it up is a separate piece and does not block this one.

## To reconcile against what Atlas lands

The places below are this draft's own proposals; when Atlas's list arrives, check them one by one and mark any that do not match here.

| Which | What the draft says | What Atlas actually landed |
|---|---|---|
| D4, where it lives | one internal field on the blueprint record, written through one kernel method and cleared by `sealCaptain` | to be filled in |
| D4, nameplates | refused teammates fall to `needs-you` with sentence 2 as the `note` | to be filled in |
| D3, the line that catches | `index.ts:129` catches `needs-you` only | to be filled in |
| D1, how the host default is read | `ctx.get('agentDefaultModel')` read optionally, handing out a live getter | to be filled in |

## Out of scope this time

- Choosing an AI tier per teammate (the large-model management circle's “AI that answers questions”, `mother.ts:18`): the kernel does not read it; wait until model routing is built (the evolution note of ADR-017).
- Whether the status bar follows `say` during team assembly (`contracts.md:400` and `project.ts:232–250` disagree): to fix; who owns it is for Hermes to decide. This ADR settles only “sentence 2 when refused”.
- The interface reading `cantRun` and offering the matching action (`contracts.md:63`).
