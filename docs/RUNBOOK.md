# Runbook

How to run, watch over and repair Draftboard. There are two things to look after:

- **The public copy** at draftboard.screenside.ca: files on GitHub Pages. It stores nothing, so it has no database to back up.
- **A team server:** one Node.js process and one SQLite file. Each team runs its own.

## When something is wrong

| What you see | Do this first |
|---|---|
| The public site is broken after a publish | [Undo the publish](#undo-a-bad-publish) |
| The public site is down and nothing was published | Check [githubstatus.com](https://www.githubstatus.com), then the domain's DNS and Settings › Pages |
| The team server doesn't answer | `curl -i http://127.0.0.1:8790/healthz` on the machine itself. No answer: restart it and read its log. An answer: the problem is the proxy, DNS or certificate. |
| `/readyz` answers 503 | The database can't be used. Check free disk space and the file's permissions, then [restore](#restore-a-backup). |
| "Storage is nearly full" | Raise `DRAFTBOARD_MAX_STORAGE_MB` and restart, or delete designs |
| Someone lost work | File › Version history and Recently deleted reach back 30 days. A full restore changes everyone's designs, so try these first. |
| A token leaked | [Replace it](#replace-a-leaked-token) |
| Someone may have seen or taken data | Replace tokens or stop the server, and copy the log and database before changing anything else. Then get legal advice the same day: most privacy laws have short deadlines for telling people. |

## Publishing the public copy

Every change to `main` runs the checks, then publishes, then checks the live site. The publish also downloads the editor's fonts, to serve them from the site itself; if that fails, the run shows a warning and the site uses similar fonts. A failed check stops the publish and GitHub emails whoever made the change. The live check waits up to 11 minutes, because GitHub Pages lets browsers keep a page for 10.

### Undo a bad publish

1. Find the last good commit: Actions › Publish the editor › the last green run.
2. Actions › **Publish the editor** › Run workflow, on `main`. Put that commit in the box and run it.
3. Then revert the bad change on `main`. Until you do, the next publish brings it back.

Putting back a commit from before the front page moved (the editor was at `/` until late December 2026) works too, but the live check then reports that `/editor/` is missing. Ignore that one line.

This works for commits that have `scripts/build-site.mjs`, which arrived in version 1.1.0. For an older one, open its run and choose Re-run all jobs (GitHub allows this for 30 days).

Designs live in visitors' browsers and an older editor can open them. A project file that uses something newer loses only that part.

### Staging

Push to a branch called `staging` to build a copy that search engines are told to ignore. It's always kept as a download on the run's page. To give it an address:

1. Create a second repository, such as `draftboard-staging`, with Pages set to publish its `gh-pages` branch.
2. Give it **its own domain**, such as `draftboard-staging.screenside.ca`. Never put it under the public address: it would share visitors' saved designs.
3. Make a key with `ssh-keygen -t ed25519 -f staging -N ''`. Add `staging.pub` to that repository as a deploy key with write access, and `staging` to this one as the secret `STAGING_DEPLOY_KEY`. Delete both files.
4. Add the variables `STAGING_REPO` and `STAGING_DOMAIN` here.

For a staging team server, run a second one with its own `PORT`, `DRAFTBOARD_DATA`, tokens and domain. A restored backup makes good test data, but it is real people's data, so protect it the same way.

## Running a team server

[README.md](../README.md#server-settings) lists every setting. A systemd unit that restarts after a crash, keeps tokens out of the process list, and limits what the server can touch:

```ini
[Unit]
Description=Draftboard
After=network.target

[Service]
User=draftboard
WorkingDirectory=/srv/draftboard
EnvironmentFile=/etc/draftboard.env
ExecStart=/usr/bin/node --no-warnings server/draftboard-server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/srv/draftboard/data /mnt/backup/draftboard

[Install]
WantedBy=multi-user.target
```

`/etc/draftboard.env` holds the settings and should be readable only by root (`chmod 600`):

```sh
DRAFTBOARD_TOKENS=ana:<token>,sam:<token>
DRAFTBOARD_ADMINS=ana
DRAFTBOARD_HOSTS=draftboard.example.com
DRAFTBOARD_HSTS=1
DRAFTBOARD_BACKUP_DIR=/mnt/backup/draftboard
DRAFTBOARD_ALERT_WEBHOOK=https://hooks.example.com/…
DRAFTBOARD_LOG=json
```

### Update, and go back

```sh
node server/draftboard-server.mjs backup data/draftboard.db /mnt/backup/draftboard
git fetch && git checkout <version>
systemctl restart draftboard
node scripts/check-live.mjs https://draftboard.example.com/ --server
```

To go back, check out the earlier version and restart. Version 1.1.0 only adds to the database, so the version before it can still read it. Open editors reconnect by themselves, and send any changes they were holding.

### Watch over it

- **From outside:** have a monitor such as Uptime Kuma, or any hosted service, request `/readyz` every minute and tell someone when it isn't 200. Alerts sent by a server can't report that the server is off.
- **From inside:** `DRAFTBOARD_ALERT_WEBHOOK` reports crashes, repeated errors, failed backups, nearly full storage and many failed sign-ins.
- **Trends:** set `DRAFTBOARD_METRICS_TOKEN` and point Prometheus at `/metrics`. Worth an alert: any 5xx responses, `/readyz` failing, a last backup older than 26 hours, storage over 80%.
- **By eye:** View › Team usage in the editor, for admins.

Each response has an `x-request-id`. Search the log for it to find what happened to one request.

### Restore a backup

```sh
node server/draftboard-server.mjs verify  /mnt/backup/draftboard/<file>.db
systemctl stop draftboard
sudo -u draftboard node server/draftboard-server.mjs restore /mnt/backup/draftboard/<file>.db data/draftboard.db
systemctl start draftboard
node scripts/check-live.mjs https://draftboard.example.com/ --server
```

The database it replaces is kept beside it as `draftboard.db.before-restore-…`. Delete it once you're sure.

A restore also brings back what people deleted after the backup was made. If anyone deleted their data under privacy law since then, delete it again.

**Practise it every three months:** restore the newest backup to another folder (give a different database path as the last argument), start a second server on it with another `PORT`, open a design with pictures, and write down how long it took. The tests do a restore on every change, but they can't tell you that your disk, your folder and your permissions are right.

### Replace a leaked token

1. Make a new one: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`
2. Replace it in the settings and restart. The old one stops working at once, everywhere.
3. Look in the log for that person's name since the leak, and check Version history on designs that matter.
4. If it was in Git, treat it as public for good, even after the history is rewritten.

Do the same for `DRAFTBOARD_METRICS_TOKEN` and the webhook address, which is itself a secret.

## Every month

- Merge Dependabot's updates once their checks pass.
- Update Node.js on every team server. The server warns in its log at start-up when its version has known holes.
- Look at the last backup's date, and at open issues.
- Look at Security › Code scanning.
