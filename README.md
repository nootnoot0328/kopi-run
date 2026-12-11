# Kopi Run

One Cloudflare-hosted drinks list for your team. Open the invitation link in any
browser: no installation, individual setup, or recurring roster imports needed.

The roster, usual drinks, off-menu drinks, groups, and completed runs live in
Cloudflare D1. Current order selections and the active group stay on each device.
The page loads the cloud list before rendering, saves changes automatically, and
refreshes other colleagues' changes every 15 seconds, on focus, and immediately
when the page becomes visible again. A compact **Sync** control is always near
the top. **Last synced** is the last successful server check (Singapore time),
not when someone edited a drink. **✓ Up to date** requires a successful check
with no pending edits, in-flight requests, or unresolved conflict. A save alone
does not advance the last-check timestamp. Manual Sync saves pending edits first
and retains them if saving fails; it never fetches over a conflict.

Use **Setup → Your people → Edit** to rename a person. Their usual drinks, groups,
completed-run history, and current selections are retained. The **↑ / ↓** buttons
change the shared tag order on Who's in and By drink. Names must be nonempty and
unique (ignoring case). Name and ordering controls are kept in Setup.
The sync strip shows checking/saving states and actionable errors without a large
success banner.

To edit a usual, select the person on Who's in, tap the pencil, then tap their
usual drink. The editor starts with that drink's existing options; choose
**Save usual drink** to update the shared usual and today's order. Manually
edited usuals are retained when runs finish. **Drink something different today**
continues to change only the current order.

When a shared usual changes, selected cards on other devices update without
being deselected. Order summaries and Counter use the same updated
selections. Unchanged alternative usuals and unrelated one-off choices stay put.
Replacement lineage follows successive usual edits even while a device is closed;
versioned device drafts also retain their roster snapshot for reconciliation.
Legacy name/drink-only drafts follow known replacements. An unrecognised drink
in such a draft is retained as a one-off because it has no provenance proving
that it was a former usual.

Free text stays editable, and tapping any drink base clears it and activates
that base's modifiers. The **Soft drinks** section offers Coke, Coke Zero,
Sprite, 100 Plus, and Ice Lemon Tea. Each has a small SVG drink mark (coloured cans
or lemon-and-ice tea glass) on quick choices, previews, people cards, and orders.
Fanta Orange is removed from quick choices, including legacy off-menu chips;
existing saved preferences/history are retained. Quick choices update the preview before
saving/assigning; equivalent off-menu chips are hidden to avoid duplicates.

**Done — show at counter** briefly gathers the selected name cards into a
handwritten-style order receipt before opening Counter (about 0.9 seconds).
**Finish run**, directly on Counter, records the run once and celebrates with
clinking cups, confetti, and **Gam xia lao ban hehe!**. There is no Hand back page.
The celebration stays open until the user swipes at least 70px, taps Close, or
presses Escape. It has no auto-dismiss timer. Both overlays manage keyboard focus
and keep background controls inert. Reduced-motion preferences skip the collage
and show the same persistent celebration with its animation disabled.
Animations never change which people or drinks were selected;
finishing still uses the normal shared-history save and error handling.

Counter has visual **Order cards**, received-drink counts, **🎤 Speak order**,
and **Finish run**. Speech starts only on a tap, reads aggregated drink names and
quantities with local wording ("Boss, order ah… that's all, gam sia boss!"), and
does not read people's names. Stop/replay are supported. It cancels when the
order changes, the user leaves Counter, or the page is hidden. Singapore English
voices are preferred, with English fallback; accent/pronunciation depend on the
voices installed on the device. This uses browser speech synthesis, not microphone
recording. Playback failures show a retry message, and unsupported browsers retain
all visual order controls.

The jade-and-amber **Who's buying today?** hero uses the Singapore weekday,
updates at midnight and on foreground return, and does not change orders.
Defaults: Monday Patrick & Gan, Tuesday YJ & Alaric, Wednesday JT & Abram,
Thursday WR & Caesar, Friday Man & Stanford; weekends have no scheduled buyer.
**Setup → Buyer schedule & hero card** edits the heading, message, all seven
days, and fallback text with a preview and Save/Cancel. These settings sync via
D1 independently of roster names. An editor detects another schedule change
while its form is open, and saves still use the shared database version guard.
Missing settings get defaults; existing customisations, including blank days,
are preserved. Full backups include them. Older backups without settings retain
the current schedule, and writes from older clients cannot erase it.

Anyone holding the invitation can read and edit the shared data. The random
invitation token stays in the URL fragment, is sent to the API as a bearer token,
and is stored on the server only as a SHA-256 hash. There is no public roster
endpoint. This is link-based access, not an email allowlist or individual login.
Do not post the invitation in a public issue, commit, or PR.

## First deployment

Requires Node.js, npm, and a Cloudflare account.

```sh
npm ci
npx wrangler login
npx wrangler d1 create kopi-run --location apac
```

For a new account, put the returned database UUID into `wrangler.jsonc` in place
of the existing deployment's `database_id`. Do not reuse another account's UUID.

