# Implementation Plan: Employer ATS Feeds

## Overview

**Dependency on the `posting-text-screening` spec (read before starting).** This feature calls `scripts/lib/postingtext.js` (`save`, `get`) and saves posting text with the source value `feed`. That module is built by `.kiro/specs/posting-text-screening/tasks.md`, and that spec already accepts `feed` as a source (its requirement 3.4 and its task 1.1). This plan therefore contains no task that edits `postingtext.js`.

The only task from `posting-text-screening` that feed boards depend on is:

- **Task 1.1** (create `scripts/lib/postingtext.js` with `SIZE_CAP`, `safeJobId`, `unsafeJobId`, `textPath`, `hashOf`, `get`, `save`, including the `feed` source). It must be done before tasks 6.4, 6.6, 6.8 and 6.9 here, which call or test `PostingText.save`. Every other task in this plan can start without it.

No other `posting-text-screening` task is required. Running `node scripts/screen_jobs.js` after a fetch (the next step this feature prints) is only meaningful once that spec's screen-runner tasks are done, but nothing in this plan calls it.

Implementation language: JavaScript (Node 22, CommonJS), matching `scripts/` and `test/`. Tests use `node:test` (`npm test`), and property tests are hand-rolled randomized loops of at least 100 iterations with no new dependency. Tests that write files build applicant paths under `fs.mkdtempSync`, and every feed test replaces `globalThis.fetch` with a function that throws, so an unstubbed request fails the test. Commute tests pass the commute configuration and a recording `routeFn` stub to the functions directly.

Build order: board registry and the `pw.js` lookup guard, the three feed boards, employer configuration and `applicant.js show`, the commute changes (pure helpers, `city-centroid`, strict mode, badges, address resolver), a checkpoint, `fetch_feeds.js` (matching, validation, fetch loop, storage), and the steering docs.

## Tasks

- [ ] 1. Board registry and `pw.js` lookup guard
  - [ ] 1.1 Update `scripts/lib/boards.js`
    - Add `REQUIRED_BROWSER`, `REQUIRED_FEED` (`id`, `name`, `hosts`, `fetch`) and `FEED_DEFAULTS` (`accountUrl`, `searchUrl`, `searchFormUrl`, `extractCards` as `null`, `jobUrl` returning `''`)
    - Extract `buildRegistry(entries)` taking `[{ file, mod }]` so tests build a registry from in-memory modules; `load()` reads the real directory (skipping files that start with `_`) and calls it. Export `buildRegistry`.
    - Treat a module without `kind` as `browser` with its existing checks unchanged; throw an error naming the file and every missing field for either kind; skip the `searchUrl`/`searchFormUrl` check for feed modules
    - Add and export `feedBoards()`, `browserBoards()` and `getBrowser(id)`. `getBrowser` returns the same object as `get(id)` for a browser board and throws `<id> is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser` for a feed board.
    - Change `enabledIds(profile)` to return only browser board ids, including when `search.boards` is absent
    - Keep `list`, `ids`, `get` and `forUrl` working for feed boards
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.15, 1.16, 1.17_

  - [ ] 1.2 Create `scripts/boards/_template-feed.js`
    - Document the feed kind: required fields, the `fetch(query)` contract (`query` carries `slug`, `company`, `timeoutMs`, `fetchImpl`), the Feed_Card shape, the Feed_Error codes, and that a mapping failure must reject with `invalid-response`
    - The name starts with `_`, so the registry skips it
    - _Requirements: 1.17, 1.18, 1.19_

  - [ ] 1.3 Guard the board lookups in `scripts/pw.js`
    - Switch `session`, `search`, `extractJobs` and `nextPage` from `Boards.get` to `Boards.getBrowser`; a feed board id prints the `getBrowser` message and exits non-zero
    - When `session` runs without an argument and `profile.search.boards` holds only feed board ids, print a message that no browser board is configured and that feed boards are fetched with `scripts/fetch_feeds.js`, and exit non-zero
    - Make no other change to `pw.js`
    - _Requirements: 2.3, 14.1, 14.2, 14.3_

  - [ ]* 1.4 Write property tests for the registry
    - File: `test/prop-feeds-registry.test.js`
    - **Property 1: Board_Registry accepts a feed module without browser fields and fills safe defaults**
    - **Property 2: Board_Registry rejects an incomplete module of either kind, naming the missing fields**
    - **Property 3: Boards partition by kind, `enabledIds` only returns browser ids, and `get`/`getBrowser`/`forUrl` behave per kind**
    - Build registries with `Boards.buildRegistry` from in-memory modules so the real `scripts/boards/` directory is not read
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.15**

  - [ ]* 1.5 Write unit tests in `test/boards-registry.test.js`
    - A feed module with only `id`, `name`, `hosts`, `fetch` is accepted and usable through `get`; one without `fetch` is rejected with the file name in the message
    - `enabledIds` with and without `search.boards` excludes feed ids
    - `getBrowser` returns a browser board and throws for a feed id
    - `_template-feed.js` exists and the loader skips it
    - _Requirements: 1.15, 1.16, 1.17, 11.7, 11.14_

  - [ ]* 1.6 Write unit tests in `test/pw-feed-board.test.js`
    - `session`, `search`, `extractJobs` and `nextPage` reject a feed board id with the `getBrowser` message and a non-zero exit
    - `session` with no argument and only feed ids in `search.boards` prints the "no browser board" message and exits non-zero
    - _Requirements: 14.1, 14.2, 14.3, 11.14_

