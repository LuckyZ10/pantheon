# Hypergraph Data Model: What a Team Looks Like

**English** | [简体中文](hypergraph-model.md)

> Formal edition · Daedalus · 2026-11-30 · Based on DeepSeek Harness 0.2.2-rc.5
> Every question of direction has been settled (docs/product/05). This document is final and is no longer “per the provisional decisions”.
> Companion documents: [negotiation-runtime.en.md](negotiation-runtime.en.md) (how it runs) · [contracts.en.md](contracts.en.md) (how the frontend and backend talk); `persistence-versioning.md` and `validate-pantheon.md` remain in the old workspace and have not been moved into this repository.

## In plain language (for readers who do not code)

- **The team is the truth; the blueprint is how it is drawn.** Who is on a team, who hands work to whom, who is in which circle — these are the truth, and they are stored in one place. The blueprint only draws the truth. Move a card and the team is unchanged; drag a card out of its frame and the team has changed.
- **There are six things in a team.** Teammates (an AI helper that handles one thing); circles (an area on the blueprint; whoever stands inside automatically gains one ability); circle owners (the one in charge of a circle); lines (“hand this work over”; two states, connected and disconnected); the captain (one per team; the big frame that wraps around the whole team); notes (a sentence pinned to a teammate, a line, a circle, or the captain, with “To review / Fixing / Fixed”).
- **Circles are drawn in two ways, and the division of labor is settled.** **Frame**: a person is in only one frame; that is the group they belong to. **Loop**: to add one more ability, draw a loop around them; add as many as you like. If you drag a frame around someone who is already in a frame, the system does not raise an error; it automatically becomes a loop and says in one sentence why. Circles inherited from the Mother are a third look: a solid line plus a lock — “adjust only, cannot be removed”.
- **Roles and teammates are two layers.** “Manages project material” is one role; one teammate for project A and one for project B are two teammates. A role is a birth template, and teammates are born from it one by one.
- **Every line carries an agreement.** “State the total number of people when handing over.” Agreements change through talking it out, and a copy is kept of every change.
- **Every teammate carries “what it understands right now”.** When the leader has a new idea, the captain sends the new understanding to the people concerned; each of them revises their own, and you can see what changed.
- **The Mother is a blueprint with definitions only and no teammates.** It holds three things: shared abilities (thinking, the canvas, the toolbox), lessons taken in, and shared skills. Every project blueprint **inherits** from the Mother: the circles on the blueprint record “I am an instance of that circle in the Mother”. When the Mother changes a definition, every blueprint changes with it. A project can adjust “who gets it and how much”; it cannot take the ability apart.
- **The collection is one album, and one blueprint is one team.** Blueprints do not connect to one another directly. Pits a project has stepped in go back to the Mother with the details removed; other projects then inherit them from the Mother.

---

## 0. Three top-level decisions

Every detail follows from these three. For the reasoning, see `adr/`.

