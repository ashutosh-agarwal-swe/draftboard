# Security

## Reporting a vulnerability

Please report security problems privately, using **Security › Report a vulnerability** on this repository, or by email to founder@joinscreenside.com. Don't open a public issue or post details where others can read them until a fix is out.

Include what you found, how to reproduce it, and what an attacker could do with it. We aim to reply within 7 days, and ask that you give us up to 90 days to release a fix before publishing details.

Only the latest version on the `main` branch is supported. There are no separate release branches.

**In scope:** the editor (`index.html`) and the team server (`server/draftboard-server.mjs`).
**Out of scope:** problems that need someone already signed in as an admin, denial of service from a signed-in user within the documented limits, and issues in browsers, Node.js or Google Fonts themselves.

## How Draftboard protects designs

- **Hostile content:** everything from outside the browser is checked field by field before use, and text is only ever shown as text. That covers project files, pasted content, imported Word, PowerPoint and HTML files, spreadsheets for bulk create, diagram text, and teammates' live changes. Imported files are read inside the browser and never uploaded.
- **The team server:**
  - every request needs a sign-in, and failed sign-ins are rate-limited;
  - requests from other websites and unknown host names are refused;
  - uploaded images and fonts are checked by their actual bytes, and fonts are limited to 5 MB;
  - pages carry a strict Content Security Policy;
  - request sizes and rates are capped;
  - the data file is readable only by the server's own account.
- **Who can open a design** is checked by the server on every request and live connection, not just hidden in the editor.
- **Safe defaults:** the server listens only on `127.0.0.1` unless told otherwise, and refuses to start without a sign-in method, with a token shorter than 24 characters, or with a limit that isn't a plain number.
- **Hidden text:** PDF and image exports contain only what can be seen on the page. Text that is covered, off the page or invisible is left out.

## What you need to do when hosting

1. **Use HTTPS.** Keep the server on `127.0.0.1` behind an HTTPS reverse proxy (see the README). Without HTTPS, tokens and designs cross the network unencrypted.
2. **Use long, per-person tokens.** Generate them as the README shows. Keep them in environment variables or a secrets manager, never in files committed to a repository. To revoke a token, remove it and restart the server.
3. **Set `DRAFTBOARD_HOSTS`** to the address people use. The server warns at start-up if you don't.
4. **If you use `DRAFTBOARD_USER_HEADER`,** make sure your proxy strips that header from incoming requests. Otherwise anyone can claim to be anyone.
5. **Protect the data file.** Encrypt the disk it lives on, back it up (see the README), and never commit it. `.gitignore` excludes it.
6. **Keep up to date.** Watch this repository's releases or security advisories.

## Known limits

These are deliberate trade-offs, not bugs:

- **One shared token turns per-design access off.** With `DRAFTBOARD_TOKEN`, everyone is the same person, so anyone can do anything. Use `DRAFTBOARD_TOKENS` (one per person) or single sign-on to get per-design access.
- **People who can open a design can see who else can.** Their names are visible to them.
- **Simultaneous edits to the same item:** the last change to arrive wins.
- **Sign-in token storage:** the token is kept in the browser's local storage so you stay signed in. If someone could run script on the page, they could read it; the sanitising and the Content Security Policy exist to stop that. Use File › Sign out of the team server on shared computers.
- **Editable exports keep every layer.** PowerPoint, SVG, HTML, Markdown and project files include text that something else covers. To black something out for good, delete it, or export a PDF or an image.
- **People you've let in can fill the storage.** Uploads and saved versions count towards the team's total limit, not a limit for each person.
- **Unencrypted storage:** designs saved in the browser (IndexedDB) and on the server (SQLite) aren't encrypted by Draftboard. Rely on disk encryption.
- **Business card details:** the business card creator remembers what you typed (name, phone, email and so on) in this browser's local storage, to save retyping. It is never uploaded. Clear the browser's site data to remove it.
- **Fonts and privacy:** by default, fonts load from Google Fonts, so each browser's IP address is visible to Google. Set `DRAFTBOARD_GOOGLE_FONTS=0` to stop that; the editor then uses fonts installed on each computer.
- **Uploaded fonts are read by each browser's font engine.** Draftboard checks that a file starts like a font and that the browser can load it, but the font's contents are parsed by the browser (Chrome and Firefox pass web fonts through a sanitiser first). Keep browsers up to date, and only upload fonts from sources you trust.
- **The hosted copy can be framed.** The GitHub Pages copy sets its security policy in a `<meta>` tag, where browsers ignore `frame-ancestors`. Designs there stay in each visitor's browser and the copy makes no network requests, but another site could show it inside a frame.
- **Opening `index.html` directly**, without the server, doesn't apply the Content Security Policy. The sanitising still applies.
