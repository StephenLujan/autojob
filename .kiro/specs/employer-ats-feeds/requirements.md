# Requirements Document

## Introduction

This feature adds a second way to find jobs: reading the public job feeds that employers' applicant tracking systems (Greenhouse, Lever, Ashby) publish over plain HTTP. A new standalone script, `scripts/fetch_feeds.js`, reads the active applicant's list of employers, asks one Feed_Board module per ATS type for that employer's postings, keeps the postings that match the applicant's titles, locations and workplace types, and merges them into `jobs.json` through `scripts/lib/jobstore.js`. No Chrome and no CDP connection are involved. `scripts/pw.js` changes only in how it looks up a board (Requirement 14). The feature also adds an opt-in, per-applicant strict mode that excludes every job without a street address from the commute check (Requirement 13).

Sequencing: this spec and `gig-and-spam-filter` both edit `show()` in `scripts/applicant.js`. The two specs touch different lines, so they can land in either order.

Facts about the existing code that these requirements rely on:

- `scripts/lib/boards.js` currently requires every board to define `accountUrl`, `extractCards` and `jobUrl`, and requires `searchUrl` or `searchFormUrl`. `pw.js` calls `board.accountUrl` (`session`), `board.searchUrl` (`search`) and `board.extractCards` (`extractJobs`), so a feed board must never be reachable from the default browser flow.
- `jobstore.addJobs(paths, board, cards, extra)` skips cards already tracked, computes `dupKey` (normalized title, company and first comma segment of location) and sets `possibleDuplicateOf` on a new card whose `dupKey` matches an existing job. It stores any card field that is not reserved.
- `jobs.js annotate` and `jobs.js set` store `--ats-type`, `--ats-url` and `--req-id` as `job.ats = { type, url, reqId }`.
- `check_commute.js` runs `getContext()` and `main()` when it is loaded, so nothing in it can be imported by a test today. Its `checkAndStore(jobs, job)` routes to `resolvedAddress`, then `address`, then `"<company>, <location>"` with precision `zip-centroid`. The `route()` function calls the Routes API through the global `fetch`. A route error is caught in `checkAndStore` and stored as `reachable: null` with the error message as `reason`. The default scope skips any job that already has a `commute` record. A job is unreachable when no route is found or the route exceeds the limit. Jobs whose `workplace` is `remote` or whose location starts with "Remote" are skipped. `--set-address` writes `resolvedAddress`, `addressResolved: true` and `addressSource: 'manual-lookup'`, then routes with precision `street`. `lib/commute.js` `workplaceOf` reads `job.workplace`, then `job.workplaceHint`.
- `lib/commute.js` `rejudge(cfg, commute, workplace)` returns the record unchanged when `commute.minutes == null`, and otherwise re-runs `judge`, which can turn any record with minutes into `reachable: false`. `jobstore.annotate` calls it when `jobs.js annotate --workplace` is run.
- `jobs.js` `commuteBadge` shows `(zip!)` for any reachable record whose precision is not `street`, and `X <reason>` for `reachable: false`. `jobs.js stats` counts `reachableStreet`, `reachableZipOnly`, `unreachable`, `unchecked` and `error`. `jobs.js list --reachable` keeps `commute.reachable === true`.
- `lib/applicant.js` has no profile validation function today. The profile `commute` block is validated nowhere; `scripts/applicant.js` `show` builds `problems` itself.
- `resolve_addresses.js` drives Chrome to each job page. Its default scope skips a job whose `addressResolved` is not `undefined`, and skips a job whose `commute` exists and has a falsy `reachable`. It writes `addressResolved: false` when a page has no street address. Only `resolve_addresses.js` and `check_commute.js` read or write `addressResolved`; `jobs.js`, `lib/jobstore.js` and the steering docs do not, so `addressResolved: false` is not treated as a failure anywhere else.
- `lib/postingtext.js` and its `save(paths, jobs, jobId, rawText, source)` function are specified in `.kiro/specs/posting-text-screening`, not yet implemented. That spec's requirement 3.4 defines the source `feed` and the size cap. This feature depends on that module and does not add or change any source.

Out of scope: Workday and iCIMS feeds, splitting the repository into separate skills or setup packages, and discovery through JobSpy or other scrapers.

## Glossary

