# Security Policy

> 简体中文：见 [SECURITY.md](SECURITY.md)。The Chinese version is authoritative.

## Supported versions

Nothing has been released yet, so there are no supported versions. Once the first release ships, this section will list which versions receive security fixes.

## How to report a security issue

**Please do not open a public issue or discussion for security problems.**

Use GitHub's private vulnerability reporting: on the repository page, the **Security** tab → **Report a vulnerability**. Describe how to trigger it, what it affects, and which version or environment you tried; reproduction steps are best.

We have no fixed response-time commitment (the project is early), but we read and reply as soon as we can. Please hold public disclosure until a fix has shipped.

## Known out of scope

- Installing any DeepSeek Harness plugin means running someone else's code on your machine. The plugin's permission boundaries follow the DeepSeek Harness plugin mechanism; requests beyond that mechanism (say, "operate other software for me") are not part of this project's security scope.