```sh
npm run db:remote
npm test
npm run deploy
npm run team-link -- https://YOUR-WORKER.workers.dev
```

The last command configures the server secret and prints the private team link.
It also saves it in ignored `artifacts/team-link.txt`. An existing token in
`artifacts/team-token.txt` is reused so rerunning the command is safe.
Without the secret, the API rejects all access.

To revoke an old invitation and issue a new one, run the same command with
`--rotate`. This retains the team database and invalidates the old link. Reissuing
the link cannot erase copies already downloaded by people with prior access.

## Bring across your existing roster once

On the old app, open Setup and copy the roster sharing code (KR1) or the full
backup. Open the new team link, then Setup, paste it into the import box, and
choose **Add to team roster** for a KR1 code or **Restore full backup** for JSON.
Wait for saving to finish, then use **Sync** and confirm **✓ Up to date**.
Everyone now sees the imported data.
No colleague needs to repeat this import. Restoring a full backup replaces the
shared roster/history and asks for confirmation; importing a KR1 code merges.

The old app's browser data cannot be read automatically across a different origin.
Older backups that contain only roster/history are supported; new exports also
include groups, off-menu drinks, and buyer-card settings.

## Updates, offline use, and simultaneous edits

Wait for the cloud save status before closing the page. Network failures keep
unsaved edits in memory and offer Retry and Download buttons. Reopening the
cloud app requires a connection; it never presents an empty local roster as if
it had loaded the team data.

Saves use a database version condition so a stale browser cannot overwrite newer
changes. If colleagues edit at the same time, the later stale save is rejected.
The page offers **Download edits and load latest**, preserving the unsaved
snapshot as JSON before reloading. Reapply only the intended edits to the latest
list; restoring that whole snapshot would replace colleagues' changes.

The service worker caches only the app shell, never API requests or team data.
The original static/GitHub Pages app continues to operate locally when served
without the Cloudflare Worker.

## Today's run is shared

Who is in and what they drink today are shared by every phone on the team, so a
colleague can change their own drink on their own phone and the buyer sees it.
Each person is one row (`run_picks`), so people tapping at the same moment never
conflict with each other or with roster saves. Picks reset at Singapore midnight
and when the buyer taps **Finish run**. Spare drinks with no owner stay on the
buyer's phone.

While the buyer has the counter screen open, every other phone shows
**Lao ban is ordering already** (`run_status`). It clears when the run is
finished, when the buyer leaves the counter, or after 20 minutes. Changes that
arrive after the buyer opened the counter are listed at the top of their receipt.

In the change-drink sheet, tapping a drink only changes today. Changing a usual
is a separate, labelled step.

### Deploying this change

Apply the new migration **before** deploying the Worker, and keep the existing
`TEAM_TOKEN_HASH` secret (the original team's link depends on it):

```sh
npx wrangler d1 export kopi-run --remote --output backup-before-runs.sql
npm run db:remote   # applies 0003_team_runs.sql; existing tables are not changed
npm test
npm run deploy
```

Do not run `npm run team-link -- --rotate` as part of a deploy: it replaces the
original team's invitation link.

## Local development and validation

Create ignored `.dev.vars` containing `TEAM_TOKEN_HASH=<SHA-256 of your token>`.
Use a random base64url token of at least 43 characters, and open the development
URL with `/#team=<token>`.

```sh
npm run db:local
npm run dev
npm test
```

Without a Cloudflare login, `npm run serve:local` runs the real Worker against an
in-memory D1 with every migration applied, on port 8787, and saves a test token in
`artifacts/team-token.txt`. `npm run test:run` then drives two phones through the
shared run (set `KOPI_BROWSER_PATH` to a Chrome/Chromium binary if Chrome is not
installed).

Tests exercise actual local D1 storage, rejected unauthorized requests, schema
and body limits, simultaneous saves, stale writes, client conflicts, retry after
network failure, and a refresh response arriving after a newer save. `npm run
deploy` builds an explicit asset folder (listed files plus assets/) so repository files and
secrets cannot be served accidentally.

`npm run test:browser` runs isolated mobile browser checks against a running local
Wrangler server. It rejects non-local server URLs and never writes to production.
Use `KOPI_TEST_TOKEN` for the development token (or ignored
`artifacts/team-token.txt`), optionally `KOPI_TEST_URL` for another local port.
The tests use installed Chrome by default. Set `KOPI_BROWSER_CHANNEL=chromium`
after `npx playwright install chromium` to use Playwright's browser instead.
The checks cover two-device selection updates, saved/legacy drafts, multiple
usuals and one-offs, manual/automatic/foreground sync, failed and concurrent
requests, all drink composers, buyer settings and conflicts, plain-text rendering,
Singapore midnight/weekends, old data, mobile overflow, drink marks, both motion
transitions, persistent swipe/close dismissal, reduced-motion mode, duplicate-finish
protection, and mocked speech lifecycle/error/stale-order cancellation. Audible
accent quality still needs listening on the actual phone. Screenshots go to
ignored `artifacts/`.

Subsequent deployments: `npm ci`, `npm test`, `npm run deploy`. Secrets and D1
data are retained. Apply any new database migrations before deploying code that
needs them.
