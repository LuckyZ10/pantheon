# The talk-it-out runtime: how a team runs, how teammates talk things out, and how the result is written back to the blueprint once they agree

**English** | [简体中文](negotiation-runtime.md)

> Formal edition · Daedalus · 2026-11-30 · Based on DeepSeek Harness 0.2.2-rc.5
> All direction questions have been decided. A0 is settled: first bring Pantheon's own blueprint to life; the mechanism for “incubating a team from one sentence” is in section 8 of this document, **marked for implementation in step two**.
> Companion documents: [hypergraph-model.en.md](hypergraph-model.en.md) · [contracts.en.md](contracts.en.md); `persistence-versioning.md` and `validate-pantheon.md` remain in the old workspace and have not been moved into this repository.
> This edition absorbs package 1 of the flow-back from the PPT project's Apollo (evening of 2026-11-29) — the first time a project team has used a real run to check, on our behalf, the difference between “the design on paper” and “how it actually runs”. The four places where it landed are marked “Apollo 1” in the text.
> On 2026-12-01 it absorbs three pitfalls Pantheon itself hit the night before (Hermes's architecture notes §1–§3): assigned is not the same as moving, waiting for a lock shown as idle, and nobody watching an overloaded captain. Where they landed: section 13.

## In plain language (for readers who do not code)

- **A team is not a series of steps executed one after another; it is a group of helpers that can talk.** You press “Try it”; the captain gives each of them work; the work flows along the lines; wherever one step cannot take over, the teammate who cannot take over speaks up: “here is what I need”, and the other side answers. One exchange back and forth counts as one round.
- **The platform counts the rounds, and you can look the count up.** The default is at most 5 rounds. If they still have not reached agreement at 5 rounds, the platform stops them and hands both sides' ideas to the captain. If the captain can decide, it decides; only matters that only you know come to you. You can also say “Let them continue; give them 3 more rounds”. — This item is something the first project team tripped over that very evening: they relied on the helpers counting the rounds themselves, the count got lost, and there was nowhere to look it up. (Apollo 1)
- **When they talk things out, you can see the whole process.** Who is talking with whom, which round it is, and what each side said are all there on the blueprint. (Apollo 2)
- **When they reach agreement, the change appears on the blueprint straight away.** That line gains one more item in its agreement. Next to it is “Undo”.
- **A note you write is that teammate's work.** Whoever it is pinned to receives a message. It first answers you “Got it; two minutes”, and when it has finished it answers “Done; here is what I changed”.
- **When a line is disconnected first, the work is held upstream and is not lost.** It is handed over automatically when the line is reconnected.
- **When the leader is not satisfied, you say just one sentence to the captain.** The captain translates the new understanding to the people concerned. Each of them changes their own understanding and reports back to the captain. The captain first tells you what will be touched this time; you nod; only then does it start over.
- **There is only one path for a pitfall to flow back to the Mother.** The captain distills it → you take a look → the Mother accepts it → other blueprints receive it the next time they inherit.
- **Whenever you are asked for a name, there is always one option: “Pick one for me for now”.** If you do not feel like typing, you do not get stuck. (Apollo 4)
- **Assigned is not the same as moving, and the blueprint tells them apart.** A task has four states: delivered, waiting for a lock, running, done. One waiting for a lock says whose it waits for and in what position; you can stop it, reassign it, or let it do something else first. There is no more false "idle". (Pantheon 2)
- **When a captain is overwhelmed, the Mother knows.** The platform looks at three numbers for every captain: how many items in its inbox are unread, how many tasks are still out, how long it has been silent. A number it cannot read says “unknown”, never 0. Past the line it reports automatically to the Mother's captain, who sends help or reassigns, without waiting for anyone to notice. (Pantheon 3)
- **One blueprint runs one round at a time.** While the previous run is still busy, or after you press “Stop for now”, “Try it” is not enabled and the reason is written beside it. To add a word, just talk to the captain. (Added 2026-12-01)

---

## 0. The model in one sentence

> **The kernel is a message relay bounded by a budget.** It does not speak for teammates, and it does not make teammates line up and execute in order. It does four things: it carries work from one end of a line to the other; when two teammates cannot connect, it lets them send messages to each other and counts the rounds; when the budget is used up, it stops them and passes the matter up; when they reach agreement, it writes the result down as a change.

The fundamental difference from a workflow engine (a DAG executor): a workflow engine **drives** every step; our kernel **only delivers and keeps the books**, and the teammates themselves decide when to work, whether they can do it, and whom to talk it out with. (ADR-004)

---

## 1. State: the six states of a blueprint

A blueprint's state is derived: it is worked out from the teammates and the sessions of talking things out. It corresponds one to one with the sentence in the status bar at the bottom of Athena's prototype.

```
                  ┌──────────────────────────────────────┐
                  ▼                                      │
 idle ──(试一次)──▶ working ──(有人接不上)──▶ negotiating │
  ▲                  │                        │          │
  │                  │                   (谈成了)         │(5 轮没谈拢)
  │                  │                        │          ▼
  │                  │                        └────▶ working ◀──┐
  │                  │                                     │   │
  │              (全做好了)                                 │   │(你定了 / 队长定了)
  └──────────────────┘                                     │   │
                                                           │   │
  needs-you ◀──────────────────────────────────────────────┘   │
     │                                                           │
     │(你答了)                                                    │
     └───────────────────────────────────────────────────────────┘
```

| State | What the interface says | When it is entered |
|---|---|---|
| `idle` | Everything is normal · N teammates waiting for work | Nobody is working, nobody is talking things out, nothing needs you, and no task is still out (none waiting for a lock, delivered, or running) |
| `working` | N teammates are working · Nothing you need to do | At least one teammate is working, **or some tasks have been assigned but not started** (waiting for a lock, just delivered). In the second case the status bar says “N tasks not started yet · Nothing you need to do”, not “Everything is normal” (added 2026-12-01, W119) |
| `negotiating` | Talking out N things · Nothing you need to do | At least one session of talking things out is in progress, and nobody needs you |
| `needs-you` | There is something you need to decide | A session of talking things out has gone over its rounds and the captain cannot decide; or a question is waiting for you |
| `paused` | Paused for now | You pressed “Pause for now” |
| `done` | This trial run is finished · Took X · Cost Y | Every end-point teammate has finished in this round |
| `assembling` | Assembling the team | While the captain is an empty shell (section 8) |

Priority: `needs-you` > `paused` > `negotiating` > `working` > `done` > `idle`. The status bar always shows only the sentence of the highest level.

### 1.1 A teammate's state is derived too

| Teammate state | What the interface says | Worked out from |
|---|---|---|
| `idle` | Idle | `agent.status === 'idle'` in the workbench, and nothing else |
| `working` | Working | `running` in the workbench |
| `negotiating` | Talking things out | Taking part in a session of talking things out that is in progress |
| `fixing` | Fixing | Has a note in `fixing` on it |
| `needs-you` | Needs you | A session of talking things out it is taking part in has been escalated to the user |
| `done` | Done | Its work has been handed over in this round |
| `paused` / `queued` | Paused for now / Queued | The blueprint is paused / The upstream line is disconnected |
| `waiting-lock` | Waiting for a lock | This teammate has a task with `delivery === 'waiting-lock'` (§2.5). The badge note says “waiting for whom” |

`stateNote` (the sentence after the badge) is taken from the teammate's most recent message (“Drawing page 5; half of it is done”); if there is none, a default sentence is given according to the state. **When a teammate is in several states at once, the badge shows only the most urgent one**, and the rest are counted in the note: “Working · 1 more waiting for a lock”. Urgency: `needs-you` > `paused` > `negotiating` > `fixing` > `working` > `waiting-lock` > `queued` > `done` > `idle`. **"Idle" is shown only when the teammate has no task at all and is waiting for no lock**; "waiting for a lock" must never be drawn as "idle".

---

## 2. Try it: how work flows along the lines

### 2.1 You press “Try it”

```
Kernel: run.start(sheetId, { input })
  ├─ Sends the captain one message: “Start a round. The user's request: <original text>. Samples: <...>”
  └─ The captain decides on its own how to assign the work: for each teammate it calls task_assign(nodeId, { what, forWhom, caresMost, deadline?, budget?, costCap? })
```

The kernel **does not assign work on the captain's behalf**. The captain is a real agent: it reads the team's agreements and decides by itself who goes first and who goes next.

**One blueprint runs one round at a time** (added 2026-12-01, W119). When a round starts and when it does not is **derived from the blueprint's status** (§1); there is no second set of rules:

| The blueprint's status right now | Pressing “Try it” | What the kernel does |
|---|---|---|
| `idle`, `done` | Starts | Sends the captain “Start a round”. `run.started` is recorded only once the message is delivered; if the previous round went quiet without being closed, a `run.finished` (not completed) is recorded first, then the new one |
| `working`, `negotiating` | Does not start | Answers `sheet-busy`: “The previous run is still going; wait for it to finish or stop it for now” |
| `needs-you` | Does not start | Answers `needs-you`: “There is one thing waiting for your decision” |
| `paused` | Does not start | Answers `sheet-paused`: “This blueprint is stopped for now; press “Continue” and try again” |
| `assembling` | Does not start | Answers `assembling` (the captain is not born yet, so the message cannot be delivered) |

- Whether “Try it” is enabled in the interface, and why it is not, is **the same judgement** as the receipt here: contracts §1 `canRun` / `cantRun`, §3.1. The interface does not derive it from the status itself.
- **To add a word, do not use “Try it”**: talk to the captain directly (`node.talk`); it decides how to fit it in. This works while stopped too — “you can talk to any teammate at any time” is not blocked by the table above.
- A second round is not accepted while one is running because tasks and locks would tangle: task slips from both rounds would queue in the same line with no way to tell which round each belongs to.

### 2.2 How a piece of work is handed from A to B

When teammate A is finished, it calls `hand_over(edgeId, { key, what, detail })`:

```
Kernel: hand_over(edgeId, thing)
  ├─ edge.state === 'disconnected' → thing goes into edge.hoarded; A is told “Held for now; it will be handed over once the line is reconnected”; change flow.hoarded
  ├─ edge.state === 'cut'          → Same as above; A is told “The person at this end is gone; the work is set aside for now”
  └─ edge.state === 'connected'
        ├─ Deduplicate by thing.key (is the same one already in B's inbox?)
        ├─ ctx.subagents.sendMessage(A, B, “<A> hands over: <thing>. Agreement: <contract.terms, item by item>”)
        └─ B is woken up and starts working; change flow.handed-over (process record)
```

What B does after receiving it is none of the kernel's business: if it can do the work, it finishes it and hands it to the next teammate; if it cannot take it over, it calls `raise_issue` and a session of talking things out begins; matters that only the user knows are written into the result so that the captain asks.

### 2.3 End points

A teammate with no outgoing line is an end point. When every end-point teammate is `done` in this round, the blueprint enters `done`, and the kernel emits the change `run.finished`, carrying how long it took and how much it cost.

### 2.4 Waiting too long

When the `deadline` given by the captain's `task_assign` arrives (if none was given, the Mother's default of 10 minutes applies) and this teammate has neither called `hand_over` nor called `raise_issue` nor said anything → the change `node.timeout` is emitted and the blueprint enters `needs-you`: “‘The illustration teammate’ is taking too long; paused for now. Keep waiting / Have it start over / You take a look”.

