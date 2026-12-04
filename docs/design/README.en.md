# Pantheon · Design documents

[中文](README.md) · The Chinese version is authoritative.

> **What you will see and can do**: Open the style guide to see, on one page, the six member states, the five kinds of line, the three kinds of circle, the marks on a sheet, and the controls, each in light and dark. Open document 07 to see what a team with no AI configured looks like on the sheet, the exact words of every sentence, and what the backend and the interface each have to change. They are references you can open offline, not working products. To change a style or a word, change it here rather than starting a second set.

## Open directly

- [Light and dark style guide](设计语言-样式册.html): ten sections, from colours, member cards, lines, circles, marks, and controls to the two things in the conversation panel — the negotiation window and the requests you give a teammate — plus type and spacing, motion, and the house-rules checklist. The surrounding interface follows the host; members, connections, and circles show relationships on the sheet. **The dark section is an excerpt** taken from the host's style sheet; the host's style sheet is complete and authoritative, and this file only promises not to conflict with it.
- [Document 07 · What the sheet says when no AI is configured](07-没配AI时怎么显示.md) ([English](07-没配AI时怎么显示.en.md)): when Pantheon is installed but has no AI configured — the two sentences in the note under the sheet page's header, the badges on the captain's card and the members' cards, how the bottom line counts, and what is said when a member hits an error or cannot be reached. The pictures come from [没配AI时的图纸.html](没配AI时的图纸.html): one file, no network, double-click to open; it shows what it will look like after the fix, with a light / dark switch at the top right.

## Design basis

The style guide and document 07 are the published version of the design sign-off: no colour of its own, every one taken from the host's theme variables; its own expression lives only in what is drawn on the sheet — members, connections, and circles — and in every sentence written on the sheet for people to read. Implementations follow it, and anything that cannot match it is raised first, not quietly drawn another way.
