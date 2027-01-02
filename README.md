# Draftboard

Draftboard is a graphic design editor that runs in the browser. Licence: **Source-available (AGPL-3.0 + commercial licence)**. See [Licence](#licence).

You pick a page size or template, add text, shapes, images, icons, charts and tables, and arrange them across several pages. A team can share designs and edit them together in real time. Designs export to PNG, JPG, PDF, SVG, PowerPoint, HTML, an animated GIF or Markdown.

The editor is one file, `index.html`, with no build step and nothing to install. The optional team server is one more file, `server/draftboard-server.mjs`, which needs Node.js and no packages.

**Status:** Draftboard is actively developed. The maintainer adds new features, fixes bugs and security problems, and keeps up with browsers. Outside code contributions aren't being accepted, but ideas, issues and bug reports are welcome; see [Contributing](#contributing).

![The Draftboard editor with a poster open: tools on the left, the page in the middle, settings on the right](site/static/editor.webp)

**Try it:** the editor runs at [draftboard.screenside.ca/editor](https://draftboard.screenside.ca/editor/). Designs made there are kept in your browser only. No hosted team server is offered; to share designs and edit them together, run your own (see [Sharing and live editing](#sharing-and-live-editing)).

## Contents

- [Quick start](#quick-start)
- [Features](#features)
- [Sharing and live editing](#sharing-and-live-editing)
- [Hosting the editor on GitHub Pages](#hosting-the-editor-on-github-pages)
- [Tests and checks](#tests-and-checks)
- [Keyboard](#keyboard)
- [Project file format](#project-file-format)
- [How it's built](#how-its-built)
- [Security](#security)
- [Clean-room policy](#clean-room-policy)
- [Browser notes](#browser-notes)
- [Third-party material](#third-party-material)
- [Contributing](#contributing)
- [How this was built](#how-this-was-built)
- [Licence](#licence)

## Quick start

**On your own:** open `index.html` in Chrome, Edge, Firefox or Safari. Designs save automatically in that browser. "My designs" lists them, and File › Save project file makes a portable copy. Save a project file of anything you want to keep: clearing the browser's site data removes its designs, and browsers can also clear sites you haven't used for a while (Safari does after about a week of use without a visit). If the same design is changed in two tabs, both versions are kept, one as a copy.

**With your team:** run the team server, which serves the editor and stores shared designs:

```sh
# Node.js 22.24, 24.24 or 26.15, or later in those lines. Make one long random token per person:
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"

DRAFTBOARD_TOKENS="ana:<token>,sam:<token>" node server/draftboard-server.mjs
# → Draftboard on http://127.0.0.1:8790
```

Open the address it prints and enter your token. Then open a design and choose File › Share for live editing. To let teammates on other computers reach it, put it behind HTTPS (see [Putting it on your network](#putting-it-on-your-network)).

## Features

**Canvas and pages**
- Page sizes:
  - square, portrait, landscape and story posts;
  - link preview cards and profile pictures;
  - 16:9 and 4:3 slides;
  - banners and video thumbnails;
  - A4 and US Letter at 300 dpi, posters and business cards;
  - custom sizes.

  Resizing can scale what's already on the page, or make a resized copy and keep the original.
- Multiple pages, shown in a thumbnail strip: add, duplicate, reorder and delete. Alt+← and Alt+→ move the current page, and Ctrl+Shift+D duplicates it.
- Page backgrounds: solid colour, linear gradient or radial gradient.
- The View menu turns on a grid, snapping to the grid (adjustable size), safe-margin guides, and smart alignment guides that show live position and size.
- **Rulers and guides** (View › Rulers and guides, or Shift+R): drag from a ruler to place a guide on the page, and items snap to it. Drag a guide back onto the ruler to remove it, or double-click it to type an exact position. Guides belong to each page, are shared with collaborators, and never appear in exports.
- **Present mode:** a full-screen slideshow, with links that work.
- **Animations:** any item can enter with a fade, rise, pop, wipe, slide, zoom or drop, with its own delay and duration (Animation in the right-hand panel). **Animate this page** (Page tab) animates everything in reading order in one click, keeping groups together and leaving full-page backgrounds still; words inside a shape move with it. Animations play when presenting (the next key press finishes them before moving on) and in video exports, and can be previewed on the page. Editing is never animated, and people whose computer asks for reduced motion see pages appear without movement.
- **Smart spacing:** while dragging, items snap so the gaps between them are equal, in a row or a column, and the matching gaps are shown with their size.
- **Layout grids** (Page tab, or View › Layout grid): 1 to 24 columns and up to 24 rows, with margins and gutters, for one page or all of them. Items snap to the columns. Grids never appear in exports.
- **Search commands** (Ctrl+K): type a few letters to find any menu item, panel or button and run it, such as "video", "flowchart decision" or "dark".
- **Light and dark theme** (View menu): follow the computer, or choose light or dark. The page itself keeps its own colours.
  - Each page can have its own transition into it: fade, slide or zoom.
  - **Speaker notes:** press N to show them on screen, or V to open a presenter window. It shows the notes, the next page and a timer, and has buttons to move between pages.
  - Notes and transitions carry into PowerPoint exports.

**Elements**
- Text in 12 open-licence fonts:
  - size, bold, italic, underline, strikethrough and uppercase;
  - alignment, line height, letter spacing, colour and outline;
  - curved text, a highlight behind the text, and bullet or numbered lists;
  - **mixed formatting inside one text box:** select some words while typing, then use the bar above the box or Ctrl+B / I / U (Ctrl+Shift+X for strikethrough) for bold, italic, underline, strikethrough or a colour. This carries into PNG, PDF, SVG, HTML, PowerPoint and Markdown exports. Lists and curved text use one style for the whole box.
- Shapes: rectangle (with corner radius), ellipse, triangle, diamond, hexagon, star, block arrow, slanted box, document and database. Fill can be solid, a gradient or none. Borders can be solid, dashed or dotted. Double-click a shape to type words inside it; the words stay centred when the shape moves or changes size.
- **More shapes:** 27 editable pen shapes: heart, arch, squircle, blob, pebble, drop, shield, cloud, seal, burst, sparkle, pentagon, octagon, plus, rounded triangle, two speech bubbles, ribbon, flag, tag, moon, chevron, three arrows, a ring and a frame. Double-click any of them to change its points.
- Lines with arrow, dot or bar ends.
- Freehand drawing with pen, marker and highlighter presets.
- **Signature pad:** draw a signature once and insert it as a vector you can recolour. Saved signatures stay in your browser and are never uploaded.
- Images: PNG, JPG, WebP, GIF and SVG, added by upload, drag and drop, or paste.
  - Image frames: rectangle, rounded, circle, hexagon, star or diamond.
  - **Cut a photo to any shape:** choose one of 18 shapes from the shape library (heart, arch, blob, ring and so on) in the photo's Shape list, or select a photo and any shape (including a pen shape) and choose **Mask the photo with this shape**. Remove mask brings the whole photo back. Masks carry into PNG, PDF, SVG, HTML and PowerPoint.
  - Crop, looks and adjustments.
  - Remove a plain background.
  - Alt text.
- **Screenshot frames:** put a selected image in a browser window or a phone, on a coloured background with a shadow, in one click.
- Icons: 57 original line icons.
- Charts: column, bar, line, pie and donut, with data typed, or pasted as CSV or straight from a spreadsheet. Numbers can have separators and currency signs (`1,234`, `$1200`, `€50`), an empty cell is a gap, and the chart's panel says what it leaves out: up to 50 rows and 6 columns are drawn.
- Tables with a cell editor.
- Photo-grid layouts.
- QR codes, from an encoder written from the QR code standard.
- Device mockups.
- **Calendars** (Elements tab): one month, or a whole year with a page per month. Weeks can start on Monday or Sunday, and day and month names follow the browser's language. Each month is an ordinary table you can type into.
- **Page numbers** (Page tab): 3, 3 / 12, Page 3, or Page 3 of 12, in a corner or centred at the bottom. Numbers update when pages are added, moved, duplicated or deleted, and the cover can be left unnumbered.

**Editing**
- Select, shift-select and box select. Move with smart guides. Alt-drag duplicates, and holding Alt while pointing measures distances.
- Resize, rotate (by any angle or 90° at a time), flip, group, lock, align, distribute and arrange.
- **Combine shapes** (right-click menu): join, cut out, keep the overlap, or remove the overlap. Curves stay curves, and the result can be edited with the pen tool.
- **Step and repeat:** copies in rows and columns with exact spacing.
- Paste in place, and copy the selection to every page.
- **Select the same** colour, font or kind of item, and **replace a colour** everywhere in the design.
- Zoom to the selection, and a hand tool (H, or hold Space) for moving around. Two fingers pan and zoom on a touch screen.
- **Colour-blindness preview** (View menu): see the page as people with four kinds of colour vision see it.
- Drop shadows, opacity and 16 blend modes. Copy and paste style.
- Colour tools:
  - a colour picker with an eyedropper;
  - palettes taken from an image;
  - colour harmonies;
  - saved colours;
  - a WCAG contrast checker and live contrast ratings on selected text.
- Type scale presets.
- A Layers panel and a right-click menu.
- Undo and redo up to 200 steps. Undo only reverses your own changes, never a teammate's.
- Find and replace, which keeps the formatting of the words it changes.
- Version history.
- **Check design** (File menu): lists anything worth fixing across all pages, with a Show button for each:
  - text with too little contrast;
  - text too small to read, including in print;
  - items off the page, or too close to the edge for print;
  - broken links;
  - empty image frames;
  - images without alt text;
  - images too low-resolution for print;
  - fonts outside the design system;
  - charts with no numbers, or with rows, columns or slices that don't fit;
  - connectors whose shape isn't there any more;
  - QR codes that won't scan;
  - unused bulk-create placeholders.

**Design system and brand kit** (Styles tab)
- Brand colours, heading and body fonts, and five text styles. Items linked to them update everywhere when the design system changes.
- Import tokens from JSON or CSS custom properties (`#rrggbb`, `rgb()` and `hsl()` colours), and export them as JSON.
- **Brand kit:** save a design system, plus logos, as the brand kit. Every new design starts with it, any design can apply it, and logos insert with one click. On the team server it is shared by everyone; when `DRAFTBOARD_ADMINS` is set, only admins can change it. Without the server it's kept in this browser.

**Diagrams** (Diagrams tab)
- **Flowchart shapes:** start/end, process, decision, input/output, document, database, note and circle, in a colour or outline look. With a shape selected, a new one is added below it (or to the right) and joined to it.
- **Connectors** join two items and follow them when they move. Elbow, straight or curved, with arrow, dot or bar ends, dashes, and a label on the line. To draw one, select a shape and drag one of its four blue dots onto another shape. Let go in empty space instead to make the next step there. Drag a connector's end dot to reconnect it. Deleting a shape deletes the connectors joined to it, and Undo brings them all back. Copying shapes copies the connectors between them.
- **Tidy up** arranges joined shapes into neat rows, top to bottom or left to right, without overlaps. Undo puts them back.
- **Create a diagram from text:**
  - flowcharts as arrows, `Start -> Check stock -> {In stock?}` and `{In stock?} -yes-> Ship`, with brackets choosing the shape;
  - Mermaid flowcharts (`flowchart TD` / `graph LR`), the open text format many wikis and docs use, with subgraphs, all four directions and links from a shape to itself. Other Mermaid diagrams (sequence, state, class and so on) are turned down with a message;
  - org charts from spreadsheet rows with Name, Title and Manager columns (add ID and Manager ID columns when two people share a name), or from an indented list;
  - mind maps from an indented list, branching to both sides.

  Up to 200 shapes and 400 links at a time; past that, a message says how many were left out. Large diagrams are scaled to fit the page.
- **Starters:** flowchart, org chart, mind map, swimlanes, two- and three-circle Venn diagrams, a timeline, and a Mermaid example.
- In exports, connectors are drawn in PNG, JPG, PDF, SVG and HTML, and become pictures in PowerPoint (the shapes and their words stay editable there).

**Business card creator** (Templates tab, or File › Business card creator)
- Type your name, job title, company, phone, email, website, address and a tagline, then pick:
  - a size: US and Canada (3.5 × 2 in), Europe (85 × 55 mm), Japan (91 × 55 mm), Australia (90 × 55 mm) or square;
  - one of six layouts, including an upright one;
  - a logo from the brand kit, your initials in a circle, or no logo.
- Makes a new 300 dpi design with a front and, optionally, a back. Colours and fonts come from the design system or brand kit. Text is kept inside a 1/8-inch safe area, and long names, emails and addresses shrink until nothing overlaps and no word is cut in two.
- Optional **contact QR code**: a vCard that a phone camera saves straight to its contacts.
- **Cards for a whole team:** fills the card with `{{Name}}`, `{{Job title}}`, `{{Phone}}` and `{{Email}}` fields, ready for Bulk create.
- The details you typed are remembered in this browser only, to save retyping. Nothing is uploaded.

**Templates**
- **Team templates** (Templates tab): save any page as a template and the team can add it to their designs, scaled to fit any page size. Only the person who saved a template, or an admin, can delete it. Without the server, templates are kept in this browser.

**Bulk create** (File › Bulk create from a spreadsheet)
- Make one page per row of a CSV file, for name badges, certificates, event cards or social posts.
- Type `{{Column name}}` in text boxes, QR codes, table cells, links or alt text. For pictures, give an image frame a Bulk-create column whose cells hold image file names; you then choose those images.
- Text that no longer fits its box can shrink to fit.
- Up to 200 rows at a time, and one Undo removes them all.

**Comments**
- Numbered pins on the page, each with a thread of replies. Resolve and reopen them, and see every comment in one list.

**Import documents**
- **Word (.docx), PowerPoint (.pptx), Markdown, HTML and text** files become new pages. Headings use your design system's text styles, lists stay lists, with their numbers, and tables become tables. A Word table of contents is left out.
- PowerPoint slides keep their text boxes, shapes, connector lines, pictures, tables and speaker notes, in the same order, turned the same way and scaled to your page size. Hidden slides, charts, SmartArt and video are left out, and a message says so.
- Files saved by older Windows programs keep their accents.
- **CSV** files, separated by commas, semicolons or tabs, become a table on the current page.
- Files are read in your browser and never uploaded. Use File › Import a document, the Uploads tab, or drop a file on the page.

**Pen tool** (Draw tab, or Shift+P)
- Click for sharp points, drag for curves, click the first point to close the shape, or press Enter to leave it open as a line. Backspace removes the last point and Escape stops.
- Double-click a pen shape to edit its points: drag points and their handles, click the outline to add a point, Alt-click a point to switch it between sharp and smooth, drag a handle with Alt to bend one side only, and press Delete to remove the selected point.
- Pen shapes take fills, gradients, borders, dashes, shadows, rotation and flips like other shapes, can hold words and connectors, and export as curves to SVG, PDF and PowerPoint (where they stay editable).

**Logos and vector art** (Uploads tab › Import SVG as editable shapes)
- An SVG file's paths, rectangles, circles, ellipses, lines, polygons and text become pen shapes and text boxes you can recolour and edit, grouped and scaled to fit. Holes (as in an "O") are kept. You can also paste SVG code, or turn an SVG picture already on the page into shapes (Convert to editable shapes).
- Read: colours (including `<style>` classes), strokes, opacity, transforms, `<use>` references and the fill rule. Gradients become their first colour. Filters, masks, clipping paths, patterns and embedded pictures are left out.
- The file is only read as data: scripts, links and embedded pages inside it are ignored.

**Your own fonts** (Text tab › Upload a font)
- Upload .woff2, .woff, .ttf or .otf files, up to 5 MB each and 20 per design. A file is accepted only if its first bytes are a real font and the browser can load it.
- The font goes in every font list, including the design system's, travels inside the design and its project file, and is shared with teammates through the team server. PNG, JPG, PDF, GIF and video exports draw with it, and SVG and HTML exports carry a copy of it. PowerPoint names it, so it shows if the font is installed on that computer.
- Check that the font's licence allows embedding it in files you share.

**Export**
- PNG (1×, 2× or with a transparent background), JPG and WebP at any width, for one page or every page as a zip.
- PDF: multi-page, or for print with bleed and crop marks. **Text in PDFs can be selected, copied and searched**, in any language, tables and charts included: each page is a picture of the design with its words laid invisibly on top, in the right places. Only words that can be seen are included, so covering a name with a solid shape keeps it out of the PDF. PowerPoint, SVG, HTML, Markdown and project files keep every layer, including covered ones, so use PDF or an image when you've hidden something on purpose.
- **Print sheet** (Export menu): as many copies as fit on US Letter, A4, Legal, A3 or Tabloid, at real size, with cut marks, optional spacing and bleed. Either one sheet of copies per page (business cards: a sheet of fronts, then a sheet of backs), or each page once in order (for bulk-created cards or badges).
- SVG, a standalone HTML page, a developer handoff zip (HTML, CSS tokens and a spec), and PowerPoint with editable text and shapes.
- **Video (MP4 or WebM):** the pages as a video with their animations and page transitions, at 720p, 1080p, 1440p or 4K, with a set number of seconds per page or enough to show each page's animations. It records in real time in the browser, so it takes as long as the video lasts; the tab should stay open and in front. MP4 needs a browser that can record it (Chrome, Edge and Safari can); otherwise WebM is offered. **Background music:** add an audio file from your computer; it loops or is cut to the video's length and fades in and out. The music is used only for that video and isn't saved in the design.
- **3D print or cut file** (Export menu): traces the selection or the page at real size (from the page size and dpi, or a width you set in mm) and makes either:
  - a **3D model (STL)** for any 3D-printer slicer: the design raised to a height you choose, with an optional base plate and margin, and a mirror option for rubber stamps;
  - **cut outlines (DXF)** in millimetres for laser and CNC cutters.

  It works for text, shapes, pen shapes, imported logos and silhouettes alike. "Only the dark parts" traces dark artwork on a light background. Models are flat raised shapes, not sculpted ones, and detail finer than about 0.2 mm is smoothed. The models are closed surfaces (every edge shared), which slicers need.
- **Animated GIF** of the pages, as a slideshow, at 480 to 1080 px wide, with 1 to 5 seconds per page.
- **Markdown (.md):** all the text, tables, chart data, links and alt text, in reading order. Symbols that Markdown would act on are escaped.
- **Only the selection,** as a PNG with a clear background or an SVG.
- A project file (`.json`) holding everything, images included.
- **Back up all my designs** (File menu): every design saved in this browser, in one zip that Open project file can bring back.

**More tools from the same maker**
- Draftboard doesn't open or edit PDFs. [screenside.ca](https://screenside.ca), which I also made, has free PDF, image, text and developer tools that run on your device. Draftboard points there from the About screen and when someone tries to import a PDF. This link isn't part of the required credit, so copies of Draftboard may remove it.

**Shared designs** (needs the team server)
- Real-time co-editing:
  - each person's cursor, with their name;
  - each person's selection, in their colour;
  - avatars in the top bar;
  - a "typing" lock on text someone else is editing.
- Teammates see words as they're typed, after a short pause.
- Works through brief disconnections and catches up automatically. A server restart doesn't lose anything.
- **Recently deleted:** a deleted shared design can be restored by its owner (or an admin) for 30 days.
- **Version history for shared designs:**
  - the server keeps a version automatically before the first change in each hour;
  - anyone can save a named version;
  - anyone who can edit can restore one for everyone, and Undo reverses a restore;
  - versions are kept for 30 days.
- **Who can open a design** (File menu, for the owner or an admin):
  - set everyone else on the server to "can edit", "can view" or "can't open";
  - add people by name as editors or viewers.

  Changes apply at once: someone who loses access is disconnected without keeping a copy, and someone made a viewer can still look but not change anything. This needs a token for each person, or single sign-on.

## Sharing and live editing

### How merging works

A design is stored as separate items: the design's settings, each page, each element and each comment. When two people change different items, both changes are kept. When they change the same item at the same moment, the change that reaches the server last wins, and everyone's screen settles on the same result. This is the same rule most whiteboard tools use.

There are two limitations to know about. Version history and Recently deleted cover mistakes of either kind:

- Undo after a teammate edited the same item puts back your earlier version of it, replacing their change.
- If someone deletes a page while you're editing an element on it, your edit is dropped.

### Server settings

| Setting | Default | What it does |
|---|---|---|
| `DRAFTBOARD_TOKENS` | (none) | `name:token,name:token`, one token per person. Names appear on cursors and in the server log, and are what "Who can open this design" uses. Each token must be at least 24 characters. `node server/draftboard-server.mjs token ana 2027-06-30` makes one that ends that day, and a line for this setting that holds only its hash. |
| `DRAFTBOARD_TOKEN` | (none) | One shared token for everyone. Everyone is then the same person, so per-design access is off and anyone can do everything. |
| `DRAFTBOARD_USER_HEADER` | (none) | Trust a sign-in proxy that puts the user's name in this header, for example `X-Forwarded-User`. Allowed only with `HOST=127.0.0.1`, and the proxy **must** overwrite any value the browser sends. |
| `DRAFTBOARD_TRUST_PROXY` | off | `1` reads the visitor's IP from the rightmost `X-Forwarded-For` entry for sign-in and request rate limits. Allowed only with `HOST=127.0.0.1` behind a trusted reverse proxy. |
| `DRAFTBOARD_INSECURE_NO_AUTH` | off | `1` lets anyone in without signing in, only on `127.0.0.1`. Use it to try the server alone. |
| `HOST`, `PORT` | `127.0.0.1`, `8790` | Where the server listens. |
| `DRAFTBOARD_HOSTS` | (localhost names) | The host names people use to reach the server, comma-separated, for example `draftboard.example.com`. Required behind a proxy; the server warns at start-up if it's missing. |
| `DRAFTBOARD_DATA` | `data/draftboard.db` | The SQLite file holding every shared design and image. |
| `DRAFTBOARD_MAX_STORAGE_MB` | 2048 | Total storage for designs and images. |
| `DRAFTBOARD_MAX_DESIGN_MB` | 50 | Maximum size of one design, not counting images. |
| `DRAFTBOARD_MAX_IMAGE_MB` | 15 | Maximum size of one image. |
| `DRAFTBOARD_MAX_DESIGNS` | 2000 | Maximum number of shared designs. |
| `DRAFTBOARD_TRASH_DAYS` | 30 | How long deleted designs can be restored. |
| `DRAFTBOARD_ADMINS` | (none) | Comma-separated names who can manage every design, change the team brand kit and delete any template. If no admins are set, anyone can change the brand kit. |
| `DRAFTBOARD_HISTORY_DAYS` | 30 | How long saved versions of shared designs are kept. |
| `DRAFTBOARD_SNAPSHOT_MINUTES` | 60 | How often a version is kept automatically while people edit. |
| `DRAFTBOARD_HSTS` | off | `1` adds an HSTS header. Turn it on once HTTPS works. |
| `DRAFTBOARD_BACKUP_DIR` | off | A folder for automatic backups. Use another disk. See [Backups](#backups). |
| `DRAFTBOARD_BACKUP_KEY` | off | Encrypts backups (AES-256-GCM). At least 24 characters. **Keep a copy somewhere other than the server and the backups: without it, nobody can open them.** |
| `DRAFTBOARD_AUDIT_DAYS` | 400 | How long the [security log](#the-security-log) is kept, a whole month at a time. `0` switches it off. |
| `DRAFTBOARD_BACKUP_HOURS`, `DRAFTBOARD_BACKUP_KEEP` | 24, 14 | How often to back up, and how many copies to keep. |
| `DRAFTBOARD_ALERT_WEBHOOK` | off | An `https://` address told when something needs attention, in the format Slack uses (`{"text": "…"}`): a crash, repeated errors, a failed backup, nearly full storage, or many failed sign-ins. At most one message an hour of each kind. |
| `DRAFTBOARD_LOG` | text | `json` writes one JSON object per line, for log collectors. |
| `DRAFTBOARD_ACCESS_LOG` | off | `1` logs every request, with ids and tokens left out. |
| `DRAFTBOARD_METRICS_TOKEN` | off | Turns on `/metrics` in the Prometheus format. At least 24 characters, sent as `Authorization: Bearer …`. |
| `DRAFTBOARD_TELEMETRY` | on | `0` stops counting which features are used and recording editor errors on this server. Nothing is ever sent elsewhere, counts carry no names, and browsers that ask not to be tracked are left out. |
| `DRAFTBOARD_PRIVACY_URL`, `DRAFTBOARD_TERMS_URL` | (none) | Links to your own policies, shown on the About screen. |
| `DRAFTBOARD_GOOGLE_FONTS` | off | `1` loads the editor's fonts from Google, which shows Google each person's IP address. Better: run `node scripts/fetch-fonts.mjs` once, and the server serves them itself. With neither, designs use the fonts on each computer and may look slightly different. |

Number settings must be plain numbers (`15`, not `15MB`); the server refuses to start otherwise, so a typing mistake can't switch a limit off. Names can be up to 200 characters, so email addresses work.

Node prints a one-line notice that SQLite support is experimental. It's harmless; `node --no-warnings server/draftboard-server.mjs` hides it.

### Putting it on your network

Keep the server on `127.0.0.1` and put an HTTPS reverse proxy in front of it. With [Caddy](https://caddyserver.com), which gets certificates automatically:

```
draftboard.example.com {
    reverse_proxy 127.0.0.1:8790
}
```

Then start the server with the address people will use:

```sh
DRAFTBOARD_HOSTS=draftboard.example.com DRAFTBOARD_TOKENS="…" DRAFTBOARD_HSTS=1 node server/draftboard-server.mjs
```

With nginx, also turn off response buffering for live updates (`proxy_buffering off;`) and keep connections open (`proxy_read_timeout 1h;`).

To use your company's single sign-on instead of tokens, put an authenticating proxy (for example oauth2-proxy, or your identity provider's access proxy) in front. Set `DRAFTBOARD_USER_HEADER` to the header it sets, and make sure the proxy removes that header from incoming requests.

### Backups

Everything shared lives in one SQLite file (`data/draftboard.db`, plus `-wal` and `-shm` files while it runs): designs, their versions, access settings, templates, the brand kit and images. Set `DRAFTBOARD_BACKUP_DIR` to back it up automatically, or run this at any time, with the server running or not:

```sh
node server/draftboard-server.mjs backup                          # saves and checks a copy in backups/
node server/draftboard-server.mjs verify  backups/<file>.db       # checks a copy again
node server/draftboard-server.mjs restore backups/<file>.db       # stop the server first
```

Every backup is opened and checked, images included, before it counts. A restore keeps the database it replaces, so it can be undone. Copying `draftboard.db` by hand while the server runs can miss recent changes; don't.

A backup holds everything shared. Set `DRAFTBOARD_BACKUP_KEY` to encrypt it. It still holds what people have since deleted, until it is itself replaced. Keep a copy on another machine, and treat it like the database. The data folder is created readable only by the account running the server. `.gitignore` keeps both out of Git.

### Watching over it

`/healthz` answers when the server is running, and `/readyz` when it can also use its database. Neither needs a sign-in. View › Team usage shows admins storage, errors, the last backup and which features are used. [docs/RUNBOOK.md](docs/RUNBOOK.md) covers monitoring, alerts, restores and what to do when something breaks.

### People's data

File › My data on the team server lets each person download what the server holds about them, images included, or delete it. Deleting removes the designs they own, and takes their name off comments and versions in other people's designs. It needs a token for each person, or single sign-on. If a backup from before that is restored, the server deletes them again when it starts, as long as `erasures.jsonl` is still in the backup folder.

An admin can do the same for someone who can't sign in, and list everyone with access. [docs/RUNBOOK.md](docs/RUNBOOK.md#people-and-their-data) shows how.

### The security log

The server records who signed in (once a day each), refused sign-ins, changes to who can open a design, deletions, admins opening designs nobody shared with them, data downloads and erasures, backups and restores. It never records tokens or what is in a design, and it shortens the addresses of refused sign-ins.

It is in `data/audit/`, one file a month, outside the database so that a restore doesn't rewind it. Each line holds a hash of the one before. This finds lines that were changed or removed:

```sh
node server/draftboard-server.mjs audit
```

Someone who can write to that folder could still rebuild the whole chain, or cut the end off. With `DRAFTBOARD_LOG=json` the same entries go to the ordinary log, so send that to another machine if it matters.

## Hosting the editor on GitHub Pages

The workflow in `.github/workflows/pages.yml` runs the checks, publishes the editor whenever `main` changes, then checks the live site. GitHub Pages can't send the security headers the team server sends, so `scripts/build-site.mjs` prepares a copy of `index.html` that carries its own policy in a `<meta>` tag:

- the Google Fonts links in the page's `<head>` are removed, so the editor makes no request to Google;
- scripts are allowed only by the SHA-256 hashes of the editor's own scripts, worked out from the file on every run;
- `connect-src 'none'`: there's no server, and the editor makes no network requests at all.

It also adds the pages in `site/pages` (the front page, privacy, terms and accessibility, each in English and French), a 404 page, icons, link previews, structured data, `sitemap.xml`, `robots.txt`, `llms.txt` and `security.txt`. **If you host your own copy, change `site/site.json` and rewrite the legal pages:** they speak for me.

**Fonts.** Each publish first downloads the 12 fonts in the editor's list with `scripts/fetch-fonts.mjs` and serves them from the site itself, so visitors never contact Google. If that download fails, the site is still published, with the three fonts kept in `site/fonts` and similar ones from each visitor's computer for the rest. For a team server, run the script once: it then serves the fonts too.

Browsers ignore `frame-ancestors` in a `<meta>` tag, so other sites can show the hosted copy inside a frame. A header from a proxy (such as Cloudflare) can add it. Never serve the editor from a path of a site that has other apps or signed-in sessions: it would share their browser storage.

To use it: Settings › Pages › Source: GitHub Actions; then set the custom domain there (a `CNAME` file is ignored with this source). To undo a bad publish, see [docs/RUNBOOK.md](docs/RUNBOOK.md#undo-a-bad-publish).

## Tests and checks

The server and site tests need only Node.js. The editor tests use Playwright, and the formatter is Prettier; neither is part of Draftboard itself.

```sh
npm run test:server                 # server, backups and restores, the public site
npm ci && npx playwright install    # once
npm run test:editor                 # editor; BROWSER=firefox or webkit for the others
npm run format                      # before committing
node scripts/build-site.mjs         # the public copy, in _site/
```

GitHub runs all of it on every push, along with a scan for secrets, a check for known holes in the test tools, and CodeQL.

Automated tests in a real browser cover the editor's features, including attack tests against hostile files, hostile teammates and the server.

## Keyboard

On a Mac, use Cmd for Ctrl and Option for Alt. Press **?** in the app for the full list.

| Keys | Action |
|---|---|
| Ctrl+Z, Ctrl+Shift+Z (or Ctrl+Y) | Undo, redo |
| Ctrl+C / X / V | Copy, cut, paste |
| Ctrl+Shift+V | Paste in place |
| Ctrl+D | Duplicate |
| Ctrl+Shift+D | Duplicate the page |
| Shift+R | Show or hide rulers and guides |
| Shift+] / Shift+[ | Rotate 90° right or left |
| Shift+2 | Zoom to the selection |
| H, or hold Space | Hand tool, for moving around |
| Tab / Shift+Tab (on the page) | Select the next or previous item |
| In Layers: Alt+↑ / Alt+↓, F2 | Move forward or back, rename |
| Ctrl+B / I / U, Ctrl+Shift+X (while typing) | Bold, italic, underline, strikethrough for the selected words |
| N / V (while presenting) | Speaker notes / presenter window |
| Alt+← / Alt+→ | Move the page earlier or later |
| Ctrl+A | Select all |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Ctrl+Alt+C / V | Copy style, paste style |
| Ctrl+] / [ (add Shift for front or back) | Forward, backward |
| Delete or Backspace | Delete the selection |
| Arrows (Shift for ×10) | Nudge |
| Alt-drag | Duplicate while dragging |
| Hold Alt and point | Measure distances |
| Ctrl while dragging | Turn snapping off |
| Enter | Edit the selected text, or finish cropping |
| Double-click | Edit text, type words inside a shape, change a connector's label, crop an image, edit table cells, or select inside a group |
| P | Start or stop drawing |
| Shift+P | Pen tool; Enter finishes, Escape stops |
| Ctrl+K | Search commands |
| Escape | Deselect, or stop editing, cropping, drawing or commenting |
| Ctrl+Enter | Post a comment |
| Ctrl+= / Ctrl+− / Ctrl+0, Ctrl+scroll | Zoom in, zoom out, fit, zoom at the pointer |

## Project file format

```json
{
  "app": "draftboard", "v": 3, "id": "…", "name": "…", "w": 1080, "h": 1080, "dpi": 96,
  "ds": { "colors": [{ "n": "Primary", "c": "#c8371e" }], "fonts": { "head": "…", "body": "…" }, "styles": { "…": {} } },
  "pages": [{ "id": "…", "bg": "#ffffff", "grad": null, "tk": null, "notes": "", "tr": "none|fade|slide|zoom", "gx": [], "gy": [],
              "comments": [{ "id": "…", "x": 0, "y": 0, "t": "…", "by": "…", "at": 0, "done": false, "rep": [] }],
              "els": [{ "id": "…", "type": "text|rect|ellipse|poly|vec|line|path|image|qr|icon|chart|table|conn",
                        "x": 0, "y": 0, "w": 0, "h": 0, "rot": 0, "op": 1, "...": "type-specific fields",
                        "runs": "text only, optional: [{ \"t\": \"bold \", \"b\": true, \"c\": \"#c8371e\" }]",
                        "lab": "text only, optional: id of the shape these words sit inside",
                        "pnf": "text only, optional: page-number style n|nt|pn|pnt",
                        "an": "optional: { \"k\": \"fade|rise|pop|wipe|slide|zoom|drop\", \"d\": delay s, \"t\": duration s }",
                        "nodes": "vec only: [[x, y, inX, inY, outX, outY], …] as fractions of the box; \"closed\": true|false; \"cs\": optional [[points, closed 1|0], …] for several outlines; \"fr\": nonzero|evenodd",
                        "clip": "image only, optional: { \"nodes\": […], \"cs\": […], \"fr\": …, \"k\": shape name or custom } cuts the photo to an outline" }],
              "lg": "optional layout grid: { \"c\": columns, \"r\": rows, \"m\": margin, \"g\": gutter }" }],
  "assets": { "<id>": { "src": "data:image/… or data:font/…", "w": 0, "h": 0, "f": "font name, fonts only" } }
}
```

A connector (`conn`) stores the ids of the items at its ends (`a`, `b`, each with a side), its last end points (`pa`, `pb`) and its route; its box is worked out from the items it joins.

Opening a file checks every field. Unknown element types and fields are dropped, numbers are clamped, colours must be `#rrggbb`, fonts must be ones Draftboard has or one uploaded into the design, icons must be ones Draftboard has, links must be `http`, `https` or `mailto`, images must be image data and fonts must be font data. Pen shapes keep at most 1,000 points.

## How it's built

- **Editor:** elements are positioned DOM nodes, so text wraps and edits natively. An overlay draws selection, handles and guides.
- **Export:** a Canvas 2D renderer draws the same document. In an automated comparison, 0.11% of pixels differed from the editor. The PDF, ZIP, PowerPoint, SVG, QR and GIF writers, and the ZIP, Word and PowerPoint readers, are written in plain JavaScript in `index.html`.
- **History and sync:** every edit is recorded as before-and-after values of the items it touched. That makes undo cheap (under 1 KB a step instead of a copy of the whole design), lets undo leave teammates' work alone, and gives the server exactly what changed to store and broadcast.
- **Mixed formatting:** a text box keeps its plain text plus optional runs that override bold, italic, underline, strikethrough or colour for a stretch of characters. Runs are kept only while they spell out exactly the box's text, so anything that edits the text without them (an import, an old file) falls back safely to one style.
- **Diagrams:** a connector is redrawn from the current positions of the items it joins every time the page is drawn, so moving a shape (yours or a teammate's) moves its lines. Each copy of the design works this out the same way, so co-editors agree without sending extra messages. Layout is a layered arrangement: levels by longest path from the first steps, then a few passes that order each level by the average position of the steps above it, which removes most crossings.
- **Animation and video:** an animation is a function of time for each item (how far in, how faded, how much of it is showing). Present mode, the preview and video export all draw the page with the same renderer at a given moment. Video is recorded from a canvas with the browser's MediaRecorder, so nothing is uploaded and no encoder is bundled.
- **Pen shapes:** each point stores its position and both handles as fractions of the shape's box, so resizing, flipping and rotating need no special cases. After each point edit the box is refitted to the curve's true extent (found by solving where each Bézier segment turns), keeping the shape where it was on the page.
- **3D models and cut files:** the design is drawn at real size into a black-and-white mask, and the boundaries between solid and empty pixels are followed into closed outlines (holes run the other way round), then straightened. The model's top and bottom are built from horizontal bands between the outlines' points, and its walls are split wherever a band meets them, so every edge is shared by exactly two faces: a closed surface with no gaps.
- **Searchable PDFs:** the invisible words use small Type 3 fonts with empty glyphs and a ToUnicode map, so any character can be copied, and each line is stretched to the width it really has on the page.
- **Server:** Node's built-in HTTP server and SQLite. Shared designs, versions, templates, the brand kit and images live in one database file. Live updates use server-sent events. Each change gets a sequence number, so a browser that reconnects catches up exactly.

## Security

[SECURITY.md](SECURITY.md) explains how Draftboard protects designs and what you need to do when hosting it. In short:

- Everything from outside the browser is checked field by field, and text is only ever shown as text. That covers project files, pasted content, imported documents and teammates' changes.
- The team server:
  - requires a sign-in for everything except its health checks;
  - refuses requests from other websites and unknown host names;
  - checks the actual bytes of every image and font;
  - serves pages with a strict Content Security Policy;
  - limits request sizes and rates;
  - stores its data file readable only by its own account.
- Per-design access is enforced by the server on every request and live connection, not just hidden in the editor.
- Run it behind HTTPS. Tokens and designs aren't encrypted on the wire otherwise.

To report a security problem, use **Security › Report a vulnerability** on this repository, not a public issue. See [SECURITY.md](SECURITY.md).

## Clean-room policy

Draftboard was developed without copying another design editor. Contributions must keep it that way ([CONTRIBUTING.md](CONTRIBUTING.md) has the details).

**Never:**

- copy, decompile, reverse-engineer, scrape or inspect the code, network traffic, data formats or APIs of Canva or any other commercial design editor;
- use another editor's service to build this one. Canva's Terms of Use, for example, forbid using the service to build a competing product, and a free or internal tool counts;
- import templates, illustrations, icons, photos or fonts from another editor's library;
- use another product's name, logo or distinctive look.

**Fine:**

- building features design tools commonly have, from your own description and public documentation such as MDN;
- open-source libraries under their own licences (record them below);
- fonts under the SIL Open Font License or similar.

**Feature ideas taken from other tools:** functionality isn't protected, but code, interface design, wording and names are. These tools inspired features, and no code was taken from any of them:

- **Jellykit** (jellykit.site) inspired the QR codes, palettes, contrast checker, background removal, screenshot frames and animated GIF export. It reserves its name and design and publishes no licence for its code.
- **screenside.ca**, a tool by the same maker, is where the signature pad and page shortcuts first appeared.
- **Microsoft's MarkItDown** (MIT licence) inspired document import and Markdown export. It is a Python library; Draftboard's readers are separate JavaScript written for this project.

## Browser notes

- Use a current version of Chrome, Edge, Firefox or Safari. Importing Word and PowerPoint files needs the `"deflate-raw"` format of `DecompressionStream`: Chrome and Edge 103 or later, Firefox 113 or later, or Safari 16.4 or later.
- Image adjustments in exports need canvas filters (Safari 18 or later).
- The eyedropper appears only in Chrome and Edge on desktop.
- Photos cut to a shape use CSS `clip-path: path()`: Chrome and Edge 88 or later, Firefox 97 or later, Safari 13.1 or later.
- Video with music needs a browser that can record sound with video (current Chrome, Edge, Firefox and Safari).
- Video export needs `MediaRecorder` with canvas capture. MP4 is offered where the browser can record it (current Chrome, Edge and Safari); Firefox records WebM.

## Third-party material

- No font files are included in this repository. The 12 font families (Schibsted Grotesk, Inter, Space Grotesk, Montserrat, Oswald, Archivo Black, Bebas Neue, DM Serif Display, Playfair Display, Lora, Caveat and IBM Plex Mono) load from Google Fonts when you open `index.html` directly; all are under the SIL Open Font License 1.1. On a team server they load from Google only with `DRAFTBOARD_GOOGLE_FONTS=1`. Without them, the editor falls back to fonts installed on each computer. Files exported as HTML or SVG still link to Google Fonts for the people who open them.
- Fonts that people upload into their own designs are theirs; Draftboard doesn't check their licences.
- QR Code is a registered trademark of DENSO WAVE INCORPORATED in Japan and other countries. Draftboard's QR encoder was written for this project from the published standard.
- Diagrams from text accept Mermaid flowchart syntax. Mermaid is MIT-licensed; no Mermaid code is included.
- No other third-party code or assets are included.

## Contributing

Draftboard isn't accepting outside code contributions for now: pull requests are closed without being merged. Bug reports, questions and requests are welcome as issues. [CONTRIBUTING.md](CONTRIBUTING.md) says what to include in a bug report and why outside code isn't taken.

This repository uses **SHA-256** Git object IDs, so cloning it needs Git 2.30 or later. Commit IDs are 64 characters long.

## How this was built

I designed, tested and shipped this project. Much of the code was written with AI tools under my direction and review.

## Licence

Copyright 2026 Screenside Signals. Licence: **Source-available (AGPL-3.0 + commercial licence)**. Draftboard is distributed under the [GNU Affero General Public License version 3](LICENSE) (AGPL-3.0-only), with three additional terms allowed by its section 7, written in [NOTICE](NOTICE). In short:

- **You may** use Draftboard for anything, including commercially, and change it and share it.
- **If you change it and let people use it over a network** (for example, by hosting your own copy), you must offer those people your changed source code under the same licence. The About screen's "Source code" link is how Draftboard does this; a changed copy must point it at its own source.
- **Keep the attribution.** The About screen must keep "Built on Draftboard by Screenside Signals" with its link. The credit at the bottom of the editor is there by default and isn't a licence condition.
- **Mark changed versions** as different, and don't use the names Draftboard, Screenside or Screenside Signals except to say where the work comes from.
- **No warranty.**

**Commercial licence:** I also offer Draftboard under separate commercial terms, for anyone who can't meet the AGPL's conditions (for example, to ship a changed version without publishing its source). To ask about these terms, open an [issue on GitHub](https://github.com/ashutosh-agarwal-swe/draftboard/issues).

This summary is for convenience; LICENSE and NOTICE are what count.