### 2.5 The four states of a task, and locks (added 2026-12-01, Pantheon 2)

The pitfall Pantheon itself hit last night: a task was assigned, the workbench silently skipped it, and the blueprint (and the status) showed "idle". "Assigned" and "moving" are two different things, and the user must tell them apart at a glance. The data is in hypergraph-model §2.10; this section is how it flows.

```
Captain: task_assign(nodeId, { what, …, writeScope? })
Kernel:
  ├─ Create Task{ delivery: 'waiting-lock' }; record change task.assigned (flow)
  ├─ Locks needed = this teammate (teammate) + one per entry of writeScope.facts (fact)
  │            + one for the shared tree when workspace: 'shared' + one live slot when a cold teammate must be woken (capacity)
  ├─ All available → take them all at once (in a fixed order, no cutting in) → delivery: 'delivered'; change task.delivered
  │             → Send the task sheet to the teammate ([任务单 #T], marker table in contracts §10). Not "delivered" until the host confirms receipt
  ├─ Some unavailable → stays in waiting-lock; waitingFor names the first lock it could not get: who holds it, position, how long
  │             → When the holder completes / is stopped / is reassigned / fails → the kernel releases the lock, wakes the queue head, and it goes through the previous line again
  └─ The host reports this teammate working → delivery: 'running'; change task.started
Teammate: hand_over / resolve_annotation / reports done → delivery: 'done', outcome as it happened; the kernel releases all of its locks
```

