# Pantheon DSH plugin — identity card

> 简体中文：[README.md](README.md). The Chinese version is authoritative.

This is Pantheon's plugin package for the DeepSeek Harness.

**It is not a plugin yet.** The package holds one identity card (`package.json`): a name, a version, a description. There is no feature code, no install manifest; it cannot be installed, and it would install nothing.

Why it does not carry more today: a DeepSeek Harness bundle is "a package whose `package.json` declares `dsh.bundle.patch`"; without that declaration a package installs as an ordinary dependency and activates nothing. An empty declaration would show "installed" in the Plugins page while doing nothing — that would be dishonest. So the declaration waits until there is something real to activate.

What it waits for: the kernel design (how teams, blueprints, and talking things out are stored and driven) is being finished first; the first line of feature code starts after that. Then this package gains: `dsh.bundle.patch`, `engines.dsh`, the Host and Client entry points, locale files, an icon.

| | Today | Later |
|---|---|---|
| Installable | No | When the first installable release ships |
| `private` | `true` (npm refuses to publish it) | Removed before publishing |
| Version | `0.0.0` (placeholder) | Semantic versioning, see the repository [changelog](../../CHANGELOG.en.md) |

To learn what Pantheon is, read the repository [front page](../../README.md).
