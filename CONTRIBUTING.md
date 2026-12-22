# Contributing to Draftboard

Draftboard is maintained for bug fixes only, and **it isn't accepting outside code contributions for now.** Pull requests will be closed without being merged. Issues and bug reports are welcome.

## Reporting a bug

Open an issue with:

- what you did, what you expected and what happened instead;
- your browser and its version, and your operating system;
- whether you used the editor on its own or through the team server;
- a small project file (File › Save project) that shows the problem, if you can share one.

Questions and requests are welcome as issues too. New features are on hold, so a request may stay open for a while; it still helps to know what people need.

## Security problems

Don't open an issue. Report them privately, as [SECURITY.md](SECURITY.md) explains.

## Why no outside code

Draftboard is offered under the GNU AGPL and, separately, under a commercial licence. Offering a commercial licence for someone else's code needs their permission in writing first (a contributor licence agreement), which the project doesn't have. Until it does, all the code comes from the maintainer.

## Rules the maintainer follows

These are kept here so anyone reading or forking the code knows how it's made.

**Clean-room.** Draftboard is written from scratch. Never:

- copy, decompile, reverse-engineer, scrape or inspect the code, network traffic, data formats or APIs of another design editor or its service;
- import templates, illustrations, icons, photos or fonts from another editor's library;
- use another product's name, logo or distinctive look;
- use code without the right to do so, including code from sites or answers whose license doesn't allow it.

Fine: building features design tools commonly have from one's own description and public documentation such as MDN; reading open standards (PDF, OOXML, SVG, the QR code standard) and writing original code from them.

**Layout.**

- `index.html` is the whole editor: markup, styles and one script. There's no build step and there are no dependencies.
- `server/draftboard-server.mjs` is the optional team server. It needs Node.js 22.13 or later and no packages.
- `.github/workflows/pages.yml` publishes the editor to GitHub Pages with its own security policy (see the README).

**Changes.**

1. Anything that reads data from outside the browser (files, pasted content, the server, teammates' changes) goes through the sanitizer (`sanEl`, `sanDoc` and the functions beside them). Outside text is never put into HTML without escaping.
2. Test in current Chrome, Edge, Firefox and Safari, with the editor opened directly and through the team server.
3. Keep the About screen's attribution ("Built on Draftboard by Screenside Signals" with its link) and its "Source code" link. The license (section 7 terms in NOTICE, and section 13 of the AGPL) requires them.

## Git

This repository uses SHA-256 object IDs, so you need Git 2.30 or later. Commit IDs are 64 characters long; tools that assume 40 won't work with it.