- **Feed_Fetcher**: The script `scripts/fetch_feeds.js`.
- **Feed_Board**: A board module in `scripts/boards/` with `kind: 'feed'` that reads an ATS's public posting feed over HTTP through a `fetch(query)` function and has no browser behavior. The three Feed_Boards are `greenhouse`, `lever` and `ashby`.
- **Feed_Template**: The file `scripts/boards/_template-feed.js`, the interface template for a Feed_Board, next to the existing `_template.js` for browser boards.
- **Board_Registry**: The module `scripts/lib/boards.js`.
- **Strict_Mode**: The state in which `profile.commute.requireStreetAddress` is `true`.
- **Applicant_Module**: The module `scripts/lib/applicant.js`.
- **Applicant_CLI**: The script `scripts/applicant.js`, whose `show` command prints `problems`.
- **Job_Store**: The module `scripts/lib/jobstore.js`.
- **Posting_Text_Store**: The module `scripts/lib/postingtext.js`.
- **Commute_Checker**: The script `scripts/check_commute.js`.
- **Address_Resolver**: The script `scripts/resolve_addresses.js`.
- **Employer_Entry**: One element of `profile.search.employers`: `{ type, slug, company, location?, allInMarket? }`, or a Catalogue_Reference.
- **Slug**: The employer's identifier in its ATS feed URL (for example `acme` in `boards.greenhouse.io/acme`).
- **Employer_Catalogue**: An optional shared JSON file at `scripts/lib/data/employer-catalogue.json`, listing verified employers as `{ name, type, slug, company, location?, allInMarket?, verifiedDate }`.
- **Catalogue_Reference**: An Employer_Entry of the form `{ ref: "<catalogue name>" }` with optional `location` and `allInMarket` overrides.
- **Feed_Card**: The normalized posting a Feed_Board returns: `nativeId`, `title`, `company`, `location`, `salary`, `url`, `description` (plain text), `workplace` (when the feed gives a structured value), `workplaceHint` (when only the location text suggests it), and `ats` (`{ type, url, reqId? }`).
- **Feed_Job**: A job record in `jobs.json` whose board satisfies `Boards.get(job.board).kind === 'feed'`.
- **Feed_Error**: An error object with a `code` (`not-found`, `rate-limited`, `http-error`, `network`, `timeout`, `invalid-response`), the `type`, the `slug`, and the HTTP status when one exists.
- **Market_Match**: The decision that a Feed_Card's title, location and workplace fit the applicant's `profile.search` settings (Requirement 5).
- **Street_Address**: An address that `lib/address.js` `extractStreetAddress` accepts.
- **Has_Street_Address**: The condition that a job has a non-empty `resolvedAddress` or a non-empty `address`, the two fields from which `check_commute.js` derives `precision: 'street'`.
- **Provisional_Record**: A `commute` record with `reachable: null`, `needsAddress: true`, and a `reason` that starts with `Provisional:`.
- **Strict_Rejection**: A `commute` record with `reachable: false`, `needsAddress: true`, `precision: null`, and a `reason` that names `commute.requireStreetAddress`.

## Requirements

### Requirement 1: Feed board modules and registry support

**User Story:** As a maintainer, I want feed boards to be a registered kind of board that needs no browser fields, so that I can add an ATS feed without breaking the browser-driven boards.

#### Acceptance Criteria

1. THE Board_Registry SHALL accept a board module with `kind: 'feed'` that defines `id`, `name`, `hosts` and `fetch`, without requiring `accountUrl`, `extractCards`, `searchUrl` or `searchFormUrl`.
2. THE Board_Registry SHALL treat a module without a `kind` field as `kind: 'browser'` and keep the existing required fields and checks for it unchanged.
3. IF a module with `kind: 'feed'` omits `id`, `name`, `hosts` or `fetch`, THEN THE Board_Registry SHALL throw an error that names the module file and the missing fields.
4. THE Board_Registry SHALL fill the missing browser fields of a Feed_Board with `null` defaults and `jobUrl` with a function that returns an empty string, so that `Boards.get(id)` returns a complete object for every board.
5. THE Board_Registry SHALL expose `feedBoards()` and `browserBoards()`, each returning the boards of that kind.
6. THE Board_Registry SHALL exclude Feed_Boards from the list `enabledIds(profile)` returns, including when `profile.search.boards` is absent.
7. THE Board_Registry SHALL keep `list()`, `ids()`, `get(id)` and `forUrl(url)` working for Feed_Boards, so that a Feed_Board's `hosts` identify its job URLs.
8. THE Feed_Board modules `greenhouse`, `lever` and `ashby` SHALL each be a file in `scripts/boards/` whose name matches its `id`.
9. THE Feed_Board SHALL return from `fetch(query)` an array of Feed_Cards for the employer named by `query.slug` and `query.company`, with every `nativeId` equal to the id the ATS feed gives that posting.
10. THE Feed_Board SHALL convert the ATS's HTML or rich-text description to plain text with tags removed and character entities decoded, and place it in `description`.
11. THE Feed_Board SHALL set `url` to the public posting URL and `ats.url` to the URL where the application form opens.
12. THE Feed_Board SHALL set `ats.type` to `Greenhouse`, `Lever` or `Ashby`, matching the section names in `.kiro/steering/ats-playbooks.md`, and set `ats.reqId` only when the feed provides a requisition identifier.
13. WHERE the ATS feed gives a structured workplace value (remote flag or workplace type), THE Feed_Board SHALL map it to `workplace` using the values `remote`, `hybrid` or `onsite`.
14. WHERE the ATS feed gives only a location string, THE Feed_Board SHALL set `workplaceHint` to `remote` when the location text contains the word "remote", and otherwise leave both workplace fields unset.
15. THE Board_Registry SHALL export `getBrowser(id)`, which returns the same object as `get(id)` for a browser board, and which throws an error with the message `<id> is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser` for the id of a Feed_Board.
16. THE Board_Registry loader SHALL accept either a directory path or a module-validation function together with a list of in-memory modules, so that tests build a registry without reading `scripts/boards/`.
17. THE repository SHALL contain the Feed_Template `scripts/boards/_template-feed.js`, which documents the Feed_Board fields, the `fetch(query)` contract, the Feed_Card shape and the Feed_Error codes, and THE Board_Registry SHALL skip files whose names start with `_` in the same way it skips `_template.js`.
18. THE `fetch` function of a Feed_Board SHALL receive `query` containing `slug`, `company`, `timeoutMs` and `fetchImpl`, and SHALL apply `timeoutMs` to its HTTP request.
19. IF a Feed_Board's response mapping throws an error that is not a Feed_Error, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `invalid-response`.