| delivery | On the blueprint | When | What the user can do |
|---|---|---|---|
| `waiting-lock` | **Waiting for a lock** · “Waiting for ‘Can research’ to finish that line · position 2 · 3 minutes” | Locks not all acquired; not sent yet | Stop, reassign, let it do something else first |
| `delivered` | **Delivered** · “Task sheet delivered; not started yet” | Locks held, task sheet delivered, teammate has not started | Stop |
| `running` | **Working** · “Drawing page 5” | The host reports this teammate working | Pause for now (`run.pause` for the whole blueprint) |
| `done` | **Done** / handed over / failed / stopped | Completed, failed or stopped; locks released | Look at the result; reassign what failed |
| `shelved` | Set aside · “You let it do something else first” | The user pressed "set aside" on a `waiting-lock` task | The captain can re-queue it |

**The three actions (all user commands, contracts §3.9; the kernel carries them out and tells the captain)**:

| Action | What the kernel does |
|---|---|
| Stop `task.stop` | Any unfinished task can be stopped. `delivery → done`, `outcome: 'stopped'`; a delivered task tells the teammate “this one is not needed”; releases the lock; the queue head moves up |
| Reassign `task.reassign` | The task stays, `assignee` changes, `delivery` returns to `waiting-lock` and re-queues; if the original teammate was already working, it receives “this was handed to someone else, stop”, and its lock is released |
| Let it do something else first `task.shelve` | Only valid for a `waiting-lock` task (a delivered one can only be stopped). It leaves the queue, `delivery → shelved`; this teammate is freed up to take other work. The captain can re-queue with `task.resume`, reassign, or leave it |

**Whatever happens on the host's side, the kernel must know and show it.** A host rejection (slots full, teammate unreachable) does not count as delivered; the task stays in `waiting-lock` or is marked `done/failed` with the reason stated. If the host defers a task, the kernel changes it to `waiting-lock` when it learns of the status. Under no circumstances does "assigned, not moving, shown idle" occur.

---

## 3. Talking things out: counting rounds, stopping at the limit, passing up

The most important part of the kernel.

### 3.1 How it starts

```
B cannot take over what A handed over, so it calls raise_issue(edgeId, { topic, want })
Kernel:
  ├─ Creates Negotiation { parties: [A, B], about: edge, openedBy: B, topic, rounds: [], budget: ?, status: 'open' }
  ├─ Change negotiation.opened (blueprint → negotiating; A and B → negotiating)
  └─ Forwards B's words to A as the first half of round 1:
        sendMessage(B, A, “[商量 #N 第 1 轮] About ‘<edge name>’: <topic>. What I need is: <want>”)
```

### 3.2 Where the budget comes from

The `budget` is set by the circle that contains **the line that this session of talking things out is about**:

