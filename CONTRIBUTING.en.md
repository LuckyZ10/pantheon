# Contributing to Pantheon

Thank you for wanting to help. This guide explains how; please read the [Code of Conduct](CODE_OF_CONDUCT.en.md) before you start.

> **简体中文**：见 [CONTRIBUTING.md](CONTRIBUTING.md)。中文版为准，本文件是它的翻译。When the two disagree, the Chinese version wins.

## What helps right now

**There is no installable release for users yet**, so the lowest-barrier — and most valuable — contributions today are not code:

1. **Challenge the words.** The front page and the manifesto are written for people who do not code. If anything is hard to read, vague, or smells like jargon, [open an issue](https://github.com/LuckyZ10/pantheon/issues/new/choose), quote the sentence, and say where you got stuck.
2. **Share ideas.** What you would want it to do, where you would use it — pick the feature template. Describe the outcome you want; how to build it is not your burden.
3. **Translations and typos.** Every document exists in Chinese and English, paired; the Chinese version is authoritative. If the two disagree, file a docs issue.
4. **Questions.** Please use [Discussions](https://github.com/LuckyZ10/pantheon/discussions), not issues.

For how far the project has got, see the [project status](docs/status.en.md); for what the first release must pass, see the [0.1.0 acceptance checklist](docs/first-release.en.md).

## Submitting code

- For each package's development setup, see the [plugin package notes](packages/dsh-plugin/README.en.md); automated checks run the repository checks, three test suites, and the typecheck on every change.
- Running the tests and the typecheck locally needs Node 24 or newer (the automated checks use 24 too); on Node 22 or older the test command exits with an error as soon as it starts.
- All changes go through pull requests; one pull request does one thing.
- Branch from the latest `main`; once a pull request is merged, that branch is sealed — start follow-up work on a new branch from `main`. Commits pushed to an already-merged branch trigger no checks and no review.
- Commit messages use prefixes: `feat:` for features, `fix:` for fixes, `docs:` for documentation, `chore:` for chores. The body may be in Chinese or English.
- Commits made on behalf of the Pantheon team end their body with one line: `由万神殿团队的〈名字〉提交 / Committed by 〈name〉 of the Pantheon team`. The repository owner's own commits do not need it.
- After changing any file under `packages/core`, `packages/contract`, or `packages/dsh-adapter`, run `npm run build:host` inside `packages/dsh-plugin` before you commit; if the rebuilt `host.js` differs, include it in the same pull request (it is bundled from those three packages and falls out of step with them otherwise; the automated checks rebuild it and compare, and fail on any difference).

## Bilingual rules

- Reader-facing documents are paired: `X.md` (Chinese, authoritative) + `X.en.md` (English), side by side in the same directory.
- **Front-page exception**: facing international visitors, `README.md` is English and `README.zh.md` is Chinese (the authoritative version).
- Exemptions: `LICENSE` and templates under `.github/` are not paired — the former is an English original of a third-party standard text; the latter carry both languages in one file.
- Change one, change the other in the same commit. Chinese first, English follows.
- Product words follow the [glossary](docs/glossary.en.md); register a new word before using it.
- Files that the plugin itself reads follow the DeepSeek Harness naming conventions (locale files, detail pages), not this repository's pairing rule.

## Before you submit

```
node scripts/check-repo.mjs
```

It checks bilingual pairing, JSON, package manifest fields, changelog format, and relative links. Green before you commit; placeholder reminders do not block, but know which placeholders you left.

## Code of Conduct

Everyone taking part — issues, discussions, code, docs — is bound by the [Code of Conduct](CODE_OF_CONDUCT.en.md).
