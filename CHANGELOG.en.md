# Changelog

**English** | [简体中文](CHANGELOG.md)

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository skeleton: bilingual front page and community files, code of conduct, contributing guide, security policy.
- Automated checks (`scripts/check-repo.mjs`, wired to CI): bilingual file pairing, JSON validity, package manifest fields, changelog format, relative links, placeholder reminders.
- `packages/dsh-plugin/` plugin package skeleton: identity only, nothing installable yet.
- Contract errata and API versioning (`docs/architecture`, PR #5): `contracts.md` migrated in as a bilingual pair; §12.4–12.6 decided — per-conversation annotation echo, the Mother's captain answers when a domain has no owner, and the channel carries an interface version (HTTP response headers plus `apiVersion` on every push; mismatches stop and report instead of guessing).
- `docs/validate/`: verification report for the two prerequisite experiments (negotiation utterance capture ADR-006 ☆, desktop SSE ☆), all real-machine evidence, reproducible.

[Unreleased]: ../../compare/HEAD