### Requirement 2: Standalone fetch script that does not use the browser

**User Story:** As an applicant, I want to pull postings from my chosen employers with one command and without a signed-in Chrome, so that discovery works while Chrome is closed.

#### Acceptance Criteria

1. WHEN the user runs `node scripts/fetch_feeds.js`, THE Feed_Fetcher SHALL resolve the applicant through `getContext()`, so that `--applicant <id>` selects the applicant as it does for every other script.
2. THE Feed_Fetcher SHALL perform its work without launching Chrome, connecting over CDP, or requiring `playwright`.
3. THE feature SHALL change `scripts/pw.js` only in how it looks up a board (Requirement 14), and THE Feed_Fetcher SHALL not require or call `pw.js`.
4. WHEN the Feed_Fetcher processes an employer, THE Feed_Fetcher SHALL call the `fetch(query)` function of the Feed_Board whose `id` equals the Employer_Entry `type`, with the employer's `slug` and `company`, and SHALL apply location filtering itself after the call (Requirement 5).
5. THE Feed_Fetcher SHALL process employers one at a time, in the order of `profile.search.employers`.
6. THE Feed_Fetcher SHALL merge the Feed_Cards that pass Market_Match into `jobs.json` by calling `Job_Store.addJobs(paths, board, cards, extra)` once per employer, with `extra.foundVia` set to `feed:<type>:<slug>`.
7. THE Feed_Fetcher SHALL remove `description` from every card before passing it to `addJobs`, so that `jobs.json` holds no posting body.
8. THE Feed_Fetcher SHALL leave the status of every new Feed_Job as `new`, so that shortlisting and status changes continue to go through `node scripts/jobs.js`.
9. WHEN a Feed_Card has the same `nativeId` as an already tracked job of that board, THE Feed_Fetcher SHALL leave the tracked record unchanged.
10. WHEN a run finishes, THE Feed_Fetcher SHALL print one JSON object containing, per employer, the counts `fetched`, `matched`, `added` and `alreadyTracked`, the list of Feed_Errors, and the totals across employers.
11. IF `profile.search.employers` is missing or empty, THEN THE Feed_Fetcher SHALL print a JSON error that tells the user to add employers to the profile, write nothing, and exit with a non-zero code.
12. IF `profile.search.titles` is empty, THEN THE Feed_Fetcher SHALL print a JSON error that names `profile.search.titles`, send no HTTP request, write nothing, and exit with a non-zero code.
13. WHEN every employer completes without a Feed_Error, THE Feed_Fetcher SHALL exit with code 0, and WHEN any employer produced a Feed_Error, THE Feed_Fetcher SHALL exit with a non-zero code after processing the remaining employers. The `empty-feed` warning (Requirement 10.8) is not a Feed_Error and SHALL not change the exit code.
14. THE Feed_Fetcher SHALL call `getContext()` only when `scripts/fetch_feeds.js` is run directly, and SHALL export `runFeeds(ctx, { fetchImpl, ... })`, which performs a full run for the given context, makes every HTTP request through `fetchImpl`, and returns the run summary, so that tests run it without network access and without an applicant profile on disk.
15. WHEN the Feed_Fetcher calls a Feed_Board's `fetch(query)`, THE Feed_Fetcher SHALL pass `timeoutMs` of 20000 in `query`.

### Requirement 3: Employer configuration and validation

**User Story:** As an applicant, I want to list the employers I care about in my profile, so that the fetch script knows which feeds to read.

#### Acceptance Criteria

