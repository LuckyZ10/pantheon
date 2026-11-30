# Changelog

**English** | [简体中文](CHANGELOG.md)

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository skeleton: bilingual front page and community files, code of conduct, contributing guide, security policy.
- Automated checks (`scripts/check-repo.mjs`, wired to CI): bilingual file pairing, JSON validity, package manifest fields, changelog format, relative links, placeholder reminders.
- `packages/dsh-plugin/` plugin package skeleton: identity only, nothing installable yet.
- Three backend packages plus the plugin's host half (`feat/kernel-and-channel`): `packages/contract` (the front-back contract and the real `PantheonClient`), `packages/core` (the kernel: change stream, undo, plain-language projection), `packages/dsh-adapter` (the DSH adapter), and `packages/dsh-plugin`'s host entry with the `/api/pantheon/*` channel. Shipped with tests and verified end-to-end on an isolated real DSH host; the negotiation relay, restore-to-moment, and other commands are not implemented yet. See `packages/SCAFFOLD.en.md`.

[Unreleased]: ../../compare/HEAD