- [ ] 2. Implement the three feed boards
  - [ ] 2.1 Create `scripts/boards/greenhouse.js`
    - `kind: 'feed'`, `hosts` `boards-api.greenhouse.io`, `boards.greenhouse.io`, `job-boards.greenhouse.io`, `afterApply: []`
    - Include `httpGetJson` (injectable `fetchImpl`, `timeoutMs` taken from `query.timeoutMs` via `AbortController`, `_kind` tags for `not-found`, `rate-limited` with `Retry-After`, `http-error` with status, `network`, `timeout`, `invalid-response`), `feedError`, `decodeEntities`, `htmlToPlainText` and `applyWorkplace` as in the design
    - `fetch({ slug, company, timeoutMs, fetchImpl })` requests `https://boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true`, rejects with a Feed_Error on failure or when `jobs` is not an array, and maps each job to a Feed_Card (`ats.type: 'Greenhouse'`, `ats.url` equal to `absolute_url`, no `reqId`, `workplaceHint` from the location text only, `salary: ''`)
    - Wrap the response-mapping step in try/catch so any non-Feed_Error thrown while mapping rejects as a Feed_Error with `code: 'invalid-response'`
    - Send at most one request per call and never retry
    - _Requirements: 1.8, 1.9, 1.10, 1.11, 1.12, 1.14, 1.18, 1.19, 9.5, 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.11_

  - [ ] 2.2 Create `scripts/boards/lever.js`
    - `kind: 'feed'`, `hosts` `api.lever.co`, `jobs.lever.co`, `afterApply: []`; same helpers as 2.1 kept inside the file
    - `fetch` requests `https://api.lever.co/v0/postings/<slug>?mode=json`, requires an array response, and builds `description` from `descriptionPlain`, the flattened `lists`, and `additionalPlain`
    - `url` is `hostedUrl`; `ats.url` is `applyUrl` falling back to `hostedUrl`; `ats.type: 'Lever'`
    - Map `workplaceType` (`on-site`, `remote`, `hybrid`) to `onsite`/`remote`/`hybrid`, and fall back to location-text hinting for `unspecified` or a missing value
    - Wrap the mapping step so a mapping failure rejects with `invalid-response`; pass `query.timeoutMs` to the request
    - _Requirements: 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.18, 1.19, 9.5, 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.11_

  - [ ] 2.3 Create `scripts/boards/ashby.js`
    - `kind: 'feed'`, `hosts` `api.ashbyhq.com`, `jobs.ashbyhq.com`, `afterApply: []`; same helpers kept inside the file
    - `fetch` requests `https://api.ashbyhq.com/posting-api/job-board/<slug>`, requires a `jobs` array, and uses `descriptionPlain` with `descriptionHtml` as the fallback
    - `url` is `jobUrl`; `ats.url` is `applyUrl` falling back to `jobUrl`; `ats.type: 'Ashby'`
    - Map `workplaceType` (`OnSite`, `Remote`, `Hybrid`) to `onsite`/`remote`/`hybrid`, and fall back to location-text hinting otherwise
    - Wrap the mapping step so a mapping failure rejects with `invalid-response`; pass `query.timeoutMs` to the request
    - _Requirements: 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.18, 1.19, 9.5, 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.11_

  - [ ]* 2.4 Write fixtures and unit tests for the feed boards
    - Fixtures in `test/fixtures/feeds/`: a 2 to 3 job sample per ATS (HTML-escaped `content` for Greenhouse, `lists` and `workplaceType` for Lever, `workplaceType` for Ashby)
    - Files: `test/boards-greenhouse.test.js`, `test/boards-lever.test.js`, `test/boards-ashby.test.js`
    - Assert plain-text conversion, `workplace`/`workplaceHint`, `ats.type`, and that `ats.reqId` is absent
    - Assert each Feed_Error code from a stubbed `fetchImpl`: 404, 429 with `Retry-After`, other non-2xx with status, a throwing stub (`network`), a stub that never resolves (`timeout`, using a short `timeoutMs`), invalid JSON, a missing posting list, and a raw entry that makes mapping throw (`invalid-response`)
    - Assert exactly one request per `fetch` call
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5_

  - [ ]* 2.5 Write property tests for feed card parsing and request handling
    - File: `test/prop-feeds-boards.test.js`
    - **Property 4: Every Feed_Card's `nativeId` matches the source feed's job id, and `url`/`ats.url`/`ats.type` are populated per board**
    - **Property 5: Description conversion strips tags and decodes entities**
    - **Property 6: Workplace mapping follows the structured-value-first rule**
    - **Property 7: A request honors its `timeoutMs`, and a mapping failure always surfaces as `invalid-response`**
    - **Validates: Requirements 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.18, 1.19**

