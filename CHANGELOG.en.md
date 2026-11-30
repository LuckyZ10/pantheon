# Changelog

**English** | [简体中文](CHANGELOG.md)

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository skeleton: bilingual front page and community files, code of conduct, contributing guide, security policy.
- Automated checks (`scripts/check-repo.mjs`, wired to CI): bilingual file pairing, JSON validity, package manifest fields, changelog format, relative links, placeholder reminders.
- `packages/dsh-plugin/` plugin package skeleton: identity only, nothing installable yet.
- `packages/dsh-plugin/` UI shell: the catalog opens the "Pantheon" sheet — seven teammate cards, three inherited domains, the captain's frame and the edges; click a card to talk to it, pin annotations, disconnect/reconnect edges, and watch statuses follow pushes. Runs on an in-memory fake client; when the real backend lands, only the `PantheonClient` implementation changes. React Flow is bundled privately; styles use only host theme tokens.

[Unreleased]: ../../compare/HEAD