1. THE Applicant_Module SHALL export `validateEmployers(profile, catalogue)`, which returns an array of problem strings and never throws.
2. WHEN `profile.search.employers` is present and is not an array, THE `validateEmployers` function SHALL return a problem that names `search.employers`.
3. THE `validateEmployers` function SHALL report an Employer_Entry whose `type` is not `greenhouse`, `lever` or `ashby`, and list the allowed values in the problem text.
4. THE `validateEmployers` function SHALL report an Employer_Entry whose `slug` does not match `^[A-Za-z0-9][A-Za-z0-9_.-]*$`, so that a slug can never alter the request path.
5. THE `validateEmployers` function SHALL report an Employer_Entry that has no non-empty `company` string, unless the entry is a Catalogue_Reference.
6. THE `validateEmployers` function SHALL report an Employer_Entry whose `location` is present and is not a non-empty string, and one whose `allInMarket` is present and is not a boolean.
7. THE `validateEmployers` function SHALL report two Employer_Entries with the same `type` and `slug` (compared case-insensitively) once per duplicated pair, and THE Feed_Fetcher SHALL skip every repeat of an entry so that it sends one request per employer.
8. THE `validateEmployers` function SHALL report an Employer_Entry containing a key other than `type`, `slug`, `company`, `location`, `allInMarket` or `ref`.
9. THE `validateEmployers` function SHALL report a Catalogue_Reference whose `ref` is not a `name` in the Employer_Catalogue, and list the known names in the problem text.
10. WHEN the Employer_Catalogue file does not exist, THE Feed_Fetcher and THE Applicant_CLI SHALL treat the catalogue as empty without error.
11. THE Applicant_CLI `show` command SHALL append the problems from `validateEmployers` to its `problems` array.
12. IF the raw `profile.search.boards` list contains the id of a Feed_Board, THEN THE Applicant_CLI `show` command SHALL add a problem that says feed boards are driven by `search.employers` and must be removed from `search.boards`.
13. WHEN the Feed_Fetcher resolves a Catalogue_Reference, THE Feed_Fetcher SHALL use the catalogue entry's `type`, `slug`, `company`, `location` and `allInMarket`, with any `location` or `allInMarket` on the reference taking precedence.
14. IF validation reports any problem for an Employer_Entry, THEN THE Feed_Fetcher SHALL print each problem, skip that entry, and process the valid entries.
15. THE `applicants/_template/profile.js` file SHALL contain a commented `employers: []` example under `search`, documenting `type`, `slug`, `company`, `location` (replaces the feed's location text for every posting of that employer), `allInMarket` (when true, every posting of that employer counts as inside the applicant's locations), and the `{ ref }` form.

### Requirement 4: Employer catalogue

**User Story:** As an operator, I want a shared list of employers whose slugs I have verified, so that applicants can reuse them by name instead of rediscovering slugs.

#### Acceptance Criteria

1. WHERE the file `scripts/lib/data/employer-catalogue.json` exists, THE Feed_Fetcher SHALL load it as an array of catalogue entries.
2. IF the Employer_Catalogue file is not valid JSON or is not an array, THEN THE Feed_Fetcher SHALL print an error that names the file and exit with a non-zero code before sending any HTTP request.
3. THE Employer_Catalogue loader SHALL reject an entry that lacks `name`, `type`, `slug` or `company`, and report the entry's position in the file.
4. THE Employer_Catalogue loader SHALL compare catalogue names case-insensitively and report duplicate names.
5. THE Employer_Catalogue SHALL store a `verifiedDate` in `YYYY-MM-DD` form on each entry, recording when a person last confirmed the slug returns postings.
6. THE Employer_Catalogue loader SHALL take the file path as a parameter, with `scripts/lib/data/employer-catalogue.json` as the default, so that tests load a catalogue from a temporary directory.

### Requirement 5: Title, location and workplace matching

**User Story:** As an applicant, I want only postings that fit my titles, locations and workplace types to enter my job list, so that the list stays short enough to review.

#### Acceptance Criteria

1. WHEN the Feed_Fetcher evaluates a Feed_Card, THE Feed_Fetcher SHALL mark the card as matching on title when every whitespace-separated word of at least one `profile.search.titles` entry appears in the card title as a whole word, compared case-insensitively.
2. WHEN the Feed_Fetcher evaluates a Feed_Card, THE Feed_Fetcher SHALL determine its workplace as `workplace`, else `workplaceHint`, else unknown.
3. IF a Feed_Card's workplace is known and is not in `profile.search.workplace`, THEN THE Feed_Fetcher SHALL drop the card.
4. WHERE `profile.search.workplace` is absent, THE Feed_Fetcher SHALL treat all of `remote`, `hybrid` and `onsite` as accepted.
5. WHEN a Feed_Card's workplace is `remote` and `remote` is accepted, THE Feed_Fetcher SHALL keep the card regardless of its location text.
6. WHEN a Feed_Card is not remote and its employer has `allInMarket: true`, THE Feed_Fetcher SHALL treat the card as matching on location.
7. WHEN a Feed_Card is not remote and its employer does not have `allInMarket: true`, THE Feed_Fetcher SHALL mark the card as matching on location when the card's location text contains, as a whole word compared case-insensitively, the city segment (text before the first comma) of at least one `profile.search.locations` entry.
8. WHERE an Employer_Entry has `location`, THE Feed_Fetcher SHALL replace the feed's location text with that value for every Feed_Card of that employer before location matching and before storage.
9. THE Feed_Fetcher SHALL keep a Feed_Card only when it matches on title and matches on location or is remote and accepted.
10. THE Feed_Fetcher SHALL store a kept card's `workplace` and `workplaceHint` fields on the Feed_Job so that `lib/commute.js` `workplaceOf` and `check_commute.js` can use them.
11. THE Feed_Fetcher SHALL leave the radius and distance judgement to the Commute_Checker and not apply `profile.search.radiusMiles` itself.