- [ ] 3. Employer configuration, catalogue, `validateCommute` and `applicant.js show`
  - [ ] 3.1 Add helpers to `scripts/lib/applicant.js`
    - Add `EMPLOYER_TYPES`, `SLUG_RE`, the allowed key set, `loadEmployerCatalogue(file)` and `validateEmployers(profile, catalogue)` as in the design, and export them
    - `loadEmployerCatalogue` takes the file path as a parameter defaulting to `scripts/lib/data/employer-catalogue.json`; it returns `[]` when the file is missing, and throws an error naming the file for invalid JSON, a non-array, an entry missing `name`/`type`/`slug`/`company` (with its position), or a case-insensitive duplicate `name`
    - `validateEmployers` never throws and returns one problem string per condition in Requirement 3 (duplicate `type`+`slug` pairs are reported by `runFeeds`, task 6.2)
    - Add and export `validateCommute(profile)`, which never throws and reports a problem naming `commute.requireStreetAddress` when it is present and not a boolean
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 3.9, 3.10, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 13.1_

  - [ ] 3.2 Update `show()` in `scripts/applicant.js`
    - Append `validateEmployers(profile, catalogue)` problems, wrapping the catalogue load in try/catch so a broken catalogue becomes one problem string and `show` does not crash
    - Append `validateCommute(profile)` problems
    - Replace the unknown-board check: compute unknown ids from the raw `profile.search.boards` against the union of `Boards.ids()` and the feed board ids, not from the filtered result of `Boards.enabledIds`; list the feed ids in the message when any exist
    - Add the problem for any feed board id found in the raw `search.boards`, saying feed boards are driven by `search.employers`
    - Output `boards.available` from `Boards.browserBoards()` and a separate `boards.feed` from `Boards.feedBoards()`
    - Edit only the lines this task needs; the `gig-and-spam-filter` spec also edits `show()` on different lines
    - _Requirements: 3.10, 3.11, 3.12, 13.2, 14.4, 14.5_

  - [ ] 3.3 Document the options in `applicants/_template/profile.js`
    - Add a commented `employers: []` example under `search` that shows `type`, `slug`, `company`, `location` (replaces the feed's location text for every posting of that employer), `allInMarket`, and the `{ ref }` form
    - Add `requireStreetAddress: false` to the `commute` block with a comment that `true` excludes every job without a street address from the commute check for every board, and that the default is `false`
    - _Requirements: 3.15, 13.3_

  - [ ]* 3.4 Write unit tests in `test/applicant-employers.test.js`
    - One fixture per problem type in Requirement 3, a Catalogue_Reference fixture, a missing catalogue file, a catalogue loaded from a temporary path, and each catalogue-loader error
    - _Requirements: 4.6, 11.8_

  - [ ]* 3.5 Write unit tests in `test/applicant-show.test.js`
    - `show` appends employer and commute problems, handles a broken catalogue without crashing, and classifies a `search.boards` list that mixes an unknown id, a feed id and a browser id
    - `boards.available` and `boards.feed` split by kind, including the case where every registered board is a feed board
    - `validateCommute` for boolean, non-boolean and absent values
    - _Requirements: 11.14, 14.4, 14.5_

  - [ ]* 3.6 Write property tests for configuration and `show`
    - File: `test/prop-feeds-config.test.js`
    - **Property 15: `validateEmployers` reports exactly the problems its rules define, including duplicate type+slug pairs by index, and never throws**
    - **Property 16: A missing employer-catalogue file is treated as empty, consistently**
    - **Property 17: `show`'s problems include every `validateEmployers`/`validateCommute` finding, and classify every `search.boards` id correctly**
    - **Property 20: The catalogue loader validates required fields and reports duplicate names, before any HTTP request**
    - **Property 29: `validateCommute` never throws and flags exactly a non-boolean `requireStreetAddress`**
    - Property 18 (reference resolution) is in `prop-feeds-match` (task 6.7) because it needs `resolveEmployer` from task 6.1
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 4.2, 4.3, 4.4, 13.1, 13.2, 14.4, 14.5**

- [ ] 4. Commute handling: `city-centroid`, strict street addresses, badges and address resolver
  - [ ] 4.1 Add the pure helpers and the `rejudge` guard to `scripts/lib/commute.js`
    - Add and export `destinationFor(job, boardKind, cfg)`: `resolvedAddress` or `address` gives `street` with `hasStreetAddress: true`; with no address and `cfg.requireStreetAddress === true` it returns a null destination and null precision; otherwise a feed board gives the location text alone with `city-centroid`, and any other board keeps `"<company>, <location>"` with `zip-centroid`
    - Add and export `judgeDestination(cfg, measured, workplace, precision)`, wrapping `judge`: for `city-centroid` a not-reachable judgement becomes `reachable: null`, `needsAddress: true` and a `reason` starting with `Provisional:` that states the estimate and the missing street address; an in-limit estimate stays `reachable: true`
    - Update `rejudge`: return the record unchanged when `minutes == null` or `precision === null` (Strict_Rejection); otherwise re-judge through `judgeDestination` so a `city-centroid` or Provisional_Record never becomes `reachable: false`
    - Leave `judge`, `workplaceOf` and the limits unchanged
    - _Requirements: 6.3, 6.4, 6.5, 6.8, 6.10, 13.5_

  - [ ] 4.2 Refactor `scripts/check_commute.js` and add the `city-centroid` path
    - Guard `getContext()` and `main()` with `require.main === module`; the default `routeFn` is the existing `route()` and the only caller of the global `fetch`
    - Change `checkAndStore(jobs, job, cfg, routeFn)` and its helpers to take the commute config and `routeFn` as parameters, and export them
    - Choose the destination with `C.destinationFor`, passing `'feed'` when `Boards.get(job.board).kind === 'feed'` and `'browser'` otherwise, and judge with `C.judgeDestination`
    - When the routing call throws and `precision === 'city-centroid'`, store a Provisional_Record with `reason` `Provisional: <message>`; for every other job keep `reachable: null` with the bare error message
    - Keep the remote-job skip, `--set-address` (street precision, strict, clears `needsAddress`), and the routing and judging of jobs with an address or of non-feed jobs unchanged
    - Update `describe`, the tally and the header comment for `city-centroid`
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.12, 13.16, 13.17_

  - [ ] 4.3 Add strict mode to `scripts/check_commute.js`
    - Treat `commute.requireStreetAddress` as on only when it is exactly `true`
    - When it is on and the job lacks Has_Street_Address, make no `routeFn` call and store a Strict_Rejection (`reachable: false`, `needsAddress: true`, `precision: null`, `reason` stating the missing street address and naming `commute.requireStreetAddress`), for jobs from every board; a remote job is still skipped and gets no Strict_Rejection
    - Change the default scope so a job holding a Strict_Rejection or a Provisional_Record is included in the next run without `--all` once it has a `resolvedAddress`, and is judged normally
    - Print the number of jobs excluded for lack of a street address on its own summary line, not counted in `reachable`, `unreachable` or `error`
    - Confirm `--set-address` replaces a Strict_Rejection with a street-precision record
    - _Requirements: 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.11, 13.15, 13.17_

  - [ ] 4.4 Update `commuteBadge` and `stats` in `scripts/jobs.js`
    - Show `(city!)` for a reachable `city-centroid` record, keep `(zip!)` for `zip-centroid`, show `no street address` for a Strict_Rejection, and `? <reason>` for a Provisional_Record or other error record
    - Add a `noStreetAddress` counter to the commute stats, plus `reachableCityOnly`, so Strict_Rejections are not counted in `unreachable` or `error`
    - Export `commuteBadge` and the stats function if they are not exported yet, keeping the CLI behind `require.main === module`
    - Leave `list --reachable` unchanged (it keeps `commute.reachable === true`)
    - _Requirements: 6.9, 6.11, 13.12, 13.13, 13.14_

  - [ ] 4.5 Update `scripts/resolve_addresses.js` default scope
    - Skip every Feed_Job (`Boards.get(job.board).kind === 'feed'`) even with `--all`, and report the count as `skippedFeedJobs` with a note that a feed job's address comes from its description or from `check_commute.js --set-address`
    - Include a job whose `commute` is a Strict_Rejection and whose `addressResolved` is `undefined`
    - Extract the scope selection into an exported pure function if it is not one yet, keeping the CLI behind `require.main === module`
    - _Requirements: 13.9, 13.10, 14.6_

  - [ ]* 4.6 Write unit tests in `test/commute-city-centroid.test.js`
    - Pass `cfg` and a recording `routeFn` to `checkAndStore`; cover in-limit, over-limit, too many transfers, no route, a thrown routing error for a feed job, `--set-address` afterward, and a remote job being skipped
    - Cover the `rejudge` guard for a Provisional_Record, a `city-centroid` record and a Strict_Rejection
    - Assert the unchanged `zip-centroid` and `reachable: false` outcomes for a non-feed job
    - _Requirements: 11.9, 13.16_

  - [ ]* 4.7 Write unit tests in `test/commute-strict.test.js`
    - With `requireStreetAddress: true`, the recording `routeFn` stub is called zero times for a feed job and for a non-feed job without a street address, and each gets a Strict_Rejection
    - A remote job gets no record; a non-boolean value is treated as off; `--set-address` replaces the rejection; a job with a later `resolvedAddress` is picked up by the default scope
    - _Requirements: 11.12, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9_

  - [ ]* 4.8 Write unit tests in `test/jobs-commute.test.js`
    - `commuteBadge` for each precision and outcome, and the stats counters including `noStreetAddress`
    - `list --reachable` excludes Provisional_Records and Strict_Rejections
    - _Requirements: 6.9, 6.11, 13.12, 13.13, 13.14_

  - [ ]* 4.9 Write unit tests in `test/resolve-scope.test.js`
    - A mixed list of a feed job, a browser-board job and a Strict_Rejection job: the feed job is always excluded (even with `--all`), and the Strict_Rejection job is included when `addressResolved` is `undefined`
    - _Requirements: 13.10, 14.6_

  - [ ]* 4.10 Write property tests for commute handling
    - File: `test/prop-feeds-commute.test.js`
    - **Property 24: `destinationFor` chooses `city-centroid` only for a Feed_Job lacking a street address, and leaves every other job's destination/precision as before**
    - **Property 25: `city-centroid` never yields a hard-unreachable verdict, whether measured live or re-judged, and a thrown routing error for an addressless Feed_Job becomes Provisional**
    - **Property 26: `--set-address` always produces a `street`-precision, strict judgement that clears `needsAddress`, regardless of the prior record's shape**
    - **Property 27: Remote jobs are always skipped by the Commute_Checker, in or out of Strict_Mode, and `jobs.js list --reachable`/`stats` exclude every non-`true` outcome including Strict_Rejections**
    - **Property 28: `commuteBadge` renders deterministically by precision and outcome**
    - **Property 30: Strict_Mode makes zero Routes calls and stores a Strict_Rejection for any job lacking a street address, and an address arriving later brings the job back into the default scope of both scripts**
    - **Validates: Requirements 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.13, 13.14**

- [ ] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Matching and the fetch script
  - [ ] 6.1 Create `scripts/fetch_feeds.js` with matching functions and exports
    - Call `getContext()` and run the CLI only under `require.main === module`; export `runFeeds`, `marketMatch`, `titleMatches`, `locationMatches` and `resolveEmployer`; define `FETCH_TIMEOUT_MS = 20000`
    - `resolveEmployer(entry, catalogue)`: a Catalogue_Reference takes the catalogue entry's `type`, `slug`, `company`, `location`, `allInMarket`, with the reference's own `location` or `allInMarket` taking precedence
    - `titleMatches`: whole-word, case-insensitive match of every word of at least one configured title; `workplaceOfCard`: `workplace`, then `workplaceHint`, then unknown; `cityOf`, `locationMatches` (whole-word city segment, `allInMarket`) and `marketMatch` (known unaccepted workplace drops the card, accepted remote passes location, default accepted set is all three)
    - Escape regex metacharacters in titles and cities; never read `radiusMiles`
    - Use no Chrome, CDP or `playwright`
    - _Requirements: 2.1, 2.2, 2.3, 2.14, 3.13, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.9, 5.11_

  - [ ] 6.2 Add input validation and duplicate-entry detection to `runFeeds`
    - `runFeeds(ctx, { fetchImpl, catalogue })` returns a JSON error, sends no request and writes nothing when `search.employers` is missing or empty, when `search.titles` is empty, or when the catalogue load throws (a catalogue override replaces the file load)
    - Run `A.validateEmployers` and re-derive per-entry problems so only individually invalid entries are skipped; print every problem to stderr
    - Detect duplicate `type`+`slug` pairs case-insensitively in `runFeeds`, add one problem per repeat citing both entries' indexes, and skip every repeat so one request is sent per employer
    - The CLI block prints the JSON result and exits non-zero on an error result
    - _Requirements: 2.1, 2.11, 2.12, 3.7, 3.14, 4.2_

  - [ ] 6.3 Add the per-employer fetch loop and error handling to `runFeeds`
    - Process employers sequentially in profile order, one `board.fetch({ slug, company, timeoutMs: FETCH_TIMEOUT_MS, fetchImpl })` call each, with no retry
    - Replace `card.location` with the employer's `location` before matching; report a zero-card result as an `empty-feed` warning (a `kind`/`type`/`slug`/`message` object, not a Feed_Error)
    - Catch a Feed_Error per employer, record `code`, `message`, `status`, `retryAfter` plus `company`, `type` and `slug` (never headers or `.env` values), write nothing for that employer, and continue; after `rate-limited`, report each later employer of that type as `skipped-after-rate-limit` without a request
    - Return `ok: false` when any employer had a Feed_Error; the `empty-feed` warning does not change `ok`; the CLI exits 0 only when `ok` is true
    - _Requirements: 2.4, 2.5, 2.13, 2.15, 5.8, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11_

  - [ ] 6.4 Add storage, address, posting text and summary steps to `runFeeds`
    - Keep cards that pass `marketMatch`, strip `description` from each, and call `S.addJobs(ctx.paths, board, cards, { foundVia: 'feed:<type>:<slug>' })` once per employer; leave status `new` and already-tracked records untouched
    - Reload jobs after `addJobs`; for each added job set `resolvedAddress`, `addressResolved: true`, `addressSource: 'feed-description'` when `extractStreetAddress(description, cityHint)` finds an address, otherwise `addressResolved: false`; save with `S.saveJobs`
    - Call `PostingText.save(paths, jobs, jobId, description, 'feed')` for each new job with a non-empty description; a save error is reported with the `jobId` and does not remove the job; list empty-description jobs under `noDescription`; keep the `truncated` flag `save` records
    - List new jobs with `possibleDuplicateOf` under `possibleDuplicates` (jobId, pair, title, company, location), change no status, and leave `job.screen` untouched
    - Return per-employer `fetched`, `matched`, `added`, `alreadyTracked`, errors, warnings, totals, and `next: 'node scripts/screen_jobs.js'`
    - Prerequisite: `posting-text-screening` task 1.1 is done
    - _Requirements: 2.6, 2.7, 2.8, 2.9, 2.10, 5.10, 6.1, 6.2, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.5, 14.6_

  - [ ]* 6.5 Write unit tests in `test/feedmatch.test.js`
    - Title matching, location matching, `allInMarket`, location override, and remote handling against `search.workplace`, calling the exports of `scripts/fetch_feeds.js` directly
    - Assert that requiring the module does not call `getContext()`
    - _Requirements: 2.14, 11.6, 11.13_

  - [ ]* 6.6 Write an integration test in `test/fetch-feeds.test.js`
    - Temporary applicant folder with a Greenhouse employer and a Lever employer, stubbed fixtures through `runFeeds(ctx, { fetchImpl })`, and one pre-existing job from another board that shares a `dupKey` with a fetched card
    - Assert new jobs in `jobs.json`, no `description` field on any record, posting text saved with source `feed`, `possibleDuplicateOf` set to the pre-existing job, and a second run that adds nothing
    - Assert one request per employer, a duplicate employer entry sending one request, and a non-zero `ok: false` result for a stubbed 404
    - _Requirements: 11.5, 11.10, 11.11, 11.13_

  - [ ]* 6.7 Write property tests for matching
    - File: `test/prop-feeds-match.test.js`
    - **Property 18: Catalogue_Reference resolution prefers the reference's own `location`/`allInMarket`**
    - **Property 21: Market_Match is title-matching AND (location-matching OR accepted-remote), with each sub-rule holding independently**
    - **Validates: Requirements 3.13, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.9**

  - [ ]* 6.8 Write property tests for the fetch run
    - File: `test/prop-feeds-run.test.js`
    - **Property 8: Employers are processed in profile order, one `fetch` call per employer (with `timeoutMs`), and results are reported per employer**
    - **Property 9: Only cards passing Market_Match are merged, through `addJobs`, with `foundVia` recorded**
    - **Property 10: No stored Feed_Job record ever contains a `description` field**
    - **Property 11: New Feed_Jobs start as `new`, and a previously tracked `nativeId` is never altered**
    - **Property 12: The run summary's counts are internally consistent**
    - **Property 13: Missing or empty required profile fields block all network access and all writes**
    - **Property 14: Exit/`ok` status reflects Feed_Errors only, never `empty-feed` warnings, and every employer is still attempted**
    - **Property 19: An employer with any validation problem is skipped, and every other valid employer still runs**
    - **Property 22: An employer's `location` override replaces every one of its cards' location text before matching and storage; kept cards retain their workplace fields; `radiusMiles` never affects Market_Match**
    - **Property 33: Each HTTP failure mode maps to its required Feed_Error code, with the right extra fields, and a rate limit on one type halts only that type**
    - **Property 34: Every reported error identifies the employer, never leaks headers or `.env` values, and a failed employer writes nothing**
    - **Validates: Requirements 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.15, 3.7, 3.14, 5.8, 5.10, 5.11, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 11.11**

  - [ ]* 6.9 Write property tests for stored job data
    - File: `test/prop-feeds-store.test.js`
    - **Property 23: A description-embedded street address near the job's city sets `resolvedAddress`/`addressResolved`/`addressSource`; its absence sets only `addressResolved: false`**
    - **Property 31: Posting text is saved with source `feed` for every new Feed_Job with a non-empty description, a save failure never drops the job, and an empty description is listed under `noDescription`, all without touching already-tracked jobs or running screening**
    - **Property 32: Duplicate detection reuses `Job_Store.addJobs` unmodified, reports the pair without changing any status, and `company`/`ats`/`afterApply` are stored exactly as specified**
    - Stub `PostingText.save` to throw for part of Property 31
    - **Validates: Requirements 6.1, 6.2, 7.1, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.5**

- [ ] 7. Update steering docs
  - [ ] 7.1 Create `.kiro/steering/board-employer-feeds.md`
    - Same front matter keys as the other `board-*.md` files
    - Cover: what a Feed_Board is, the `search.employers` fields, how to find and verify a slug, the endpoint differences of the three feeds, each Feed_Error code with its action, the `city-centroid` commute behavior, `commute.requireStreetAddress` and `needsAddress` handling, and `--set-address`
    - State that posting-text auto-save on `pw.js read` does not apply to feed boards, and that feed postings reach the job store only through `scripts/fetch_feeds.js`, not `pw.js search` or `pw.js extractJobs`
    - Cover the apply handoff: ATS playbook section C for Lever, G for Greenhouse, L for Ashby; start at `ats.url`; set `applying:reached-ats`; `policies.submit` unchanged
    - _Requirements: 9.3, 9.4, 12.1, 14.7, 14.8, 14.9_

  - [ ] 7.2 Update `.kiro/steering/job-hunting.md` and `.kiro/steering/job-search.md`
    - job-hunting: add `scripts/fetch_feeds.js` and the feed board modules to the file map; state that feed boards need no Chrome and are not valid arguments to `pw.js`; state that `fetch_feeds.js` and other scripts that write `jobs.json` must not run at the same time
    - job-search: describe `node scripts/fetch_feeds.js` as a discovery step before or alongside board searches, followed by `screen_jobs.js`, `check_commute.js`, and `check_commute.js --set-address` for jobs flagged `needsAddress`; document `commute.requireStreetAddress`
    - _Requirements: 12.2, 12.3, 14.9_

  - [ ] 7.3 Update `.kiro/steering/adding-a-job-board.md` and `.kiro/steering/ats-playbooks.md`
    - adding-a-job-board: describe the feed kind (required fields, the `fetch(query)` contract and Feed_Card shape, Feed_Error codes, that one shared doc may cover several feed modules, `_template-feed.js`, and testing with a stubbed HTTP function)
    - ats-playbooks: add only a one-line pointer where Requirement 9.3 needs it; leave `job-application.md` unchanged
    - _Requirements: 9.3, 12.4, 12.5_

- [ ] 8. Final checkpoint - Ensure all tests pass
  - Run `npm test`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- The 34 correctness properties in design.md are grouped into seven property-test files: `prop-feeds-registry` (1 to 3), `prop-feeds-boards` (4 to 7), `prop-feeds-config` (15, 16, 17, 20, 29), `prop-feeds-match` (18, 21), `prop-feeds-run` (8 to 14, 19, 22, 33, 34), `prop-feeds-store` (23, 31, 32), `prop-feeds-commute` (24 to 28, 30). Each property is its own `test(...)` block inside its file, tagged with its feature name and number.
- The matching functions live in `scripts/fetch_feeds.js` and are exported from it, as in the design. Requiring it never calls `getContext()`.
- Task 4.2 changes the destination for every job with no address only through `destinationFor`: a feed job gets `city-centroid`, and every other board keeps `zip-centroid`
- Only tasks 6.4, 6.6, 6.8 and 6.9 need `posting-text-screening` task 1.1 finished first

## Task Dependency Graph

Cross-spec ordering is not encoded in the waves below. `posting-text-screening` task 1.1 must be finished before wave 8 (task 6.4) and the posting-text tests in wave 9. The `gig-and-spam-filter` spec also edits `show()` in `scripts/applicant.js`, on different lines from task 3.2, so the two can land in either order.

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1", "2.2", "2.3", "3.1", "3.3", "4.1"] },
    { "id": 1, "tasks": ["1.3", "1.4", "1.5", "2.4", "2.5", "3.2", "3.4", "4.2", "4.4", "4.5"] },
    { "id": 2, "tasks": ["1.6", "3.5", "3.6", "4.3", "4.6", "4.8", "4.9"] },
    { "id": 3, "tasks": ["4.7", "4.10"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["6.2", "6.5", "6.7"] },
    { "id": 7, "tasks": ["6.3"] },
    { "id": 8, "tasks": ["6.4"] },
    { "id": 9, "tasks": ["6.6", "6.8", "6.9", "7.1", "7.2", "7.3"] },
    { "id": 10, "tasks": ["8"] }
  ]
}
```