1. **The truth is in the hypergraph; the blueprint is a projection.** The hypergraph is the only fact; the squares, lines, and frames on the blueprint are the drawing (position, size, shape). The canvas engine only takes care of “drawing it so it moves”. (ADR-003)
2. **What teammates say goes into the session log; the team's affairs go into the hypergraph.** What teammates said and what was carried out are recorded in the workbench's session log (the workbench's rule: the log is the single source of truth). How the team is put together, which line is broken, how many rounds were talked out — these are recorded in the hypergraph. The two sides point to each other by ID. (ADR-012)
3. **Every change goes through the same command stream.** A user's note, the captain assigning work, a write-back from talking it out, a push from the Mother — each is one command that produces one change, with a version number. (ADR-007)

---

## 1. The four layers

```
The Mother (Pantheon)           A blueprint with definitions only and no teammates
   │ inherit ↓   flow back ↑
Collection                      One album listing every blueprint
   │ which one you turn to
Blueprint (one team)            Captain + teammates + lines + circles + notes
   │ drawing
Squares and lines on the canvas Position, size, shape. Only these are the canvas engine's business
```

| Layer | What it is | Where it is stored |
|---|---|---|
| The Mother | The blueprint with `id = 'mother'`. Definitions only: shared-ability circles, lessons, skills, rules | Hypergraph `sheets` + `lessons` + `skills` |
| Collection | The index and status summary of all blueprints. Not stored separately; derived from `sheets` | — |
| Blueprint | One team: captain, teammates, lines, circles, notes, agreements | Hypergraph |
| Drawing | Each element's position, size, and shape on the canvas | The `layout` field of each element in the hypergraph |

**Why the drawing is stored in the hypergraph too**: dragging a teammate out of its frame changes the team (leaving the circle; a major change); moving a card a little changes only the drawing (a minor change). Both go through the command stream, but only the first bumps the blueprint's version.

---

## 2. Elements

For Atlas. Types are written in TypeScript style; declare the zod validation accordingly.

### 2.1 Blueprints `Sheet`

```ts
type SheetId = string   // 'mother' = the Mother; 'pantheon' = Pantheon's own team blueprint; the rest are random
type Sheet = {
  id: SheetId
  name: string                  // “Make PPTs”
  purpose: string               // What it is doing, in one sentence
  createdAt: string; updatedAt: string
  version: number               // +1 on every “major change”
  status: 'idle' | 'working' | 'negotiating' | 'needs-you' | 'paused' | 'done' | 'assembling'
  //   assembling: the captain's empty-shell stage, while the team is being assembled
  summary: { working: number; negotiating: number; needsYou: number; freshLessons: number
           ; members: number; domains: number; inherited: number }
  openedAt?: string             // Last opened
  order: number                 // Position in the album (the user can drag to reorder)
}
```

| Field | In plain language |
|---|---|
| `status` | What the team as a whole is doing. The sentence in the bottom status bar comes from it |
| `summary` | The status markers on the collection-index card: how many teammates are working, how many things are being talked out, whether you need to step in, whether the Mother has new lessons, how many teammates, how many circles, how many inherited |

### 2.2 Roles `Role` and teammates `Node`

**Two layers.** A role is the template; a teammate is the instance.

```ts
type Role = {
  id: string; sheetId: SheetId
  name: string                  // Role name: “Manages project material”
  duty: string                  // What it is responsible for, in one sentence (may include a placeholder: <project name>)
  charter: string               // The requirements for it: why you are here, what you believe in, what you manage, what you do not
  bounds: string                // What it does not do
  tools: string[]               // Allowlist of logical tool names
  modelRequest?: ModelRequest
  instances: NodeId[]           // Teammates born from this role
}
type Node = {
  id: NodeId; sheetId: SheetId
  kind: 'worker' | 'captain' | 'owner'
  roleId?: string               // The role it was born from. Captains and circle owners have none
  name: string                  // Teammate name: “Manages material for project A”. Best kept to 2–5 characters (Athena)
  duty: string; charter: string; bounds: string
  requirements: Requirement[]    // Requirements the user has told it and it has remembered (the “Requirements for this teammate” tab)
  tools: string[]               // Tools it can use (logical names)
  modelRequest?: ModelRequest   // Which AI tier it wants; the circle owner decides
  sessionId?: string            // Its session ID in the workbench. Empty before it is born
  cwd?: string                  // Working directory; if left unset, the same as the captain's
  live: boolean                 // Whether it is alive right now
  state: NodeState              // Derived; not written directly by commands
  stateNote: string             // The sentence that follows the badge
  cognition: CognitionEntry[]   // What it understands right now
  departedAt?: string           // When it was let go. Can be undone within 30 days
  assembling?: boolean          // The captain's empty-shell stage: alive but manages no one
}
type NodeState = 'idle' | 'working' | 'negotiating' | 'needs-you' | 'fixing' | 'done' | 'paused' | 'queued' | 'waiting-lock'
//   waiting-lock (added 2026-12-01): this teammate has a task queued for a lock. Not the same as queued (the upstream line is disconnected and work is piling up)
type Requirement = { text: string; at: string; by: 'user' | 'captain' | 'node'; changeId: string; fresh?: boolean }
type ModelRequest = { tier: 'smart' | 'smarter' | 'fast'; reason: string }   // “Smart” “Smarter” “Fast”
```

**The three kinds of `kind`**:

- `worker`, a teammate; `captain`, the captain (exactly one per blueprint; also the circle that wraps around the whole team); `owner`, a circle owner.
- The captain's circle (`Domain{ id: sheetId + '/captain' }`) and the captain node are one and the same: only when the captain “closes” is this circle's membership filled in.

**`state` is derived**: it is worked out from the teammate's state in the workbench, the talks it takes part in, and the notes pinned to it (see negotiation-runtime 5.1). Commands cannot change it directly, so the badge on the blueprint is always the truth.

**Role → teammate**: `Role.instances` lists the teammates born from it. During incubation the captain assigns teammates by role, with names in the form “<role name>·<instance name>” (“Clio·A”, as decided in W5). Teammates of the same role share one `charter`; if one teammate has a few extra requirements, they are stored in its own `requirements`, and the role is not changed.

### 2.3 Lines `Edge`

```ts
type Edge = {
  id: EdgeId; sheetId: SheetId
  from: NodeId; to: NodeId
  state: 'connected' | 'disconnected' | 'cut'
  //   connected     Connected: work flows from this end to the other
  //   disconnected  Disconnected for now: the line stays, and finished work from upstream is held, not lost
  //   cut           The teammate at one end has been let go; the line is broken where it was, waiting for someone to take over
  contract: ContractVersion
  hoarded: Thing[]              // Work held while disconnected (full content, not references)
  annotations: AnnotationId[]
}
type ContractVersion = {
  what: string                  // What is handed over: “Organized material”
  terms: string[]               // Terms agreed at handover: “State the total number of people” “Cite a source for each item”
  version: number
  changedBy: 'user' | 'captain' | 'negotiation' | 'mother'
  changeId: string              // Points back to the command stream
}
type Thing = { key: string; what: string; detail?: string; from: NodeId; at: string }
```

| State | In plain language | On the blueprint |
|---|---|---|
| `connected` | Connected | Line + arrow; small dots flow along it while running |
| `disconnected` | Disconnected for now | The line stays with a gap in the middle and a small label “Disconnected for now · Click here to reconnect”; under the upstream card, “Holding N pieces of work” |
| `cut` | The teammate at one end is gone | The line is broken where it was, labeled “The illustration teammate is gone · Choose someone else to take over” |

**“Remove this line”** deletes the whole `Edge` (undoable); it is not the same thing as `disconnected`. The terminology list keeps “remove” and “disconnect for now” clearly apart.

### 2.4 Circles `Domain` and circle owners (membership lives in `Domain.members`)

```ts
type Domain = {
  id: DomainId; sheetId: SheetId
  name: string                  // “Can think” “Can research”; circles are named “Can … / Able to … / Remembers”
  gives: string                 // The extra ability teammates in the circle gain (plain language): “Can use its head to think things through”
  ownerId?: NodeId              // The circle owner. Without one: “tools are configured, but there is no one to hand them out”
  members: Member[]             // Membership lives in the circle (one table, written once); the teammate side stores nothing, and reverse lookups rely on an in-memory index
  origin:
    | { kind: 'own' }                                  // The project's own circle
    | { kind: 'inherited'; from: MotherDomainId }       // An instance of one of the Mother's shared-ability circles (the whole circle is inherited)
    | { kind: 'derived'; from: MotherDomainId }         // Grown out of one of the Mother's circles, plus a part of its own
  settings: Settings             // What can be adjusted in this circle (see the range in 2.8)
  locked: boolean                // Inherited: adjust only, cannot be removed
  shape: 'frame' | 'loop'         // Drawing: frame / loop
}
type Member = { nodeId: NodeId; since: string; changeId: string }
```

**Division of labor between the two drawings (decided; it comes from Athena's design language, and I agree)**:

| Drawing | Meaning | Rule |
|---|---|---|
| **Frame** `frame` | A person is in only one frame — the group they belong to | Each teammate is in at most one circle with `shape: 'frame'` |
| **Loop** `loop` | Adds one more ability; add as many as you like | No limit. Beyond 3, only the nearest are drawn and the rest are tucked into the small colored dots at the bottom left of the card (Athena) |
| **Inherited circle** | Comes from the Mother | Solid line + lock + a very faint background. Drawn on the bottom layer. Its shape follows whether it is a frame or a loop |

**When the user drags another frame around someone who is already in a frame**: the kernel does not raise an error; it automatically turns it into a loop (`shape: 'loop'`) and explains in the change's plain-language note: “The illustration teammate is already in the ‘Make PPTs team’ frame, so this new circle was drawn as a loop.” (Athena: “Users never run into ‘not allowed’.”) This corresponds to one rule of the `domain.create` command.

**Circles are the hyperedges of the hypergraph**: `Domain.members` is many-to-many (the member list lives in the circle, and one teammate can appear in several circles' lists). The canvas engine's parent-child groups are used only to draw the one kind, “frame”.

**The captain is a circle**: `Domain{ id: '<sheetId>/captain', origin: { kind: 'derived', from: 'mother/lead' } }`, and every teammate is a member. It is a frame, and the **largest frame** in the blueprint — each teammate's “group they belong to” is, first of all, this one. The project's own frames are drawn inside it. This corresponds to the charter's line, “the project-management agent is also a domain that encloses all the project's members”.

**Three origins**: `own`, the project's own; `inherited`, an instance of one of the Mother's shared-ability circles, with `from` pointing to that circle in the Mother; `derived`, grown out of one of the Mother's circles. The ability itself (`gives`, the list of adjustable items) is defined by the Mother; `settings` is how this blueprint tunes it.

### 2.5 Notes `Annotation` (including pits)

```ts
type Anchor =
  | { kind: 'node'; id: NodeId } | { kind: 'edge'; id: EdgeId }
  | { kind: 'domain'; id: DomainId } | { kind: 'captain' }
type Annotation = {
  id: AnnotationId; sheetId: SheetId
  kind: 'note' | 'pit'           // note / pit
  anchor: Anchor
  text: string                   // What you wrote
  pit?: string; fix?: string     // When kind is 'pit': what was stepped in / how it was filled in
  author: 'user'; createdAt: string
  status: 'pending' | 'fixing' | 'done' | 'cancelled'         // note
        | 'open' | 'filled' | 'returned'                        // pit
  replies: Reply[]
  changes: ChangeId[]            // Which changes were made on the basis of this note (see before and after, undo)
  lessonId?: string              // The Lesson this pit corresponds to after being sent back to the Mother
}
type Reply = { by: NodeId | 'captain'; at: string; text: string; messageId?: string }
```

| Status | What the interface says |
|---|---|
| `pending` / `fixing` / `done` / `cancelled` | To review / Fixing / Fixed / Never mind |
| `open` / `filled` / `returned` | Stepped in / Filled in / Sent back to the Mother |

A note pinned to a line is seen by the people at both ends; one pinned to a circle is seen by the circle owner and everyone in the circle; one pinned to the captain is translated by the captain and sent to the people concerned.

### 2.6 Agreements `Contract`

This is the `contract` from 2.3. Every change keeps the old version (old versions live in the command stream's `changes`). Once it has been talked out, the agreement changes like this:

```
Before: { what: '资料', terms: [] }                                      // English: Before: { what: 'Material', terms: [] }
After: { what: '资料 + 新补的 3 张图', terms: ['交之前先写一页纸：最值得汇报的 3 件事，附原文在哪'] }   // English: After: { what: 'Material + 3 newly added images', terms: ['Before handing it over, write a one-page note: the 3 things most worth reporting, with where the original text is'] }
```

### 2.7 Cognition `CognitionEntry` (“what it understands right now”)

```ts
type CognitionEntry = {
  at: string; because: string     // “The leader cares more about B's risks”
  changed: string                 // “Risk comes first” — in the teammate's own words
  changeId: string
  scope: 'long-term' | 'this-run'
  undone?: boolean
}
```

The captain only sends update notices; each teammate changes its own understanding **itself** (when it calls `cognition_ack`, `changed` is in its own words) and then reports back.

### 2.8 The Mother `Mother`

The Mother is the blueprint with `id = 'mother'`. It **has no teammates and does no work**, and it is neither a page nor a row of the table of contents: opening page 01 of the collection shows the Pantheon team's own blueprint (`pantheon`), where the three circles are drawn, only projected to the interface without “Inherited” (ADR-017). It holds definitions only:

```ts
type MotherDomain = {             // The definition of a shared ability
  id: string                      // 'mother/llm' 'mother/canvas' 'mother/toolbox' 'mother/lead'
  name: string; gives: string
  adjustable: SettingSpec[]       // Parameters that can be adjusted after inheriting; the range is set here
  lockedGives: string             // The ability that cannot be changed (plain language): “Can think” “Lives on the blueprint”
  version: number
}
type SettingSpec = {
  key: string; label: string      // Plain language: “This month's spending limit” “The most rounds for talking it out”
  kind: 'number' | 'choice'
  unit?: string                   // “yuan” “round”
  min?: number; max?: number      // Range (the ceiling is set by the Mother)
  choices?: { value: string; label: string }[]   // “Smart” “Smarter”
  scope: 'sheet' | 'node'         // Whether this item is adjusted for the whole blueprint or for each teammate
}
type Lesson = {                   // Pitfalls and lessons that have been taken in
  id: string; pit: string; fix: string
  fromSheet: SheetId              // Which team it originally came from (a label only)
  adoptedAt: string; version: number
  usedBy: { sheetId: SheetId; how: string }[]
  deprecated?: boolean
}
type Skill = {                    // Skills shared through the Mother
  id: string; name: string; description: string
  source: 'host' | 'mother'       // Built into the workbench / the Mother's own
  version: string
}
type Rule = { id: string; text: string; version: number }   // Rules: the 5-round limit, plain language first…
```

**The Mother's shared-ability circles (decided in A10)**:

| Circle | What ability it gives | Adjustable (`adjustable`) | Not changeable |
|---|---|---|---|
| **Large-model management** `mother/llm` | Can think: which AI to use, how smart, the most rounds for talking it out, and keeping account of how much is spent | Each teammate's AI tier (`node` level); rounds for talking it out per piece of work (`node` level, with the ceiling set by the Mother); spending limit (`sheet` level) | Whether there is an AI at all; accounting; the kernel counts the rounds |
| **Canvas** `mother/canvas` | Lives on the blueprint: can be seen, can be clicked, receives notes, can be undone | (No adjustable items) | Whether it is on the blueprint at all |
| **Toolbox** `mother/toolbox` | Can work by hand: read files, write files, search the web, read web pages, use the workbench's built-in skills, deliver a file | Which teammates use which tools (`node` level, chosen from the Mother's tool list) | The tool list itself; safety isolation |

**The toolbox's first-version list (hard-coded)**:

| Ability | Logical name | Given to by default | What it maps to in the host |
|---|---|---|---|
| Read files | `fs.read` | All teammates | `dsh-tool-fs`'s read |
| Write files | `fs.write` | All teammates (within the team's working directory) | `dsh-tool-fs`'s write / edit |
| Search the web | `web.search` | Given only when the captain turns it on | `dsh-tool-web`'s web_search |
| Read a web page | `web.fetch` | Same as above | `dsh-tool-web`'s web_fetch |
| Use skills built into the workbench | `skill.use` | All teammates | `dsh-tool-skill` |
| Deliver a file | `file.deliver` | The endpoint teammate | `dsh-tool-present` |

**Deliberately left out of the first version**: running commands (bash / pwsh) — teammates work on behalf of people who do not code, and should not run arbitrary commands on their computer; sending messages to other services (A7); generating images (an A10 candidate; a project that needs it adds its own circle). The table mapping “logical name → the host's actual tool name” is maintained by the kernel; for what the host lacks, it is marked “missing” rather than raising an error (hypergraph §5, first row).
| **Leader** `mother/lead` | Leads the team: translating intent, assigning work, guarding the limits, arbitrating | The project captain specializes its own part | The rule “talking it out has a limit; past the limit, escalate” |

**What can be adjusted after inheriting** (decided in A10: “who gets it and how much” can be adjusted; “the ability itself” cannot be switched off):

- Can be adjusted: the items listed in `SettingSpec`, and only within the `min`–`max` / `choices` the Mother gives.
- Cannot be adjusted: whether the circle exists, `gives`, `lockedGives`, values outside the range.
- When the `domain.setSetting` command fails validation it returns `error: 'locked'`, in plain language: “The Mother set this, so it cannot be adjusted. To change it, talk to Pantheon.”

### 2.9 Talking it out `Negotiation` (the data; for how it runs, see negotiation-runtime)

```ts
type Negotiation = {
  id: NegotiationId; sheetId: SheetId
  about: { kind: 'edge' | 'node' | 'annotation'; id: string; label: string }
  parties: [NodeId, NodeId]; openedBy: NodeId
  topic: string
  rounds: Round[]; budget: number
  status: 'open' | 'agreed' | 'escalated' | 'decided' | 'cancelled' | 'suspended'
  outcome?: { kind: 'contract-change' | 'cognition-update' | 'external-question'; changeId?: string; questionId?: string }
}
type Round = { n: number; turns: Turn[]; at: string }
type Turn = { by: NodeId; text: string; messageId: string; at: string }
```

### 2.10 Tasks and locks: `Task` / `Lease` (added 2026-12-01, W87 item 1)

**Plain language:** when the captain assigns a task, the kernel first records what the task occupies — which teammate, which thing on the blueprint, whether it writes the folder everyone shares, whether it needs a live slot. Only when all of it is acquired is the task sent; otherwise it queues behind the earlier task, and the blueprint says “waiting for whom, in what position”. Normally everyone writes in their own folder, so dozens can work at once without collisions. Locks are recorded and released by the kernel, not by teammate discipline — the same rule as “the kernel counts the rounds”.

```ts
type TaskId = string
type Task = {
  id: TaskId; sheetId: SheetId
  by: NodeId                     // Who assigned it: the captain, or the user directly
  assignee: NodeId               // The teammate doing the work
  title: string                  // Plain language: “Redo page 3”
  edgeId?: EdgeId                // The line the finished work is handed back along
  writeScope: {                  // What this task occupies. Declared at assignment, never changed after
    facts: Anchor[]              //   Things to change on the blueprint: a line's contract, a note…
    workspace: 'own' | 'shared'  //   own = writes only its own folder; shared = writes the tree the whole team shares
  }
  delivery: 'waiting-lock' | 'delivered' | 'running' | 'done' | 'shelved'
  //   waiting-lock waiting for a lock (not sent yet) · delivered delivered (locks held, task delivered, nobody has started yet)
  //   running working · done finished (see outcome) · shelved set aside (the user let it do something else first)
  outcome?: 'handed-over' | 'stopped' | 'failed'   // Only present when done
  waitingFor?: { kind: Lease['kind']; holderName: string; position: number; since: string }
  leases: Lease[]                // The locks held right now. Empty while waiting-lock
  since: string; updatedAt: string
}
type Lease = {                   // One lock = one thing held by one task
  kind: 'teammate' | 'fact' | 'workspace' | 'capacity'
  //   teammate  this teammate's session — one task at a time per teammate
  //   fact      one thing on the blueprint (Anchor) — two tasks never change the same thing at once
  //   workspace the tree the whole team shares — one task at a time per blueprint writes on it
  //   capacity  live slots — the host caps how many teammates in one tree are live at once. The kernel does not know the cap (it is a host user setting; see rule 5)
  target: string                 // Opaque: session ID / the Anchor's JSON / 'shared' / 'capacity'
  taskId: TaskId; since: string
}
type TaskQueue = { waiting: TaskId[] }   // One queue per lock, first come first served. In memory; rebuilt from changes after restart
```

**The rules (seven, all implementable)**:

1. **Two kinds of thing, two kinds of lock, never mixed.** Facts on the blueprint (teammates, lines, circles, notes, contracts) live in the hypergraph, and **there is exactly one writer: the kernel** — one queue per blueprint, one change per command (ADR-007, persistence §8). This layer is not split into per-fact locks: split it, and two tasks could change one line and its hoarded work at once, forking the truth. The **files** teammates produce are not in the hypergraph; they live in each teammate's working directory. That is the layer that collides, and that is where locks go. The object of a lock is the **task**, not the kernel's writes.
2. **A task declares what it occupies at assignment; the kernel keeps the books and takes the locks.** `task_assign` carries `writeScope`; the default when undeclared is `facts: []`, `workspace: 'own'`. For a task that declares `facts` or `shared`, the kernel **takes the locks first and sends only when it has them all**: if it cannot, the task stays `waiting-lock` at the tail of that lock's queue. A teammate never receives a task it discovers is blocked only after starting; the “silently skipped, shown idle” that Pantheon itself hit last night cannot happen here — the kernel never lets it get that far.
3. **One queue per lock, first come first served, and the queue is visible.** A `waiting-lock` task carries `waitingFor`: which lock, who holds it, position, how long. The blueprint says “‘The illustration teammate’ is waiting for ‘Can research’ to finish that line, position 2”. The user can do three things: stop it, reassign it, let it do something else first (contracts §3.9).
4. **Everyone writes in their own place by default; the shared tree has exactly one writer.** Each teammate's `cwd` is its own folder (`<project>/members/<nodeId>/`). `workspace: 'own'` tasks never queue behind one another. For tasks that write the shared tree, one blueprint allows one at a time (the `workspace` lock), and that task merges what others hand over; the captain decides who, never a hard-coded name. This is exactly Pantheon's own solution from last night (one worktree per member, merging through pull requests), now written into the kernel.
5. **Live slots are a lock too — but the kernel does not count slots.** When the host's slots are full it **rejects instead of queueing** (`ACTIVATION_LIMIT_REACHED`). That limit is a host user setting (default 8; the user can change it in the workbench at any time and the change applies immediately), and the host has no public reader for it. So the kernel **neither remembers nor guesses “how many slots”**; it honours only the host's refusal: when waking a cold teammate (or giving birth to a new one) is refused by the host, that task turns `waiting-lock` (the `capacity` lock) and the blueprint says “The host's slots are full; waiting for someone to be put away”; when a teammate in the same tree is put away (the host reports `subagent/end`), it tries again, first come first served. If the adapter can read the limit one day, it may queue ahead of time, but the refusal remains the final judge. Slots are counted by teammates live right now; a cold teammate that has been put away does not hold one, and assigning to it again is a cold resume that takes a slot again. (Changed 2026-12-01, W119. It used to say “we configure 16” and “the kernel queues on its own when the slots are full”: 16 was a target, not a runtime fact; the kernel cannot read the limit, so it cannot queue ahead of time. See the evolution note in ADR-015)
6. **Locks are facts in the change stream.** Taking a lock, releasing one, reassigning — each records one `task.*` change (flow, not undoable, shown in the activity log). After a restart the kernel rebuilds every lock's holder and queue from `changes`; a task that holds a lock but was never marked finished is completed or marked `unknown` per persistence §5.2, shown honestly on the blueprint, never guessed.
7. **Locks are released on only four occasions, all by the kernel.** Completion (`hand_over` / `resolve_annotation` / the teammate reports done), stop, reassignment (the original teammate's lock is released and the new one re-queues), and a host report that this teammate failed or was let go. Teammates do not release locks themselves, just as they do not count rounds themselves.

**Locks never cross blueprints.** Blueprints never connect directly, and neither do locks: the shared tree belongs to each blueprint. The Mother is only a definition table, with no working directory and no locks.

**The kernel sets this rule and enforces it itself.** The “one writer per directory” Pantheon hit last night is a workbench (DS Bot) rule; the product kernel does not depend on DS Bot (ADR-002), the host will not block for us, so the kernel must take the locks itself. It does not rely on the host's session lock either: a second task for the same teammate queues in the kernel behind the `teammate` lock instead of waiting on the host's side.

---

## 3. Relations at a glance

```
Sheet 1──n Node            Sheet 1──1 captain        Sheet 1──n Edge
Sheet 1──n Role            Role 1──n Node (instances)
Sheet 1──n Domain          Domain n──n Node (the member list lives in Domain.members; at most 1 frame-type circle per teammate)
Sheet 1──n Annotation      Annotation n──1 Anchor
Sheet 1──n Negotiation     Sheet 1──n Pit (= Annotation kind: pit)
Sheet 1──n Task             Task 1──n Lease (one lock is held by exactly one task at a time)
Mother 1──n MotherDomain   Sheet(inherited/derived) n──1 MotherDomain
Mother 1──n Lesson         Mother 1──n Skill
Sheet ×──× Sheet           No blueprint has any direct connection to another (guaranteed by validation)
```

The last line is a hard constraint: no field of any blueprint may point to another blueprint (other than the Mother).

---

## 4. How it lands on DSH (each row names the ready-made part it uses)

| What is in the hypergraph | Ready-made DSH part | How they line up |
|---|---|---|
| Teammate `Node` | `dsh-agent`: one Agent, one persistent session | `node.sessionId = agent.id` |
| One team's tree | `dsh-subagent` + `dsh-subagent-spawn-in-process` | The captain is the root `lead`; `ctx.subagents.startActivation({ provider: 'spawn', parent, name, prompt })` dispatches teammates |
| A circle's ability | `dsh-agent`'s `agent.ctx` + `dsh-tools` | Listen for `agent/created` and register on `agent.ctx` by `Domain.members`: `tools.restrict`, `systemPrompt.section` |
| Can think | `dsh-agent`'s `agent.model.select` | Called after the circle owner decides the tier |
| What teammates say | DSH session log (native) | `ctx.subagents.sendMessage(sender, targetId, content)` |
| Note → teammate | DSH's `UserMessage` | `agent.followup(msg)`, with `[批注 #A]` at the start of the text |
| Needs you | `dsh-user-questions` | `ctx.userQuestions.ask()`, sent only from the captain (the tree root) |
| How much was spent | `dsh-token-meter` | Tokens are counted by replaying the session log |
| The toolbox circle's skills | `dsh-skill` / `dsh-tool-skill` | The Mother's `Skill.source: 'host'` means built into the workbench |
| Files | `dsh-client-file-upload` / `dsh-attachment-local` | When the user hands material to a teammate, it goes through the workbench's attachments |
| A teammate's working directory | `dsh-subagent`'s `startActivation({ cwd })` | At birth each teammate's `cwd` points to its own folder; assigning a shared-tree task does not change `cwd` — the `workspace` lock guarantees one task at a time |
| A teammate's inbox | `dsh-agent`'s `agent/inbox/inserted` / `claimed` events | The kernel derives “how many reports this captain has not read” from them (used by the Mother's supervision, negotiation-runtime 3.9) |

---

## 5. Hard constraints from DSH (learned by reading the source)

| Constraint | Source | How we get around it |
|---|---|---|
| If the allow list of `tools.restrict` contains an unknown tool name → the whole thing throws | `dsh-tools/src/index.ts:179` | Map logical tool names → actual names; for missing ones, no error — mark “this host does not have this ability” |
| `startActivation` needs a live parent | `dsh-subagent/src/index.ts:275` | The captain is born first as an empty shell (ADR-010) |
| Subagents cannot ask the user | `dsh-user-questions/README.md` | Every `ask_user` is sent from the captain (ADR-009) |
| A subagent's approval is pinned to `never`, and its permissions are fixed at birth | `dsh-subagent/src/child-agent.ts` | Give teammates a tool allowlist of safe tools only |
| `sendMessage` works only within the same tree | `dsh-subagent/src/index.ts:368` | Blueprints do not talk by message; they go through the Mother's data |
| Do not append custom events to the session log | `practices.md` Stability 6 | Everything sent to teammates is a standard `UserMessage` |
| Depth defaults to 1, live slots to 8; **both are host user settings** (`.volatile()`): the user can change them in the workbench at any time, and user values override what the bundle configures. The host reads the slot limit afresh before every new or cold-resumed activation. Slots have no public reader; depth does (`resolveMaxDepth()`) | `dsh-subagent/src/index.ts:186–198, 239`, `manager.ts:337`; README “Delegation settings”, “Activation capacity” | **The bundle configures neither and uses the host defaults** (depth 1, 8 live slots per tree; decided by Hestia, 2026-12-01): the kernel only ever uses depth 1 — the captain is the tree root and teammates are its direct children — and since the kernel calls the service directly and passes no request depth, that setting governs the host's “delegation tools” and never reaches the kernel (`manager.ts:337`). The kernel does not remember slots; it honours only the host's refusal (next row); when there are more teammates than slots the tasks queue, and anyone who wants more room adjusts it themselves on the host's “Plugins → Subagent” page. Reasons in the evolution note of ADR-015 |
| Live slots full means **reject, not queue** (`ACTIVATION_LIMIT_REACHED`) | `dsh-subagent/README.md`, “Activation capacity” | The kernel does not block ahead of time, and cannot: only a task refused by the host joins the `capacity` lock's queue (§2.10 rule 5), and is sent when a slot frees up |
| One write task per directory at a time; later ones are skipped and shown idle | Workbench DS Bot `coordination-db.js` (`hasWorkspaceWriteConflict`), `dsh-adapter.js:822`; **not a DSH core rule** | The kernel does not depend on DS Bot and sets the rule itself: each teammate uses its own `cwd`; one `shared` task at a time on the shared tree (§2.10) |

---

## 6. Not in the first version, but with room left for it

| Not doing (decided) | Room left |
|---|---|
| Users drawing circles themselves (A6) | `Domain.origin.kind: 'own'` and the `domain.create` command are already defined; the first-version interface does not show a “draw a circle” button |
| Connecting other services (A7) | `Domain` can grow a “can send messages / can fetch material” circle, with `origin: inherited` |
| A version that needs no installation (A2) | The hypergraph does not depend on “where it runs”; changing the shell only changes the channel implementation |
| Working on a schedule | `Sheet` has no schedule field; add `triggers` later, going through the same command stream |
| Several people editing together | `Annotation.author` is only `'user'` for now; later extend it to `{ kind: 'user', id }` |
| Collection search / folders | The first version has a few to a few dozen blueprints, and search is done in the interface; `Sheet.order` already exists |

---

## 7. Checklist for Atlas

- [ ] Every schema uses zod; derived fields such as `state`, `summary`, and `live` are clearly marked “computed at read time”
- [ ] Created the first time the Mother starts: `sheets['mother']` + four `MotherDomain`s + an empty `lessons` + `skills` scanned once from the host
- [ ] Validation: every reference points to an element within the same blueprint; the Mother is the exception; zero direct connections between blueprints
- [ ] Validation: each teammate is in at most one circle with `shape: 'frame'` (the captain's frame counts as one — which is why the project's own frame is drawn **inside** the captain's frame; the teammate's “group they belong to” is the project frame, and the captain's frame wraps around the outside)
- [ ] `domain.create`: if the new frame encloses a teammate who is already in a frame → automatically `shape: 'loop'`, explained in the change's plain-language note
- [ ] `domain.setSetting`: validate that the key is in `adjustable` and the value is within range; inherited circles have `locked: true`
- [ ] `Node.state` is written only by the projection
- [ ] `task_assign` validates `writeScope`: every entry in `facts` is on this blueprint; `shared` is allowed only when this blueprint has a shared directory
- [ ] Take the locks before sending a task: if they cannot all be had → `waiting-lock`, nothing is sent to the host
- [ ] Each lock has exactly one holder at a time; locks are released only on completion, stop, reassignment and failure, by the kernel
- [ ] After a restart, rebuild locks and queues from `changes`; mark anything indistinguishable `unknown`, never guess
- [ ] At birth a teammate's `cwd` is its own folder; `workspace: 'own'` tasks never queue behind one another