### Requirement 6: Commute handling for postings without a street address

**User Story:** As an applicant, I want feed jobs that list only a city to be flagged for an address instead of silently rejected, so that I do not lose good jobs to a rough estimate.

#### Acceptance Criteria

1. WHEN the Feed_Fetcher stores a new Feed_Job and the plain-text description contains a Street_Address near the job's city (per `extractStreetAddress(text, cityHint)`), THE Feed_Fetcher SHALL set `resolvedAddress` to that address, `addressResolved` to `true`, and `addressSource` to `feed-description`.
2. WHEN the Feed_Fetcher stores a new Feed_Job and the description contains no Street_Address, THE Feed_Fetcher SHALL set `addressResolved` to `false`, so that `resolve_addresses.js` does not open a browser page for the job in its default scope.
3. WHEN a Feed_Job has no `resolvedAddress` and no `address`, and Strict_Mode is off, THE Commute_Checker SHALL route to the job's location text alone and not prefix the company name, and SHALL record `precision: 'city-centroid'`. The Commute_Checker SHALL identify a Feed_Job by `Boards.get(job.board).kind === 'feed'`.
4. WHEN a Feed_Job with `precision: 'city-centroid'` is routed and the estimate is within the applicant's limit, THE Commute_Checker SHALL record `reachable: true`, so that `jobs.js` marks it provisional through a badge that differs from the `(zip!)` badge (Requirement 6.11).
5. IF a Feed_Job with `precision: 'city-centroid'` is routed and the estimate exceeds the limit, the route has too many transfers, or no route is found, THEN THE Commute_Checker SHALL record a Provisional_Record whose `reason` states the estimate and the missing street address.
6. WHEN `check_commute.js --set-address <jobId> "<address>"` is run for a Feed_Job, THE Commute_Checker SHALL judge the job with `precision: 'street'`, strictly, and clear `needsAddress`.
7. WHILE a Feed_Job has `workplace: 'remote'` or a location that starts with "Remote", THE Commute_Checker SHALL skip the job as it does for every other board.
8. WHILE Strict_Mode is off, THE Commute_Checker SHALL leave the routing, judging and recording behavior for jobs from non-feed boards unchanged: the destination `"<company>, <location>"` with `precision: 'zip-centroid'`, and `reachable: false` for a route that exceeds the limit or is not found.
9. THE `jobs.js list --reachable` command SHALL continue to list only jobs with `reachable === true`, so that a Feed_Job with `needsAddress` is not shown there until its address is supplied.
10. WHEN `jobs.js annotate --workplace` calls `commute.rejudge` for a job whose stored `commute` is a Provisional_Record or has `precision: 'city-centroid'`, THE `rejudge` function SHALL return `reachable: true` when the stored estimate fits the confirmed workplace limit, and otherwise SHALL return a Provisional_Record, and SHALL never return `reachable: false` for that job. WHEN the stored `commute` is a Strict_Rejection, THE `rejudge` function SHALL return it unchanged.
11. THE `jobs.js` `commuteBadge` function SHALL show `(city!)` after the minutes for a reachable record with `precision: 'city-centroid'`, SHALL keep `(zip!)` for `precision: 'zip-centroid'`, and SHALL show `? <reason>` for a Provisional_Record.
12. IF the Routes API call throws for a Feed_Job that lacks Has_Street_Address and Strict_Mode is off, THEN THE Commute_Checker SHALL store a Provisional_Record, with the error message in the `reason` after the `Provisional:` prefix, and `precision: 'city-centroid'`. The Commute_Checker SHALL keep storing `reachable: null` with the bare error message for a thrown routing error on any other job.

### Requirement 7: Full descriptions in the posting text store

**User Story:** As an applicant, I want each fetched posting's full description saved, so that screening filters and the apply step read the real posting instead of a card.

#### Acceptance Criteria

