# Pantheon DSH plugin — identity card

> 简体中文：[README.md](README.md). The Chinese version is authoritative.

This is Pantheon's plugin package for the DeepSeek Harness.

**Its host half is coming alive.** The package now carries real feature code: `host.js` bundles the kernel and the DSH adapter, opens the `/api/pantheon/*` channel (reads, commands, a push stream), stores teams in the host's storage domain, and imports the team named in its configuration at startup. See the [scaffold note](../SCAFFOLD.en.md) one level up.

**Not installable yet.** It has been verified only from a local directory: an isolated test host on a development machine, installed from a local path, wired to a non-networking test AI, and driven through the full sheet/conversation/annotation/disconnect-reconnect flow. The client half (`dsh.client`) is now wired to the real backend (PR #28); but every reply in that verification was a fixed response from the test AI, and conversations with real teammates have not been verified yet — nothing is published before that step passes. What activates after installation — the channel and the kernel — genuinely runs, so this declaration is true, not a bluff.

Installing from a local directory (for adventurous developers):

```bash
git clone https://github.com/LuckyZ10/pantheon.git
cd pantheon/packages/dsh-plugin && node scripts/build-host.mjs
dsh plugin --profile <your-profile> add <absolute path to this directory>
```

| | Today | Later |
|---|---|---|
| Installable | Local directory only | Market index when the first installable release ships |
| `private` | `true` (npm refuses to publish it) | Removed before publishing |
| Version | `0.0.0` (placeholder) | Semantic versioning, see the repository [changelog](../../CHANGELOG.en.md) |
| UI | Canvas is wired to the real backend (`/api/pantheon/*`, PR #28): the catalog, sheets, conversation panel, annotations and disconnect/reconnect all go through the real channel. Conversation tests in an isolated host used an offline mock AI; conversations with real teammates have not been verified yet | To be written here once real-teammate conversations pass verification |
