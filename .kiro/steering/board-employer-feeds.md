---
inclusion: auto
name: Job board - Employer ATS feeds (Greenhouse, Lever, Ashby)
description: Employer feed boards (greenhouse, lever, ashby) that read an employer's public ATS job feed with scripts/fetch_feeds.js, with no Chrome. Covers search.employers, finding and verifying a slug, the three endpoints, Feed_Error codes and their actions, city-centroid commute handling, commute.requireStreetAddress, needsAddress and --set-address, and the apply handoff. Load when profile.search.employers is set, when a task fetches employer feeds, or when a job's board is greenhouse, lever or ashby.
---
# Job boards: employer ATS feeds (Greenhouse, Lever, Ashby)

Modules: `scripts/boards/greenhouse.js`, `lever.js`, `ashby.js` (ids `greenhouse`,
`lever`, `ashby`). Fetcher: `scripts/fetch_feeds.js`. Job ids are
`<board>:<id in the feed>`, e.g. `greenhouse:4012345`.

## What a feed board is

A feed board reads an employer's public ATS job feed (a JSON API) over plain
HTTP. It needs no Chrome, no sign-in and no CDP, so it works with Chrome closed.

- Feed boards are driven by `profile.search.employers`, never by
  `profile.search.boards`. A feed id in `search.boards` is a problem that
  `applicant.js show` reports; remove it.
- Feed boards are not valid arguments to `pw.js` (`session`, `search`,
  `extractJobs`, `nextPage`). Those commands print an error and exit non-zero.
- Feed postings reach the job store only through `node scripts/fetch_feeds.js`,
  never through `pw.js search` or `pw.js extractJobs`.
- Posting-text auto-save on `pw.js read` does not apply to feed jobs. The
  fetcher saves each posting's full description itself (source `feed`).
- Do not run `fetch_feeds.js` at the same time as any other script that writes
  `jobs.json`.

## Configuring employers

In `applicants/<id>/profile.js`, under `search.employers`, one entry per employer:

| Field | Meaning |
|---|---|
| `type` | `greenhouse`, `lever` or `ashby` |
| `slug` | the employer's id in that ATS; matches `^[A-Za-z0-9][A-Za-z0-9_.-]*$` |
| `company` | the name to store; the duplicate check uses it, so keep it the same as on other boards |
| `location` | optional; replaces the feed's location text for every posting of that employer |
| `allInMarket` | optional boolean; when `true`, every non-remote posting counts as inside the applicant's locations |
| `{ ref: "<name>" }` | use a named entry from `scripts/lib/data/employer-catalogue.json` (if the file exists); the reference's own `location` / `allInMarket` win |

Also required: non-empty `search.titles`. Matching rules:

- Title: every word of at least one configured title appears as a whole word
  (case-insensitive).
- Workplace: a known workplace not in `search.workplace` is dropped. Remote
  postings pass when `remote` is accepted.
- Location: the card's location contains the city (text before the first comma)
  of a `search.locations` entry, unless `allInMarket` is set.
- `radiusMiles` is not applied here. Distance is judged later by `check_commute.js`.

Run `node scripts/applicant.js show` after editing; fix every employer problem it
lists. An invalid entry is skipped and the valid ones still run. Duplicate
`type`+`slug` entries send one request.

## Finding and verifying a slug

1. Open the employer's careers page and look at the apply or job link:
   - Greenhouse: `boards.greenhouse.io/<slug>` or `job-boards.greenhouse.io/<slug>`
   - Lever: `jobs.lever.co/<slug>`
   - Ashby: `jobs.ashbyhq.com/<slug>`
2. Verify it returns postings before saving it to the profile. These are
   one-request checks, not retries:
   - Greenhouse: `https://boards-api.greenhouse.io/v1/boards/<slug>/jobs`
   - Lever: `https://api.lever.co/v0/postings/<slug>?mode=json`
   - Ashby: `https://api.ashbyhq.com/posting-api/job-board/<slug>`
3. An employer on a custom careers domain may still use one of these; the apply
   button's destination host tells you. If none match, the employer is not a feed
   board: use a browser board.

## Endpoint differences

| | Greenhouse | Lever | Ashby |
|---|---|---|---|
| Request | `.../v1/boards/<slug>/jobs?content=true` | `api.lever.co/v0/postings/<slug>?mode=json` | `api.ashbyhq.com/posting-api/job-board/<slug>` |
| Response | object with `jobs` array | array | object with `jobs` array |
| Description | HTML (entity-escaped), converted to text | `descriptionPlain` + `lists` + `additionalPlain` | `descriptionPlain`, else `descriptionHtml` |
| Workplace | hinted from location text only | `workplaceType`, else location hint | `workplaceType`, else location hint |
| `ats.type` / `ats.url` | `Greenhouse` / `absolute_url` | `Lever` / `applyUrl` (else `hostedUrl`) | `Ashby` / `applyUrl` (else `jobUrl`) |
| `reqId` | none | none | none |