1. WHEN the Feed_Fetcher adds a new Feed_Job and its Feed_Card has a non-empty description, THE Feed_Fetcher SHALL call `Posting_Text_Store.save(paths, jobs, jobId, description, 'feed')` with `jobs` freshly loaded after `addJobs` has saved.
2. IF a Feed_Card's description is longer than the Posting_Text_Store size cap, THEN THE Feed_Fetcher SHALL save the description through `Posting_Text_Store.save` with source `feed`, which stores the text truncated, and THE Feed_Fetcher SHALL keep the `truncated` flag that `save` records in the posting text metadata. The source `feed` and the size cap are defined in requirement 3.4 of the posting-text-screening spec.
3. IF `Posting_Text_Store.save` throws for a job, THEN THE Feed_Fetcher SHALL report the error with the `jobId`, keep the Feed_Job, and continue with the next job.
4. IF a new Feed_Job's description is empty, THEN THE Feed_Fetcher SHALL list the `jobId` in the run summary under `noDescription` and keep the Feed_Job.
5. THE Feed_Fetcher SHALL leave the posting text of already tracked jobs untouched.
6. THE Feed_Fetcher SHALL not run any screening filter, and the run summary SHALL tell the user to run `node scripts/screen_jobs.js` next.

### Requirement 8: Cross-board duplicate detection

**User Story:** As an applicant, I want to know when a fetched posting is the same job as one I found on Indeed or MWEJobs, so that I do not apply twice.

#### Acceptance Criteria

1. THE Feed_Fetcher SHALL add jobs only through `Job_Store.addJobs`, so that `dupKey` and `possibleDuplicateOf` are computed by the existing code.
2. WHEN a new Feed_Job receives `possibleDuplicateOf`, THE Feed_Fetcher SHALL list the pair (`jobId`, `possibleDuplicateOf`) with title, company and location in the run summary under `possibleDuplicates`.
3. THE Feed_Fetcher SHALL not mark any job `skipped` or change any status because of a possible duplicate.
4. THE Feed_Fetcher SHALL pass `company` from the Employer_Entry unchanged into each card, so that the `dupKey` company segment is the applicant's chosen name.

### Requirement 9: Handoff to the apply flow

**User Story:** As an applicant, I want fetched jobs to arrive with their ATS type and apply URL already recorded, so that the apply step goes straight to the right playbook.

#### Acceptance Criteria

1. THE Feed_Fetcher SHALL store on every new Feed_Job `ats = { type, url }` and, when the feed provides one, `reqId`, using the same shape that `jobs.js annotate --ats-type --ats-url --req-id` produces.
2. WHEN `jobs.js next` or `jobs.js show` presents a Feed_Job, THE job record SHALL show its `ats` object without any change to `scripts/jobs.js`.
3. THE steering text for Feed_Boards SHALL direct the apply flow to section C (Lever) or section G (Greenhouse) of `.kiro/steering/ats-playbooks.md` according to `ats.type`, and to section L (Unknown ATS) for `Ashby`.
4. THE steering text for Feed_Boards SHALL state that the apply flow starts at `ats.url` and sets `applying:reached-ats` with `jobs.js set`, and that the submit policy in `profile.policies.submit` applies unchanged.
5. THE Feed_Fetcher SHALL leave `afterApply` empty for Feed_Boards, because the posting is on the employer's own ATS.

### Requirement 10: Error reporting without hidden retries

**User Story:** As an applicant, I want a clear message when a feed fails, so that I can fix the slug or wait, instead of the script quietly retrying or hiding the failure.

#### Acceptance Criteria

1. THE Feed_Fetcher SHALL send at most one HTTP request per employer per run, and SHALL not retry any request.
2. IF the ATS answers HTTP 404, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `not-found`, and the Feed_Fetcher SHALL report the `type`, the `slug` and a message that the slug is probably wrong.
3. IF the ATS answers HTTP 429, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `rate-limited`, including the `Retry-After` header value when present.
4. WHEN a Feed_Error with `code: 'rate-limited'` occurs for a Feed_Board, THE Feed_Fetcher SHALL send no further request to that Feed_Board in the run and SHALL list each unprocessed employer of that type as `skipped-after-rate-limit`.
5. IF the ATS answers any other non-2xx status, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `http-error` and which carries the status code.
6. IF the request fails before a response arrives, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `network`, and IF the request exceeds 20 seconds, THEN THE Feed_Board SHALL reject with `code: 'timeout'`.
7. IF the response body is not valid JSON or lacks the posting list the Feed_Board expects, THEN THE Feed_Board SHALL reject with a Feed_Error whose `code` is `invalid-response`.
8. IF a Feed_Board returns zero Feed_Cards before matching, THEN THE Feed_Fetcher SHALL report an `empty-feed` warning for that employer that names the `type` and `slug` and says the employer may have no openings or the slug may be wrong. The warning is not a Feed_Error, is listed separately from the Feed_Errors, and SHALL not change the exit code.
9. WHEN a Feed_Error occurs for one employer, THE Feed_Fetcher SHALL continue with the next employer, except as Requirement 10.4 specifies.
10. THE Feed_Fetcher SHALL not write to `jobs.json` for an employer whose request failed.
11. THE Feed_Fetcher SHALL include in every reported error the employer's `company`, `type` and `slug`, and SHALL not include the request headers or any value from `.env`.

### Requirement 11: Unit tests without network access

**User Story:** As a maintainer, I want tests that never touch the network, so that `npm test` is fast and repeatable.

#### Acceptance Criteria

