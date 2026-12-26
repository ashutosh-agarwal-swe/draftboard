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
  - every request for data needs a sign-in, and failed sign-ins are rate-limited. Only the editor page itself, its icons, `robots.txt` and two health checks that reveal nothing are open;
  - requests from other websites and unknown host names are refused;
  - uploaded images and fonts are checked by their actual bytes, and fonts are limited to 5 MB;
  - pages carry a strict Content Security Policy;
  - request sizes and rates are capped;
  - the data file is readable only by the server's own account;
  - backups can be encrypted, and every one is opened and checked before it counts;
  - a security log records sign-ins, access changes, deletions and what admins do, and shows if a line was changed later.
- **Who can open a design** is checked by the server on every request and live connection, not just hidden in the editor.
- **Safe defaults:** the server listens only on `127.0.0.1` unless told otherwise, and refuses to start without a sign-in method, with a token shorter than 24 characters, or with a limit that isn't a plain number.
- **Hidden text:** PDF and image exports contain only what can be seen on the page. Text that is covered, off the page or invisible is left out.

## What you need to do when hosting

1. **Use HTTPS.** Keep the server on `127.0.0.1` behind an HTTPS reverse proxy (see the README). Without HTTPS, tokens and designs cross the network unencrypted.
2. **Use long, per-person tokens.** Make them with `node server/draftboard-server.mjs token <name> <last day>`, and put the hashed line it prints in the settings, so the settings can't be used to sign in. Give each a last day. Never commit them to a repository. To revoke a token, remove it and restart the server.
3. **Run a patched Node.js:** 22.24.0, 24.24.0 or 26.15.0, or later in those lines. Earlier ones have known holes that the server, being Node.js, shares.
4. **Set `DRAFTBOARD_HOSTS`** to the address people use. The server warns at start-up if you don't.
5. **If you use `DRAFTBOARD_USER_HEADER`,** make sure your proxy strips that header from incoming requests. Otherwise anyone can claim to be anyone.
6. **Protect the data file and its backups.** Encrypt the disks they live on, set `DRAFTBOARD_BACKUP_DIR` and `DRAFTBOARD_BACKUP_KEY`, keep a copy on another machine, and never commit them. `.gitignore` excludes them.
7. **Have someone told when it breaks.** Set `DRAFTBOARD_ALERT_WEBHOOK`, and watch `/readyz` from outside.
8. **Keep up to date.** Watch this repository's releases or security advisories.

## Known limits

These are deliberate trade-offs, not bugs:

- **One shared token turns per-design access off.** With `DRAFTBOARD_TOKEN`, everyone is the same person, so anyone can do anything. Use `DRAFTBOARD_TOKENS` (one per person) or single sign-on to get per-design access.
- **People who can open a design can see who else can.** Their names are visible to them.
- **Simultaneous edits to the same item:** the last change to arrive wins.
- **Sign-in token storage:** the token is kept in the browser's local storage so you stay signed in. If someone could run script on the page, they could read it; the sanitising and the Content Security Policy exist to stop that. Use File › Sign out of the team server on shared computers.
- **Editable exports keep every layer.** PowerPoint, SVG, HTML, Markdown and project files include text that something else covers. To black something out for good, delete it, or export a PDF or an image.
- **People you've let in can fill the storage.** Uploads and saved versions count towards the team's total limit, not a limit for each person.
- **What the server counts:** unless `DRAFTBOARD_TELEMETRY=0`, a team server counts which features are used each day, without names, and keeps errors from its editors in its own log. Nothing is sent to anyone else. Browsers that send Do Not Track or Global Privacy Control are left out.
- **Backups outlive deletions.** Someone who deletes their data is still in earlier backups until those are replaced (14 days by default). Restoring one deletes them again.
- **Unencrypted storage:** designs saved in the browser (IndexedDB) and on the server (SQLite) aren't encrypted by Draftboard. Rely on disk encryption. Backups are encrypted if you set a key.
- **The security log can be rebuilt by someone who controls the server.** Its chain of hashes finds a changed or missing line, not a log that was rewritten from start to finish or cut short. Send a copy elsewhere.
- **Standards:** Draftboard has not been audited or certified against SOC 2, ISO 27001 or anything else. Those cover the organization that runs it, not the code.
- **Business card details:** the business card creator remembers what you typed (name, phone, email and so on) in this browser's local storage, to save retyping. It is never uploaded. Clear the browser's site data to remove it.
- **Fonts and privacy:** opening `index.html` directly, and pages exported as HTML or SVG, load fonts from Google, which sees the IP address of whoever opens them. A team server doesn't, unless `DRAFTBOARD_GOOGLE_FONTS=1`.
- **Uploaded fonts are read by each browser's font engine.** Draftboard checks that a file starts like a font and that the browser can load it, but the font's contents are parsed by the browser (Chrome and Firefox pass web fonts through a sanitiser first). Keep browsers up to date, and only upload fonts from sources you trust.
- **The hosted copy can be framed.** The GitHub Pages copy sets its security policy in a `<meta>` tag, where browsers ignore `frame-ancestors`. Designs there stay in each visitor's browser and the copy makes no network requests, but another site could show it inside a frame.
- **Opening `index.html` directly**, without the server, doesn't apply the Content Security Policy. The sanitising still applies.