Feed jobs have no salary, and `afterApply` is empty (the posting is on the
employer's own ATS, so there is no board-side record to make).

## Running a fetch

`node scripts/fetch_feeds.js [--applicant <id>]` prints a JSON summary: per
employer `fetched`, `matched`, `added`, `alreadyTracked`; `errors`; `warnings`;
`noDescription`; `possibleDuplicates`; and `next`.

- New jobs start as `new`. Already-tracked jobs are never changed.
- `possibleDuplicates` lists jobs that look like the same posting on another
  board. Nothing is skipped automatically; decide with the applicant.
- Run `node scripts/screen_jobs.js` next. The fetcher runs no screening filter.
- `noDescription` jobs have no saved posting text; screening reports them
  `unverified`. Open the posting in the browser if the decision matters.
- Exit code is non-zero when any employer had an error. An `empty-feed` warning
  alone does not change it.

## Errors and what to do

One request per employer per run, never retried. Every error names the
employer's `company`, `type` and `slug`. A failed employer writes nothing; the
others still run.

| Code | Meaning | Action |
|---|---|---|
| `not-found` | HTTP 404 | the slug is probably wrong; re-check it as above, fix `slug` or `type` |
| `rate-limited` | HTTP 429, with `retryAfter` when sent | wait that long; later employers of the same type are reported `skipped-after-rate-limit` for this run. Later runs report them `skipped-blocked` with `until` (the `Retry-After`, else 15 minutes) and send no request; run again after `until` |
| `http-error` | other non-2xx; carries `status` | a 5xx is the ATS's problem, try later; a 4xx other than 404 means the employer closed or changed its feed |
| `network` | no response | check the connection, then rerun |
| `timeout` | no answer in 20 seconds | rerun later |
| `invalid-response` | not JSON, or no posting list, or a posting that could not be mapped | the ATS may have changed its format or the slug points to something else; report it to the user and do not guess; if it repeats, the board module needs repair (see `adding-a-job-board.md`) |
| `empty-feed` (warning) | zero postings before matching | the employer may have no openings or the slug may be wrong; verify the slug |

## Commute handling

Feed postings usually give only a city. The fetcher looks for a street address
in the description and, if it finds one near the job's city, stores it as
`resolvedAddress` (`addressSource: feed-description`). Otherwise it sets
`addressResolved: false`, so `resolve_addresses.js` does not open a browser page
for the job. That flag is not a failed attempt. `resolve_addresses.js` always
skips feed jobs.

`node scripts/check_commute.js` then handles them:

- With a street address: routed and judged like any other job (`street`).
- Without one (default mode): routed to the location text alone, precision
  `city-centroid`. An estimate within the limit gives `reachable: true`, shown as
  `(city!)`. Anything else (over the limit, too many transfers, no route, routing
  error) gives a Provisional_Record: `reachable: null`, `needsAddress: true`,
  reason starting `Provisional:`. It is never marked unreachable on a city guess.
- `jobs.js list --reachable` shows only `reachable === true`, so provisional jobs
  stay out until an address is supplied. The shortlist rule is unchanged: it needs
  `reachable === true` and `precision === 'street'`.

### `commute.requireStreetAddress`

When `profile.commute.requireStreetAddress` is exactly `true` (default `false`),
every job without a street address, from every board, is excluded at the commute
check with no Routes call. It is stored as a Strict_Rejection (`reachable: false`,
`needsAddress: true`, `precision: null`, reason naming the setting) and shown as
`no street address`. `jobs.js stats` counts these as `commute.noStreetAddress`,
not under `unreachable` or `error`. Remote jobs are still skipped. Use it for
applicants who ride transit and must not rely on a centroid.

### Jobs flagged `needsAddress`

For a Provisional_Record or a Strict_Rejection, the job needs a real address:

1. Find it on the employer's posting or careers page (open it in the browser,
   or ask the applicant).
2. `node scripts/check_commute.js --set-address <jobId> "<full street address>"`
   routes that address, judges strictly with `precision: street`, and replaces
   the record (clearing `needsAddress`).
3. If a `resolvedAddress` arrives another way (the fetcher or
   `resolve_addresses.js`), the next plain `check_commute.js` run picks the job up
   without `--all`.

## Applying (handoff)

The job already carries `ats = { type, url }`, so skip identifying the ATS.

1. Follow `job-application.md`, starting at `ats.url`.
2. Run `node scripts/jobs.js set <jobId> applying:reached-ats --ats-url "<ats.url>"`.
3. Read only the file it names under `read`:
   - `Lever`: `ats-lever.md`
   - `Greenhouse`: `ats-greenhouse.md`
   - `Ashby`: `ats-unknown.md` (Ashby has no playbook of its own)
4. `profile.policies.submit` applies unchanged: `approve-each` still stops for
   the applicant's OK before Submit.