1. THE test suite SHALL run through `npm test` using `node:test` with files in `test/`, and each test that writes files SHALL use a directory created with `fs.mkdtempSync`.
2. THE Feed_Boards SHALL obtain HTTP responses through an injectable function, and every test SHALL supply a stub for it that returns recorded fixture responses.
3. THE tests SHALL replace `globalThis.fetch` with a function that throws, for the duration of each feed test, so that an unstubbed request fails the test.
4. THE tests SHALL cover, for each of the three Feed_Boards, parsing a fixture feed into Feed_Cards, including plain-text conversion of the description and the ATS mapping of `workplace`, `ats.type` and `ats.reqId`.
5. THE tests SHALL cover each Feed_Error code in Requirement 10 with a stubbed response, the `empty-feed` warning, and the assertion that exactly one request is sent per employer.
6. THE tests SHALL cover title matching, location matching, `allInMarket`, location override, and remote handling against `profile.search.workplace` (Requirement 5).
7. THE tests SHALL cover the Board_Registry accepting a Feed_Board without browser fields, rejecting one without `fetch`, and excluding Feed_Boards from `enabledIds`.
8. THE tests SHALL cover `validateEmployers` for each problem listed in Requirement 3.
9. THE tests SHALL cover the Commute_Checker's `city-centroid` outcomes in Requirement 6, including the `rejudge` guard, the thrown-error Provisional_Record and the `(city!)` badge, and the unchanged `zip-centroid` and `reachable: false` outcomes for a non-feed job, with the Routes API call injected as a stub function that records its calls.
10. THE tests SHALL cover a full `fetch_feeds` run on a temporary applicant folder: new jobs in `jobs.json`, posting text saved with source `feed`, `possibleDuplicateOf` set against a pre-existing job from another board, and a second run adding nothing.
11. THE tests SHALL assert that no stored `jobs.json` record contains a `description` field.
12. THE tests SHALL cover Strict_Mode as Requirement 13 specifies, with the Routes API stub asserting zero calls for a job without Has_Street_Address, for both a feed job and a non-feed job.
13. THE tests SHALL run without network access and without an applicant profile on disk: they build the registry from in-memory modules, load the catalogue from a temporary path, call `runFeeds(ctx, { fetchImpl })` with a hand-built context, and pass the commute configuration and the Routes stub to the Commute_Checker functions directly.
14. THE tests SHALL cover `Boards.getBrowser` for a browser id and a feed id, `validateCommute`, and the `show` handling of Requirement 14 for unknown, feed and browser board ids.

### Requirement 12: Steering documentation

**User Story:** As an agent working in this repository, I want the steering docs to describe the feed flow, so that I use `fetch_feeds.js` correctly and know when it applies.

#### Acceptance Criteria

1. THE repository SHALL contain `.kiro/steering/board-employer-feeds.md` with the same front matter keys as the other `board-*.md` files, covering: what a Feed_Board is, the `search.employers` fields, how to find and verify a slug, the three endpoints' differences, the Feed_Error codes with the action for each, the commute behavior of Requirement 6, and the handoff of Requirement 9.
2. THE `.kiro/steering/job-hunting.md` file SHALL list `scripts/fetch_feeds.js` and `scripts/boards/<id>.js` feed modules in the file map, state that feed boards need no Chrome and are not valid arguments to `pw.js`, and state that `fetch_feeds.js` and other scripts that write `jobs.json` must not run at the same time.
3. THE `.kiro/steering/job-search.md` file SHALL describe running `node scripts/fetch_feeds.js` as a discovery step that precedes or accompanies board searches, followed by `screen_jobs.js`, `check_commute.js` and, for jobs flagged `needsAddress`, supplying an address with `check_commute.js --set-address`.
4. THE `.kiro/steering/adding-a-job-board.md` file SHALL describe the feed kind: required fields, the `fetch(query)` contract and Feed_Card shape, the Feed_Error codes, that one shared doc may cover several feed modules, and how to test with a stubbed HTTP function.
5. THE `.kiro/steering/job-application.md` and `.kiro/steering/ats-playbooks.md` files SHALL remain unchanged except where Requirement 9.3 needs a one-line pointer.

### Requirement 13: Strict street addresses option

**User Story:** As an applicant who relies on mass transit, I want to filter out every job whose precise address is unknown, so that a ZIP or city centroid never decides whether a job is reachable for me.

#### Acceptance Criteria

