# Pantheon DSH plugin — identity card

> 简体中文：[README.md](README.md). The Chinese version is authoritative.

This is Pantheon's plugin package for the DeepSeek Harness.

**Its host half is coming alive.** The package now carries real feature code: `host.js` bundles the kernel and the DSH adapter, opens the `/api/pantheon/*` channel (reads, commands, a push stream), stores teams in the host's storage domain, and imports the team named in its configuration at startup. See the [scaffold note](../SCAFFOLD.en.md) one level up.

**Installation currently uses a local checkout.** The UI connects to the real backend (PR #28). An isolated test host with an offline mock AI covered sheets, conversations, annotations, and disconnecting and reconnecting edges. A separate isolated-host test verified one exchange with a test teammate using a real model and retrieved the same history after closing and reopening the conversation. The production workbench and captain behavior still await verification.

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
| UI | The catalog, sheets, conversation panel, annotations, and edge reconnection use `/api/pantheon/*` (PR #28). An isolated-host test verified one exchange with a test teammate using a real model | Verify the production workbench and captain behavior |