- First find the frame that the teammate at this line's `to` end is in; if the frame's `settings.maxRounds` is set, use it; if not, go up and look for the default value of the Mother's “AI model management” circle.
- The default is **5**. The captain can adjust it separately for a given teammate or a given line, within the ceiling set by the Mother (A10: “who gets what, and how much” can be adjusted).
- The same item can be adjusted in two places (added 2026-12-02, W251): **per teammate** in the large-model management circle (`mother/llm`, 1–8 rounds, recorded in that circle's record under `settings.node[teammate]`), and **for the whole blueprint** in the captain's frame (the circle that comes from `mother/lead`, 1–10 rounds, recorded in its `settings.sheet`). **Reading order (Daedalus's suggestion, not decided, for Hermes to confirm; the kernel does not read it this way today, so do not change code to match)**: first read the item adjusted for the teammate at `to`; if there is none, read the whole-blueprint item in the captain's frame; only when there is neither is the default 5 used. Today the kernel reads only the whole-blueprint item (`kernel.ts:1935–1939`, `main` at `52748ca`), so adjusting the per-teammate item has no effect.
- This budget is recorded in `Negotiation.budget` and does not change while the session of talking things out is in progress; when the user adds to it, a separate `negotiation.budget-granted` entry is recorded.

**Rounds are counted by the kernel, not by the teammates.** This is item 1 of the flow-back in Apollo's package 1 (“Apollo 1”): that evening the project team relied on the teammates counting by themselves, and the count got lost. Only when the kernel counts is there a definite record.

### 3.3 What a round is

```
A receives it and answers (an ordinary reply). How does the kernel know that A is “replying to this session of talking things out”?
  → When forwarding, the message carried the marker “[商量 #N 第 k 轮 · 回复时请以「商量 #N」开头]”
  → The kernel subscribes to session/event, looks only at A's assistant/message, and matches the “商量 #N” prefix
  → Records Round[k] = { B: topic, A: reply }, sendMessage(A, B, “[商量 #N 第 k 轮] <A's reply>”)
  → B answers again → Round[k+1] = { … } …
```

A round = **the side that raised it says one thing + the other side answers once**. A round is recorded only after both sides have spoken once.

**You can look it up (the second half of Apollo 1)**:

- The user: `NegotiationView.round / budget / elapsed / turns` (already in the contract); clicking the amber bubble on the blueprint shows “Round 2 · Maximum 5 rounds”.
- **The captain**: it is an agent and does not look at the blueprint. The kernel registers a read-only tool for it, **`negotiation_status(id?)`**, which returns every session of talking things out in progress: who with whom, about which line, which round, what the round limit is, and each side's last sentence. The captain can look it up at any time.
- Teammates: for the sessions of talking things out they themselves take part in, every forwarded message carries “which round”.

**☆ Must be verified first**: how the kernel reliably obtains “what A answered in this round”. Two routes: read `assistant/message` from the session log (recommended); listen for the `end` frame of `agent/assistant-stream`. Atlas builds a prototype in week 2. If it is not stable, fall back to having both sides use the `reply_negotiation(id, { text })` tool.

### 3.4 When they reach agreement

Either side calls `agree(negotiationId, { proposal?, pit?, fix? })` (the first version recognizes only the tool call, not an “OK / fine” in the words — bookkeeping needs a definite signal):

```
Kernel:
  ├─ Negotiation.status = 'agreed', outcome.kind = 'contract-change'
  ├─ Creates a ContractVersion: what/terms are changed according to the proposal, version +1, changedBy: 'negotiation'
  ├─ Change edge.contract-changed (one more line of small text beside that line on the blueprint, with “Undo”)
  ├─ Change negotiation.agreed (blueprint → working; A and B → working)
  └─ Sends to each of A and B: “All talked out. From now on, on this line: <new agreement>. Carry on.” → B takes up the piece of work that was being held
```

If `pit/fix` is included, a `Pit{ status: 'filled' }` is created at the same time, and a green marker is left on the blueprint.

### 3.5 When 5 rounds are reached

```
The kernel has recorded round number budget, and neither side has called agree:
  ├─ Negotiation.status = 'escalated'; neither side's words are forwarded any more
  ├─ Change negotiation.escalated
  └─ Sends to the captain: “‘A’ and ‘B’ talked about ‘<edge>’ for 5 rounds without reaching agreement. A's idea: … B's idea: … Can you decide? If not, call ask_user.”
```

### 3.6 The captain arbitrates

The captain has read both sides' ideas:

- **It can decide** (a matter inside the team) → `decide_negotiation(negotiationId, { decision, reason })`. The kernel records `decided` and writes the agreement back as in 3.4.
- **Only the user knows** → `ask_user({ question, options, suggested })`. The kernel turns it into DSH's `ctx.userQuestions.ask()` (the captain is the tree root and has the right), and the blueprint → `needs-you`.

**When the captain is itself one of the sides talking**: the arbitrator is the Mother blueprint's captain (Hermes, captain of the Pantheon team blueprint). The same flow, except that the captain is among the `parties`.

### 3.7 The user steps in

When the blueprint is `needs-you`, the interface offers three things (Athena's prototype, scenario e):

| Button | What the kernel does |
|---|---|
| Choose A / Choose B | `negotiation.decide({ id, choice })` → Records decided and writes it back |
| I'll decide (say it in my own words) | `negotiation.decide({ id, choice: { text } })` → Same as above; your words become the source of the agreement |
| Let them continue; give them 3 more rounds | `negotiation.grant({ id, rounds: 3 })` → budget += 3; status returns to open; forwarding resumes |
| Pause for now | `run.pause` → The blueprint is paused; sessions of talking things out in progress are suspended |

### 3.8 Talking things out is visible (Apollo 2)

Item 2 of Apollo's package 1: while the teammates talked things out, the user could only read a retelling afterwards and could not see the process, and so “was afraid of what on earth they were doing”. **The first version must have this**, not “later”:

- On the blueprint: an amber bubble “Talking things out” beside the line; the badges of the two teammates turn amber.
- Click the bubble: the right-hand panel shows it item by item: who said it, which round, how many rounds are left before the limit, how long it has taken.
- Data source: `Negotiation.rounds` (the index kept by the kernel); it **does not read the sessions**. What was said while talking things out is split half and half across the two teammates' own sessions, and the kernel recorded it while forwarding.
- The process record (`getLog`) has it too: “10:32:00 The illustration teammate got to page 5, did not have enough material, and is talking it out with the materials teammate”.

### 3.9 The Mother supervises captains (added 2026-12-01, Pantheon 3)

The escalation chain used to run: teammate → captain → user (ADR-009: only the tree root may ask the user). This section completes the chain in the other direction: **a captain is supervised too, and the supervisor is the Mother's captain** (the captain of the Pantheon team). No supervisor teammate per captain — Pantheon's own Kairos can see but cannot wake anyone, and relying on a person is unreliable. **Supervision relies on data**: the kernel keeps the books, reports automatically past a line, and the Mother's captain decides with the numbers before sending help or reassigning.

```
The kernel looks at three numbers for each blueprint's captain. All are computed on every read; nothing is stored separately or expires (corrected 2026-12-01, W123)
  unreadReports    how many items are lying in this captain's inbox right now — "unread inbox items", not only teammates' reports
                   reads the host's live inbox directly (the dsh-agent Inbox). That is the host's truth; the kernel does not keep a copy or replay it
                   nextTurn holds prompts waiting for a turn of their own; nextStep holds input waiting for the next step boundary — both hold UserMessage, whatever the source
                   it holds teammates' hand_over / resolve_annotation / negotiation replies / task results,
                   and also what you said to the captain directly and notices delivered in the user role. The kernel cannot tell sources apart, so it counts everything and picks none
                   host cannot read it → null (unknown), never 0
  openDelegations  tasks this captain assigned that have not finished
                   = the count of Tasks with delivery ∈ { waiting-lock, delivered, running }
                   the kernel's own books; rebuilt from the change flow after a restart, so it can always be read
  silence          = now − the last time the kernel saw this captain finish a turn
                   —— it only counts as "silence" while there are still unread inbox items; quiet with nothing to do is not a problem
                   that moment lives only in kernel memory: after a restart it is gone → null, until the captain finishes another turn; 0 never stands in for "just finished"
What can be replayed after a restart is what was committed: the over-the-line verdicts and notification records (captain.load in the change flow) and the tasks still out.
The inbox and "last finished at" are not replayed — each has its own source of truth (the host's inbox; the host's agent/status events).
```

**The first week's lines** (kept in the `adjustable` settings of the Mother's lead circle `mother/lead`, tunable by the captain and the user; tune from a week of records):

| Level | Condition (any one) | What the kernel does |
|---|---|---|
| `watch` | `unreadReports ≥ 3`, or `openDelegations ≥ 6` | Records only. The collection card shows a "captain is getting busy" marker. Disturbs nobody |
| `over` | `unreadReports ≥ 5`, or `openDelegations ≥ 10`, or (`unreadReports ≥ 1` and `silence ≥ 10 minutes`) | Records the change `captain.load` (flow, shown in the activity log). The collection card is marked "needs the Mother". **Sends the Mother's captain one message**: “The captain of ‘Make a PPT’ is sitting on 7 unread reports and 8 tasks not returned, silent for 12 minutes.” |

- **When a number is unknown** (`null`): that item takes no part in the comparison. If the inbox count is unknown, judge only by the tasks still out; “unknown” is neither a reason to report overload nor a reason to report fine — the level is still given, but the collection card and the message to the Mother's captain carry the “unknown” honestly (“The captain of ‘Make a PPT’ is sitting on an unknown number of unread items and 8 tasks not returned”). The silence rule already presupposes unread inbox items: if the inbox count is unknown, silence is not judged. The message to the Mother's captain still says “N unread reports” today. That is narrower than what is actually counted — the scope is every unprocessed message in the inbox (`nextTurn` + `nextStep`, both `UserMessage`, whatever the source). **Suggestion**: change it to the source-neutral “messages” (“has N messages not yet read”); Athena decides which word, and until then this sentence does not count (2026-12-01, to be confirmed).
- **The three numbers are computed on every read**: the `captain_load` tool, the collection index (`SheetSummary.captain`) and the Mother's view (`MotherView.captains`) each compute from their own sources of truth on every read; nothing is cached or expires.
- **When to check** (decided 2026-12-01, W123): **every change that enters this blueprint's flow checks once, in passing** — a new task assigned, a task starting to wait for a lock, something handed over, a teammate's status changing all count. Checking only on teammate status changes meant nobody noticed silence crossing the line while the whole team was quiet. One clock handles silence: **it runs only while this captain still has unread inbox items or tasks not returned**, and checks once when the silence threshold is reached; with nothing pending there is no clock. This moves into the kernel the principle set for the reminder — do not disturb what is awake; remind only on silence (ADR-016).
- **No spam**: report once on crossing the line; while it stays over, at most once more every 30 minutes; once when it drops back. “When did we last report” is rebuilt at startup from each blueprint's last `captain.load` in the change flow, so a restart does not re-send a report already sent.
- **It reports numbers, not judgments**: who, how many, how long. What to do (send help, reassign, let this captain pause) is the Mother's captain's business; the kernel neither decides for it nor assigns work on behalf of the overloaded captain — that is the "leaders only think" rule.
- **The Mother's captain has a tool for the whole picture**: `captain_load(sheetId?)` returns every captain's three numbers (numbers that cannot be read are `null`; computed on every read), the waiting tasks and who holds every lock. It decides with the numbers, not from hearsay.
- **A captain can call out too**: `escalate_load(reason)` — the kernel sees only numbers, while the captain itself knows where it is stuck. Same channel to the Mother's captain; the books are not changed.
- **If the Mother's captain is itself over the line**: Pantheon's own blueprint is marked `needs-you` and asks the user (it is the tree root and may `ask_user`). The chain reaches its end: teammate → captain → the Mother's captain → user.
- **How it is delivered**: the Mother's captain lives in another tree, out of reach of `subagents.sendMessage` (same tree only). The kernel delivers to its session through its own port (starting with `[通知] [督察]`, a standard `UserMessage`, ADR-012); if it is cold, it is woken. Blueprints still never connect directly — this is the kernel's bookkeeping notice, not teammates talking to each other (ADR-013).

---

## 4. Notes: you write one sentence, it goes and changes things

### 4.1 Pinning one on

```
annotation.create({ anchor: { kind:'node', id: illustration-teammate }, text })
Kernel: creates Annotation{ status: 'pending' }; change annotation.created;
      sends “the illustration teammate” one UserMessage (source: user, beginning with “[批注 #A]”) → it is woken up
```

### 4.2 It responds

The teammate sees `[批注 #A]` and calls `ack_annotation(A, { reply: 'Got it; I will rearrange page 3; two minutes.', eta: 120 })` → `status: 'fixing'`, `replies.push`; change `annotation.status` (the note on the blueprint → being fixed; the teammate's badge → Fixing, with a glowing border).

### 4.3 The change is made

When the teammate has finished changing things, it calls `resolve_annotation(A, { summary: 'Page 3 rearranged; the text went from 12 lines down to 6.', changes: [changeId…] })` → `status: 'done'`; change `annotation.resolved` (the note turns green; under the card, “N places changed · See before and after”). Every entry in `changes` goes through the command stream, so “See before and after” and “Undo” come for free.

### 4.4 Where it is pinned, and who sees it

| Pinned to | Who receives it |
|---|---|
| Teammate | That one teammate |
| Line | **Both** teammates, `from` and `to` (a session of talking things out may start because of this) |
| Circle | The circle owner + everyone in the circle |
| Captain | The captain (may trigger “passing on a new understanding”, section 6) |

Notes are stored in the hypergraph and do not scroll away with the session. The “All notes” panel reads `annotations` and splits them into three groups by status. Those that have been dealt with are not deleted.

---

## 5. Disconnect first, reconnect, remove, ask someone to leave

| Action | Command | What the kernel does | On the blueprint |
|---|---|---|---|
| Disconnect first | `edge.disconnect` | `state = 'disconnected'`; work handed to this line afterwards goes into `hoarded` | The line stays, with a gap in the middle and a small label “Disconnected · Click here to reconnect” |
| Reconnect | `edge.reconnect` | `state = 'connected'`; what is in `hoarded` is delivered all at once, in its original order | The line is restored; “Reconnected · The N pieces of work being held have been handed over” |
| Remove | `edge.remove` | The whole Edge is deleted (undoable) | The line is gone; only “Undo” remains |
| Ask someone to leave | `node.depart({ handOverTo })` | `live = false, departedAt`; the lines connected to it are `cut`; the work is transferred to `handOverTo`; its things are kept by the captain for 30 days | The card is gone; the line is broken where it was: “<name> is gone · Choose someone else to take over” |
| Choose someone else to take over | `edge.retarget({ to })` | `edge.to = the new one`, `state = 'connected'`, deliver what is hoarded | The line is connected to the new person |
| Changed your mind | `node.restore` | Restored within 30 days; the line and the work come back together | The person and the line come back together |

“Nothing at either end is lost when you disconnect first”: `hoarded` stores the complete content, in the hypergraph. Upstream keeps working and keeps calling `hand_over` as usual; it is simply held.

---

## 6. Passing on a new understanding (the way back)

```
Leader: “The emphasis is wrong; I care more about B's risk.”
The user pins a note on the captain → the captain receives it

The captain decides which teammates are concerned (calls trace_downstream(nodeId) to see where this line leads), and for each of them calls:
   cognition_update(nodeId, { because: 'The leader cares more about B's risk', changed: 'Risk comes first' })

Kernel: sends that teammate “Understanding update — because: <because>; what changed: <changed>. Please update your own understanding, then report back.”
The teammate changes its own understanding and calls cognition_ack(updateId, { myChange: 'what changed in my understanding' })
Kernel: records a CognitionEntry; change cognition.updated (on the blueprint, “Understanding updated — …”, with Undo)
The captain has collected all the reports and tells you “This time pages 2 and 3 need to be redrawn” → ask_user lets you nod → you nod → work is assigned again, touching only what needs to be touched
```

Two principles: **the captain only sends out update forms and does not change things on the teammates' behalf**; **before starting over, it first tells you what will be touched**.

---

## 7. Flow back: pitfalls return to the Mother

```
1. When a teammate calls agree with { pit, fix } → Pit{ status: 'filled' }, a green marker on the blueprint
2. The captain distills it (removing the company name and the project details) and calls pit_propose_return(pitId, { lesson })
3. Kernel: ask_user (sent by the captain) “Send this lesson back to the Mother? Send back / Not now” + detail: <lesson>
   (05 is settled: before it goes back to the Mother, the user takes a look)
4. The user clicks “Send back” → the Mother creates a Lesson{ fromSheet }; Pit.status = 'returned'
   → change lesson.adopted (Mother) + pit.returned (blueprint)
   → notifies the captains of all other blueprints “The Mother has just taken in a lesson: <lesson>”; each decides on its own whether to use it (lesson_apply)
```

**Zero direct connections between blueprints.** `Lesson.fromSheet` is for labeling only.

**How inherited things are updated** (the Mother changed; how each blueprint keeps in sync):

- A shared circle's definition in the Mother changed (it gained one more adjustable item): the kernel appends `domain.inherited-refreshed` to every blueprint; inherited circles re-read the Mother's `gives` and `adjustable`, `settings` are kept (keys the Mother no longer allows are removed), and registration is redone for the teammates that are alive.
- The Mother has taken in a new Lesson: a notification, not a requirement.

---

## 8. Incubate: from one sentence to a team (**implement in step two**)

A0 is settled: the living blueprint comes first. The mechanism in this section is designed now and **implemented in the second version**.

### 8.1 Step one: state the idea, get it clear

```
sheet.create({ brief }) → creates an empty Sheet{ status: 'assembling' } → the Mother's captain (Hermes) receives the brief
Hermes: ask_user asks a few questions (each with a suggested answer), repeats it all back, and the user clicks “OK”
```

**Whenever the user is asked to give a name, the options must include one that says “Pick a temporary one for me; it can be changed at any time”.** (Item 4 of Apollo's package 1: when asked for the project's name, the user only clicked an option both times and did not type; only this option made it possible to bring the first teammate into being.) Write this into the description of the `ask_user` tool.

### 8.2 Step two: decide the teammates and the lines

In the first version, Hermes does this following the incubation brief (Daedalus decides the teammates and how they connect, and writes it into the brief); it is not an algorithm.

### 8.3 Step three: birth — the captain is born first as an empty shell (ADR-010)

```
1. ctx.agents.create() creates the captain (the tree root, lead). Node{ kind: captain, assembling: true }; the captain's frame appears on the blueprint, labeled “Assembling the team”
2. In the order given in the brief, the captain calls startActivation({ provider: 'spawn', parent: captain, name, prompt: the teammate's charter }) for them one by one
   Each time one is sent out: node.born + it enters each of its circles (domain.member-joined) + its abilities are registered by membership inside the agent/created listener; the card drops onto the blueprint + a self-introduction
3. All are present → the captain's assembling: false; the members fill the captain's frame; change captain.sealed
4. Handoff: the Mother hands handoff to the captain as its first piece of work → the platform steps back behind the scenes
```

**Check item by item before the handoff** (item 3 of Apollo's package 1: when the captain took over, the project directory had only 3 files; the birth template appeared only a minute later; the design draft was copied in by the captain itself from the Mother's directory). The handoff step is one command, `sheet.handoff`; before executing it, the kernel checks the directory list in the incubation brief, fills in whatever is missing first, and if it cannot fill something in, marks it and tells the user “what is still missing” — **no handoff with a gap**.

### 8.4 The platform comes back: a new teammate is born

The user writes on the captain “Add one teammate, to handle the materials for project S” → the captain calls `node_request_birth({ name, duty, charter, bounds, tools, edges })` → it is passed to the Mother → the Mother sends it out with `startActivation` (its parent is this blueprint's captain) → `node.born`.

---

## 9. Tools the kernel registers for agents

They are registered on `agent.ctx.tools` and divided by `kind`. The definitions of the tools are the kernel's entire set of requirements for the agents.

**Tool names are always spelled with underscores** (`hand_over`, `task_assign`, `captain_load`, …), matching the code. Names with a dot are commands the interface sends to the kernel (contracts §3) and change names in the change flow (`task.assigned`, `captain.load`); the three are different things. (Aligned 2026-12-01, W123)

### 9.1 Teammates' tools

| Tool | Parameters | What it does |
|---|---|---|
| `hand_over(edgeId, thing)` | `{ key, what, detail? }` | Hand the work to the other end of this line |
| `raise_issue(edgeId, { topic, want })` | | Cannot take it over; start talking it out |
| `reply_negotiation(id, { text })` | | (☆ fallback) Answer this session of talking things out with one utterance |
| `agree(negotiationId, { proposal?, pit?, fix? })` | | Agreement reached |
| `negotiation_status()` | | The sessions of talking things out I am taking part in: which round, what the round limit is |
| `ack_annotation(id, { reply, eta? })` | | Note received; answer with one sentence first |
| `resolve_annotation(id, { summary, changes? })` | | The changes asked for by the note are done |
| `cognition_ack(updateId, { myChange })` | | What changed in my understanding |
| `handoff_escalate(reason)` | | I cannot decide this piece of work; the user must be asked (written into the result so that the captain asks) |

### 9.2 The captain's tools (it also has all of the teammates' tools)

| Tool | Parameters | What it does |
|---|---|---|
| `task_assign(nodeId, { what, forWhom, caresMost, deadline?, budget?, costCap?, writeScope? })` | | Assign work; one task sheet per teammate. `writeScope` declares what the task occupies (hypergraph §2.10); the kernel takes the locks before sending |
| `task_status(nodeId?)` | | This blueprint's locks and queues: who holds what, who is waiting, in what position (§2.5) |
| `task_resume(taskId)` | | Re-queue a task the user set aside |
| `escalate_load(reason)` | | The captain calls out “I can't carry this; I'm stuck on…”, delivered to the Mother's captain (§3.9) |
| `decide_negotiation(negotiationId, { decision, reason })` | | Arbitrate a session of talking things out |
| `ask_user({ question, options, suggested? })` | | Ask the user (turned into DSH's `userQuestions.ask`; the captain is the tree root and has the right) |
| **`negotiation_status(id?)`** | | **Every session of talking things out in the whole team**: who with whom, about which line, which round, the limit, each side's last sentence. **Apollo 1: where the captain looks up the round count** |
| `cognition_update(nodeId, { because, changed })` | | Send out an understanding update |
| `trace_downstream(nodeId)` | | Where this line leads (to work out who is “concerned”) |
| `pit_propose_return(pitId, { lesson })` | | After distilling, propose that it flow back |
| `lesson_apply(lessonId, { how })` | | Apply one of the Mother's lessons to this blueprint |
| `node_request_birth({ … })` | | Ask for a new teammate to be born (passed to the Mother) |
| `node_request_depart(nodeId, { handOverTo })` | | Request that one teammate leave |
| `sheet_handoff_check()` | | Check the directory list before the handoff (8.3) |

### 9.3 The Mother's circle owners' tools

In the first version, the Mother's circle owners are not independent agents; they are services inside the kernel. A circle owner is a clickable node on the blueprint; when you click it and say something, the Mother blueprint's captain (Hermes of the Pantheon team) answers on its behalf.

### 9.4 The Mother's captain's tools (added 2026-12-01)

| Tool | Parameters | What it does |
|---|---|---|
| `captain_load(sheetId?)` | | Every captain's three numbers (unread inbox items, tasks not returned, how long silent; numbers that cannot be read are null), the waiting tasks, who holds every lock. Computed on every read. Supervision relies on it, not on hearsay (§3.9) |

---

## 10. How cost is recorded

- DSH's `dsh-token-meter` calculates tokens by replaying the session log. At the end of each round, at the end of each session of talking things out, and each time a note has been fixed, the kernel reads the token usage of the teammates concerned once and records it in the change.
- Converting into money: one “model → unit price” configuration table, empty by default; when it is empty, only tokens are shown (the interface says “Spent N thousand tokens”).
- Cost ceiling: among the `adjustable` items of the Mother's “AI model management” circle there is one called `costCap` (at `sheet` level). The `costCap` given by the captain's `task_assign` does not exceed it. If it is exceeded → `needs-you`: “Cost has reached the ceiling; continue?”.

---

## 11. List of DSH constraints (obtained by reading the source code)

| Constraint | Source | How we get around it |
|---|---|---|
| Subagents cannot ask the user directly | `dsh-user-questions/README.md` | Every `ask_user` is sent from the captain |
| Subagent approval is pinned to `never`, and permissions are fixed at birth | `dsh-subagent/src/child-agent.ts` | The teammates' tool allowlist contains only safe tools |
| The `tools.restrict` list must contain only known tools | `dsh-tools/src/index.ts:179` | A mapping from logical names to actual names |
| `sendMessage` works only within the same tree | `dsh-subagent/src/index.ts:368` | Between blueprints, go through the Mother's data |
| `startActivation` needs a living parent | `dsh-subagent/src/index.ts:275` | The captain is born first (8.3) |
| Do not append custom events to the session log | `practices.md` | Everything sent to teammates is a `UserMessage`, with a marker in the text |
| Depth defaults to 1, live slots to 8. **Both are host user settings** (`.volatile()`): the user can change them in the workbench at any time, and user values override what the bundle configures; the host reads the slot limit afresh before every new or cold-resumed activation. Slots have no public reader; depth does (`resolveMaxDepth()`) | `dsh-subagent/src/index.ts:186–198, 239`, `manager.ts:337`; README “Delegation settings”, “Activation capacity” | The kernel does not remember “how many slots”; it honours only the host's refusal: a refused task queues on the `capacity` lock (hypergraph-model §2.10 rule 5). The kernel has no use for the depth setting: it calls the service directly and passes no request depth, so teammates are always depth 1 (`manager.ts:337` looks only at the depth in the request); the setting governs the host's “delegation tools”, not nesting. **The bundle configures neither and uses the host defaults** (decided by Hestia; reasons in the evolution note of ADR-015) |

---

## 12. The flow-back in Apollo's package 1: where each of the four items landed

| Apollo's item | Where it landed | Status |
|---|---|---|
| 1 Nowhere to look up the round count | 3.2 The kernel counts; 3.3 the user looks it up + the captain looks it up (`negotiation_status` tool) | ✓ This edition |
| 2 The user cannot see the process of talking things out | 3.8 Bubble on the blueprint + panel item by item; data source `Negotiation.rounds` | ✓ This edition; the first version must have it |
| 3 Files missing at the handoff | 8.3 Check the directory list item by item before `sheet.handoff` | ✓ This edition |
| 4 When asking for a name, have “Pick one for me for now” ready | 8.1 The description of the `ask_user` tool | ✓ This edition |

This is the first time a project team has checked, on our behalf, the difference between “the design on paper” and “how it actually runs”. All four items have a place in the design on paper, but **not one of them did I think of on paper first** — every one of them surfaced only when things were actually run. Recorded in lessons.

---

## 13. Three pitfalls Pantheon itself hit: where they landed (2026-12-01, W87)

Source: Hermes's architecture notes §1–§3 and the three "to be added" items at the end. The user's words: “你解呀，互相能够配合着合作起来” — solve it; nothing may be left as "to be added". This time Pantheon hit the pitfalls on the product's behalf, and each lands on one section.

| Pitfall | Where it landed | Status |
|---|---|---|
| 1 With dozens of teammates, how are locks divided | hypergraph §2.10 (tasks, locks, seven rules); this document §2.5 (how it flows); contracts §3.9; ADR-015 | ✓ In this edition. The object of a lock is the task, not the kernel's writes: facts on the blueprint still have exactly one writer |
| 2 While a teammate waits for a lock, what the user sees and can do | This document §1.1, §2.5 (four states + three actions); contracts §1 `NodeView.tasks`, §3.9; Athena draws the fourth state | ✓ In this edition. "Waiting for a lock" must never be drawn as "idle" |
| 3 When the captain itself is overloaded, who supervises the captain | This document §3.9 (the Mother supervises captains: three numbers, two lines, when to check, the `captain_load` tool), §9.4; contracts §1 `SheetSummary.captain`, §2 `MotherView.captains`, §13; ADR-016 | ✓ In this edition. The chain is completed: teammate → captain → the Mother's captain → user |

Like Apollo's four: all three had a place on paper, but **not one did I think of on paper first**.
