# Pantheon DSH plugin — identity card

> 简体中文：[README.md](README.md). The Chinese version is authoritative.

This is Pantheon's plugin package for the DeepSeek Harness.

**Its host half is coming alive.** The package now carries real feature code: `host.js` bundles the kernel and the DSH adapter, opens the `/api/pantheon/*` channel (reads, commands, a push stream), stores teams in the host's storage domain, and imports the team named in its configuration at startup. See the [scaffold note](../SCAFFOLD.en.md) one level up.

**Not installable yet.** It has been verified only from a local directory: an isolated test host on a development machine, installed from a local path, wired to a non-networking test AI, and driven through the full sheet/conversation/annotation/disconnect-reconnect flow. The client half (`dsh.client`) is being built by Iris in parallel; until both halves meet and a real AI is configured, nothing is published. What activates after installation — the channel and the kernel — genuinely runs, so this declaration is true, not a bluff.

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
| UI | No canvas yet; talk to it over HTTP | Works out of the box once Iris's canvas merges |
