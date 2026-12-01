# Pantheon project status

**English** | [简体中文（权威）](status.md)

Pantheon has yet to publish an installable release, a public installation guide, or a plugin index. Developers can try a build from a local checkout. The interface and backend both have working code, and work to connect them is underway. [Plugin package notes](../packages/dsh-plugin/README.en.md)

“Done” means the work has landed on the repository's main branch. “Design walkthrough” means the design is documented. “Passed in testing” means it ran in a preview or test setup. “Verified in practice” applies to checks or experiments that ran within the scope stated in the row. For the conditions the full plugin must meet, see the [0.1.0 acceptance checklist](first-release.en.md).

## Done

| Work | What has been verified | Evidence |
|---|---|---|
| Three design documents in the repository | **Design walkthrough.** They describe how teams are put together, how teammates talk things out, and how the interface and backend exchange information. | [Teams](architecture/hypergraph-model.en.md) · [Talking things out](architecture/negotiation-runtime.en.md) · [Interface and backend](architecture/contracts.en.md) |
| Open-source repository and automated checks | **Verified in practice (repository checks).** The repository is public. GitHub automatically checks the Chinese and English documents and their links, and runs backend tests. | [Repository](https://github.com/LuckyZ10/pantheon) · [Automated check history](https://github.com/LuckyZ10/pantheon/actions/workflows/ci.yml) |
| Interface for the Pantheon blueprint | **Passed in testing.** A preview with a simulated backend exercised opening the blueprint, talking to a teammate, leaving a note, and disconnecting and reconnecting a line. All 44 checks passed in each theme, light and dark. | [Interface PR #1](https://github.com/LuckyZ10/pantheon/pull/1) · [Interface check script](../packages/dsh-plugin/scripts/verify.mjs) |
| Backend foundation | **Passed in testing.** A build installed from a local directory in a separate DeepSeek Harness test setup exercised reading a blueprint, conversation, notes, and disconnecting and reconnecting a line with a test AI. | [Backend PR #2](https://github.com/LuckyZ10/pantheon/pull/2) · [Verification notes](../packages/SCAFFOLD.en.md) |
| Passing messages while teammates talk things out | **Passed in testing.** Tests cover relaying messages, counting rounds, handing the matter to the captain at the limit, and recording decisions on the line. | [Message relay PR #3](https://github.com/LuckyZ10/pantheon/pull/3) · [Stop behavior fix #7](https://github.com/LuckyZ10/pantheon/pull/7) |
| Clarifying how the interface and backend work together | **Design walkthrough.** The revisions specify who receives a note, who answers when a circle has no owner, and how the two sides check which version each is using. | [Corrections PR #5](https://github.com/LuckyZ10/pantheon/pull/5) · [Revised agreement](architecture/contracts.en.md) |
| Backend for assigning and queuing work and tracking captain workload | **Passed in testing.** Tests cover queuing conflicting work, picking up after a restart, and notifying the Mother's captain when a team captain is overloaded. | [Queuing #9](https://github.com/LuckyZ10/pantheon/pull/9) · [Task actions #11](https://github.com/LuckyZ10/pantheon/pull/11) · [Restart #12](https://github.com/LuckyZ10/pantheon/pull/12) · [Captain workload #17](https://github.com/LuckyZ10/pantheon/pull/17) |
| Retrieving what teammates said from conversation records | **Verified in practice (message retrieval experiment).** Teammate replies were checked against 17 real conversations. | [Experiment report #4](validate/experiments-report.en.md) |
| Sending live updates to the interface | **Verified in practice (local update experiment).** The local experiment received a stream of updates. Receiving the first Pantheon update in a real desktop session still needs verification. | [Experiment report #4](validate/experiments-report.en.md) |

## Underway

| Work | What has been verified | Evidence |
|---|---|---|
| Connecting the blueprint interface to the real backend | **Full run pending.** The interface and backend have separate test results. Once connected, they still need a walkthrough from the blueprint in a real DeepSeek Harness session. | [Interface PR #1](https://github.com/LuckyZ10/pantheon/pull/1) · [Integration agreement](architecture/contracts.en.md) |
| Moving Pantheon's seven teammates into the plugin | **Full run pending.** The backend test moved a demo team. All seven Pantheon teammates still need to run together using their own profiles. | [Backend verification notes](../packages/SCAFFOLD.en.md) · [Migration acceptance check](first-release.en.md) |

## Has yet to begin

| Work | What has been verified | Evidence |
|---|---|---|
| First installable release for users | **Full run pending.** The available build is for local testing. The first public release needs to pass both installation and a real walkthrough from the blueprint. | [Plugin package notes](../packages/dsh-plugin/README.en.md) · [0.1.0 acceptance checklist](first-release.en.md) |

For planned work, see the [roadmap](../ROADMAP.en.md).
