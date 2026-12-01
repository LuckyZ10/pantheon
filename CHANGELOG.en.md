# Changelog

**English** | [简体中文](CHANGELOG.md)

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository skeleton: bilingual front page and community files, code of conduct, contributing guide, security policy.
- Automated checks (`scripts/check-repo.mjs`, wired to CI): bilingual file pairing, JSON validity, package manifest fields, changelog format, relative links, placeholder reminders.
- Automated checks now run kernel/contract tests and the typecheck (PR #10): every change runs the `packages/core` and `packages/contract` tests in a clean environment (Linux, Node 24), then typechecks the source of all four packages — previously these only ran on developers' machines.
- Contributing guide gains the branch rule (around PR #10): branch from the latest `main`; once a pull request is merged its branch is sealed, and pushing more commits to a merged branch triggers no checks and no review.
- `packages/dsh-plugin/` plugin package skeleton: identity only, nothing installable yet.
- Three backend packages plus the plugin's host half (`feat/kernel-and-channel`): `packages/contract` (the front-back contract and the real `PantheonClient`), `packages/core` (the kernel: change stream, undo, plain-language projection), `packages/dsh-adapter` (the DSH adapter), and `packages/dsh-plugin`'s host entry with the `/api/pantheon/*` channel. Shipped with tests and verified end-to-end on an isolated real DSH host; restore-to-moment and other commands are not implemented yet. See `packages/SCAFFOLD.en.md`.
- `packages/dsh-plugin/` UI shell: the catalog opens the "Pantheon" sheet — seven teammate cards, three inherited domains, the captain's frame and the edges; click a card to talk to it, pin annotations, disconnect/reconnect edges, and watch statuses follow pushes. Runs on an in-memory fake client; when the real backend lands, only the `PantheonClient` implementation changes. React Flow is bundled privately; styles use only host theme tokens.
- Negotiation relay, arbitration, and undoable write-backs (`feat/kernel-and-channel`, PR #3): the kernel counts rounds, stops forwarding at the budget and escalates to the captain; the user can grant rounds, interject, or pause; captain and user decisions are written back to the edge contract and are undoable. Tools: `raise_issue` / `agree` / `negotiation_status` / `decide_negotiation`. See `docs/architecture/adr/ADR-014-批注回显与接口版本.en.md`.
- Contract errata and API versioning (`docs/architecture`, PR #5): `contracts.md` migrated in as a bilingual pair; §12.4–12.6 decided — per-conversation annotation echo, the Mother's captain answers when a domain has no owner, and the channel carries an interface version (HTTP response headers plus `apiVersion` on every push; mismatches stop and report instead of guessing).
- Task locks and delivery states, Mother supervision of captains (`docs/architecture`, PR #6): locks belong to tasks, not to the kernel's writes; a task has four real states (waiting-lock / delivered / running / done), and "waiting for a lock" is never drawn as "idle"; the Mother supervises captains — the kernel keeps three numbers (unread reports, open delegations, silence) and reports automatically past thresholds. `hypergraph-model` and `negotiation-runtime` migrated in as bilingual pairs; evolution notes for ADR-003/007/009; new ADR-015/016.
- `docs/validate/`: verification report for the two prerequisite experiments (negotiation utterance capture ADR-006 ☆, desktop SSE ☆), all real-machine evidence, reproducible.
- Tasks and locks (W87, PR #8, #9): the contract gains `TaskView`/`LockView`, four `task.*` commands and the `waiting-lock` state (`NodeView.tasks` and `SheetView.locks` are required, so a missing projection fails validation on the spot); the kernel's `locks.ts` pure logic — all-or-nothing acquisition (no deadlock), one queue per lock, first come first served; `assignTask` acquires locks before delivering the task slip (delivered only when the host confirms receipt); four lock-release occasions (done / stopped / reassigned / failed) with the queue head picking up automatically; the `tasks` table joins storage and projection.
- The four user actions on a task (W87, PR #11): kernel implementation of `task.stop`, `task.reassign`, `task.shelve` and `task.resume`. The boundaries follow the contract strictly and are never quietly turned into a different action: reassigning a shelved task points to "resume", shelving a delivered task points to "stop", and a finished task always refuses. After a stop releases its locks the next waiting task picks up automatically, and the captain is told whenever the user touches a task.
- Rebuilding locks and queues from the change stream after a restart (W87, PR #12): a task that crashed between "marked delivered" and "task slip confirmed sent" is sent again on restart rather than guessed about — a duplicated task slip at worst shows the teammate the same task twice, whereas holding a lock while nobody knows there is work is what actually stalls a team. If the resend still cannot reach the teammate the task is marked failed, its locks released, the failure logged, and the next waiting task picks up. Two tasks both claiming the same lock is data corruption: reported, never auto-repaired.

### Fixed

- Race between a negotiation reply and a user pause (PR #7): reply validation (is the negotiation still open, whose turn) and recording now happen inside the sheet's queue; a late reply is dropped without changing state, with a line left in the activity log — it no longer overwrites the pause with its pre-queue view. Also fixed forwards that carried only a node id without the record, which were silently skipped.
- The seven `task.*` change kinds were not classified as flow changes (activity-log only, not undoable) and were treated as undoable major changes (PR #11) — a "stop" must never be undone into "never stopped". They are now classified, with a single rule covering every `task.*` kind in the activity log.

[Unreleased]: ../../compare/HEAD
