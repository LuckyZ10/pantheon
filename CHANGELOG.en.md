# Changelog

**English** | [简体中文](CHANGELOG.md)

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository skeleton: bilingual front page and community files, code of conduct, contributing guide, security policy.
- Automated checks (`scripts/check-repo.mjs`, wired to CI): bilingual file pairing, JSON validity, package manifest fields, changelog format, relative links, placeholder reminders.
- `packages/dsh-plugin/` plugin package skeleton: identity only, nothing installable yet.
- Three backend packages plus the plugin's host half (`feat/kernel-and-channel`): `packages/contract` (the front-back contract and the real `PantheonClient`), `packages/core` (the kernel: change stream, undo, plain-language projection), `packages/dsh-adapter` (the DSH adapter), and `packages/dsh-plugin`'s host entry with the `/api/pantheon/*` channel. Shipped with tests and verified end-to-end on an isolated real DSH host; restore-to-moment and other commands are not implemented yet. See `packages/SCAFFOLD.en.md`.
- `packages/dsh-plugin/` UI shell: the catalog opens the "Pantheon" sheet — seven teammate cards, three inherited domains, the captain's frame and the edges; click a card to talk to it, pin annotations, disconnect/reconnect edges, and watch statuses follow pushes. Runs on an in-memory fake client; when the real backend lands, only the `PantheonClient` implementation changes. React Flow is bundled privately; styles use only host theme tokens.
- Negotiation relay, arbitration, and undoable write-backs (`feat/kernel-and-channel`, PR #3): the kernel counts rounds, stops forwarding at the budget and escalates to the captain; the user can grant rounds, interject, or pause; captain and user decisions are written back to the edge contract and are undoable. Tools: `raise_issue` / `agree` / `negotiation_status` / `decide_negotiation`. See `docs/architecture/adr/ADR-014-批注回显与接口版本.en.md`.
- Contract errata and API versioning (`docs/architecture`, PR #5): `contracts.md` migrated in as a bilingual pair; §12.4–12.6 decided — per-conversation annotation echo, the Mother's captain answers when a domain has no owner, and the channel carries an interface version (HTTP response headers plus `apiVersion` on every push; mismatches stop and report instead of guessing).
- Task locks and delivery states, Mother supervision of captains (`docs/architecture`, PR #6): locks belong to tasks, not to the kernel's writes; a task has four real states (waiting-lock / delivered / running / done), and "waiting for a lock" is never drawn as "idle"; the Mother supervises captains — the kernel keeps three numbers (unread reports, open delegations, silence) and reports automatically past thresholds. `hypergraph-model` and `negotiation-runtime` migrated in as bilingual pairs; evolution notes for ADR-003/007/009; new ADR-015/016.
- `docs/validate/`: verification report for the two prerequisite experiments (negotiation utterance capture ADR-006 ☆, desktop SSE ☆), all real-machine evidence, reproducible.

[Unreleased]: ../../compare/HEAD
