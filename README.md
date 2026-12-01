# Pantheon

**English** | [简体中文](README.zh.md)

> Let people who do not code build software of their own.

A platform that builds software out of a web of agents, shipped as an open-source plugin for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

Once installed into the DeepSeek Harness (a workbench for developers), it gives you a **canvas**: describe what you want in plain words, and it incubates a team for you — a web of AI helpers, each handling one thing, working together to build a piece of software that runs. When the team is built, it stays; when something does not work, they talk it out.

> The Chinese version ([README.zh.md](README.zh.md)) is authoritative. / 本文以中文为准。

**Status: under development; there is nothing to install yet.** The first installable release is being prepared, and we will explain how to install it here before it ships. To follow progress, click **Watch**, or read the [changelog](CHANGELOG.en.md).

## Manifesto

We want people who do not code to be able to build software of their own. To get there, we believe the following eight things.

### 1. Software is no longer cold

> 它不同于当前的软件，是由 agent 和软件共同运维的，不再是冰冷的软件。
>
> (It is different from today's software: it is run and maintained by agents and software together. It is no longer cold software.)

Today's software is like a machine: the way it is on the day it is built is the way it stays, and when it breaks, someone has to fix it.

The software we build is like a team. After it is built, the team stays. Every teammate keeps looking after its own piece. You talk to it, and it understands. When your idea changes, its understanding changes with it.

The agents in this quote are the teammates below: AI helpers, each handling one thing.

### 2. Software is a living blueprint

Every piece of software is drawn on a blueprint: the teammates, and the lines between them. Connect the teammates, and you have a piece of software.

The blueprint is alive: every teammate on it is really working.

You build software by looking at the blueprint: look; where something is wrong, write a note on the teammate in charge of that part; it goes and changes it; you look again. Round and round.

You can change the blueprint itself: add a teammate, let one go, or disconnect a line for now and reconnect it any time. At any time, you can open any teammate and talk to it directly.

### 3. When something does not work, they talk it out

The blueprint holds your intent, not a program written in stone. When a step does not work, the teammates involved talk it out among themselves: one proposes a way, another answers with one. There is a limit to how long they talk; it never goes on forever. When the limit is reached, they ask you.

### 4. We are a team that builds teams

We are not tied to any one project. Every time a project starts, we incubate a team of its own for it: find out what you want, decide which teammates it needs and how they connect, and bring them into being one by one. Then we step into the background, and from then on you talk directly with the team.

### 5. One blueprint, one team

As projects multiply, the blueprints are gathered into one collection. One blueprint is one team. Whichever blueprint you turn to, that is the team you are with. However many teammates there are, it never gets messy: to find someone, turn to the blueprint first.

### 6. Everything goes through the Mother

Pantheon itself is the Mother. Downward is inheritance: when a blueprint is born, it inherits the shared abilities of the Mother. Upward is the flow back: the pitfalls a team has hit and the lessons it has learned, with the project details removed, flow back to the Mother. Projects do not connect to one another directly. That way it is logical, and it does not get messy.

### 7. We build ourselves with our own philosophy

We use this approach on ourselves first. The team building Pantheon is itself such a blueprint: a network of teammates who talk things out when something does not work. The team is the product's first user, and its first test case.

### 8. If you can borrow it, do not build it

When someone else has already built something and keeps it up, use it, and update along with them. We build only the small piece nobody else has built. We borrow from others, and we give our own back.

---

Chinese version is authoritative / 本文以中文为准

## Status

Pantheon has not published an installable release for users yet. The kernel, the blueprint interface, the negotiation relay, task assignment and queuing, and the Mother's supervision are all on the repository's main branch with automated checks; the interface and the backend are being connected. For what has landed and the evidence for each, see the [project status](docs/status.en.md).

Still missing: public installation instructions and a plugin index. So until the first release ships, only developers can try a build from a local checkout.

For where things go next, see the [roadmap](ROADMAP.en.md); for what the first release must pass, see the [0.1.0 acceptance checklist](docs/first-release.en.md). Each step lands in the [changelog](CHANGELOG.en.md).

## How to take part

Two things matter most right now: **tell us where the words are wrong** — if anything on this page or in the manifesto is hard to read or vague, [open an issue](https://github.com/LuckyZ10/pantheon/issues/new/choose); and **tell people who might need this**.

Code is being written; every change goes through a pull request, and the rules are in the [contributing guide](CONTRIBUTING.en.md). Ideas and questions are welcome. Please ask questions in [Discussions](https://github.com/LuckyZ10/pantheon/discussions). For security matters, see [SECURITY.en.md](SECURITY.en.md) — please do not discuss them publicly.

## License

[MIT](LICENSE). Free to use, change, and share; attribute when you use it.

<!-- placeholder: install-guide (when the first installable release ships, describe the three installation paths here) -->