1. THE Applicant_Module SHALL export `validateCommute(profile)`, which returns an array of problem strings, never throws, and reports a problem that names `commute.requireStreetAddress` WHEN that key is present and its value is not a boolean.
2. THE Applicant_CLI `show` command SHALL append the problems from `validateCommute` to its `problems` array.
3. THE `applicants/_template/profile.js` file SHALL document `requireStreetAddress: false` in the `commute` block, with a comment that says `true` excludes every job without a street address from the commute check, for every board, and that the default is `false`.
4. THE Commute_Checker SHALL treat `commute.requireStreetAddress` as on only WHEN its value is `true`, and as off when it is absent, `false`, or any other value.
5. WHILE Strict_Mode is on and a job to check lacks Has_Street_Address, THE Commute_Checker SHALL make no Routes API request for the job, SHALL not build a `zip-centroid` or `city-centroid` destination, and SHALL store a Strict_Rejection whose `reason` states that the job has no street address and names `commute.requireStreetAddress`.
6. WHILE Strict_Mode is on, THE Commute_Checker SHALL apply criterion 5 to jobs from every board, including Feed_Jobs.
7. WHILE Strict_Mode is on, THE Commute_Checker SHALL still skip a job whose `workplace` is `remote` or whose location starts with "Remote", and SHALL not store a Strict_Rejection for it.
8. WHEN `check_commute.js --set-address <jobId> "<address>"` is run for a job holding a Strict_Rejection, THE Commute_Checker SHALL route the address, judge the job with `precision: 'street'`, and replace the stored record, so that the Strict_Rejection and its `needsAddress` flag are gone.
9. WHEN `resolve_addresses.js` stores a `resolvedAddress`, or the Feed_Fetcher stores a `resolvedAddress` found in a feed description, for a job holding a Strict_Rejection or a Provisional_Record, THE Commute_Checker default scope SHALL include that job in the next run without `--all`, route it, judge it normally, and replace the stored record.
10. THE Address_Resolver default scope SHALL include a job whose `commute` is a Strict_Rejection and whose `addressResolved` is `undefined`, so that the order "check commute, then resolve addresses" does not leave a board's jobs without a lookup.
11. THE shortlist rule (`commute.reachable === true` and `commute.precision === 'street'`) SHALL stay unchanged, and WHILE Strict_Mode is on, jobs without a street address SHALL leave the candidate set at the commute check, before shortlisting.
12. THE `jobs.js` `commuteBadge` function SHALL show `no street address` for a Strict_Rejection, and THE `jobs.js list` command SHALL print that badge for those jobs instead of `X <reason>`.
13. THE `jobs.js stats` command SHALL count Strict_Rejections in a separate `commute.noStreetAddress` counter and SHALL not add them to `commute.unreachable` or `commute.error`.
14. THE `jobs.js list --reachable` command SHALL not list a Strict_Rejection.
15. THE Commute_Checker end-of-run summary SHALL print the number of jobs excluded for lack of a street address, and SHALL not count them in `reachable`, `unreachable` or `error`.
16. THE Commute_Checker SHALL export `checkAndStore` and its helpers so that they accept the commute configuration and a `routeFn` function parameter in place of the Routes API call, SHALL call `getContext()` and `main()` only when `scripts/check_commute.js` is run directly, and SHALL call the global `fetch` only from the default `routeFn`.
17. WHILE Strict_Mode is off, THE Commute_Checker SHALL behave as Requirement 6 specifies.

### Requirement 14: Feed boards in the browser tools and the applicant summary

**User Story:** As an applicant, I want the browser tools and the applicant summary to handle feed boards without confusing messages, so that a feed id in my profile is explained instead of crashing.

#### Acceptance Criteria

1. THE `scripts/pw.js` `session`, `search`, `extractJobs` and `nextPage` commands SHALL look up the board through `Boards.getBrowser(id)`, and this lookup is the only change to `pw.js`.
2. IF a `pw.js` command receives the id of a Feed_Board, THEN THE `pw.js` command SHALL print the `Boards.getBrowser` error message and exit with a non-zero code.
3. IF `pw.js session` is run without an argument and `profile.search.boards` holds only Feed_Board ids, THEN THE `pw.js session` command SHALL print a message that says no browser board is configured and that feed boards are fetched with `scripts/fetch_feeds.js`, and SHALL exit with a non-zero code.
4. THE Applicant_CLI `show` command SHALL compute unknown boards from the raw `profile.search.boards` list, as the ids that are in neither `Boards.ids()` nor the Feed_Board ids, and SHALL not use the filtered result of `enabledIds` for that check.
5. THE Applicant_CLI `show` command SHALL list browser boards under `boards.available` and Feed_Boards separately under `boards.feed`.
6. THE Feed_Fetcher SHALL set `addressResolved: false` on a Feed_Job with no street address in its description, so that `resolve_addresses.js` skips the job's page by default. Neither `jobs.js` nor the shortlist steps in the steering docs SHALL treat `addressResolved: false` as a failed attempt.
7. THE steering text for Feed_Boards SHALL state that posting-text auto-save on `pw.js read` does not apply to Feed_Boards, because the posting text of a Feed_Job comes from the feed through the Feed_Fetcher.
8. THE steering text for Feed_Boards SHALL state that feed postings reach the Job_Store only through `scripts/fetch_feeds.js`, not through `pw.js search` or `pw.js extractJobs`.
9. THE steering text for Feed_Boards SHALL document `commute.requireStreetAddress` and the `needsAddress` handling in `job-search.md` and `board-employer-feeds.md`.
