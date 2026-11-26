# Implementation Plan: Posting Text Screening

## Overview

Implementation language: JavaScript (Node 22, CommonJS), matching `scripts/` and `test/`. Tests use `node:test` (`npm test`), with property tests written as hand-rolled randomized loops of at least 100 iterations (no new dependency). All tests build applicant paths under `fs.mkdtempSync` so real applicant folders are never touched.

Build order: the posting text store first, then its two callers (`jobs.js text`, `pw.js read`), then the verdict-only filter interface, the Clearance filter migration and template, the Screen_Runner rewrite, and finally the steering docs.

## Tasks

- [ ] 1. Implement the posting text store
  - [ ] 1.1 Create `scripts/lib/postingtext.js`
    - Export `SIZE_CAP` (200000), `safeJobId`, `unsafeJobId`, `textPath`, `hashOf` (SHA-256 hex), `get`, `save`
    - `safeJobId` escapes every char outside `[A-Za-z0-9._-]` as `%XX` of its UTF-16 code unit; `unsafeJobId` is its inverse
    - `save` follows the design algorithm: reject unknown jobId and whitespace-only text before touching disk, truncate to `SIZE_CAP`, hash the saved text, write `<path>.tmp` then rename (remove tmp and re-throw on failure, metadata untouched), rewrite a missing file even when the hash is unchanged, update `postingText` on every record sharing the jobId, persist through `jobstore.saveJobs`
    - `fetchedDate` always advances; `textChangedDate` advances only when the hash changed or none existed; return `{ jobId, length, truncated, changed }`
    - `get` returns `null` (never throws) when metadata or file is missing or the file hash does not match the metadata hash
    - Accept the sources `pw-read`, `manual` and `feed` and throw an error naming any other value
    - Create the `text` directory when missing
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.3, 6.4_

  - [ ]* 1.2 Write property test for Safe_Job_Id
    - **Property 1: Safe_Job_Id is injective and reversible, and excludes reserved characters**
    - **Validates: Requirements 3.7**

  - [ ]* 1.3 Write property test for truncation and recorded metadata
    - **Property 2: Save truncates deterministically and records the cap correctly**
    - **Validates: Requirements 3.3, 3.4, 4.1, 4.2, 4.3, 4.4**

  - [ ]* 1.4 Write property test for hash-gated overwrite
    - **Property 3: Metadata update is governed by hash equality, not text equality**
    - **Validates: Requirements 3.5, 3.6, 5.3, 5.4, 5.5**

  - [ ]* 1.5 Write property test for shared-jobId metadata
    - **Property 4: Metadata is applied to every record sharing a jobId**
    - **Validates: Requirements 3.2**

  - [ ]* 1.6 Write property test for failed writes
    - **Property 5: A failed write never corrupts existing state**
    - Simulate failure by stubbing `fs.renameSync` to throw
    - **Validates: Requirements 5.1, 5.2**

  - [ ]* 1.7 Write property test for retrieval trust
    - **Property 6: Retrieval never trusts an unverifiable file**
    - **Validates: Requirements 6.1, 6.2, 6.4**

  - [ ]* 1.8 Write property test for self-healing
    - **Property 7: Save self-heals a missing file when metadata is already current**
    - **Validates: Requirements 6.3**

  - [ ]* 1.9 Write property test for rejected input
    - **Property 8: Rejected input leaves stored state untouched**
    - **Validates: Requirements 2.4, 2.5**

  - [ ]* 1.10 Write unit tests in `test/postingtext.test.js`
    - Safe_Job_Id examples with `:`, `/`, `\`, and unicode
    - One save produces the expected path, content, and all metadata fields
    - Overwrite only on hash change, `textChangedDate`, truncation, tmp cleanup, missing-file tolerance
    - _Requirements: 12.1, 12.6, 12.7, 12.8_

- [ ] 2. Add the `jobs.js text` command
  - [ ] 2.1 Add the `text` subcommand to `scripts/jobs.js`
    - `jobs.js text <jobId> [--file <path>]` reads the file or stdin and calls `PostingText.save(..., 'manual')`
    - Print `{ ok: true, jobId, length, truncated, changed }` on success
    - On error print `{ ok: false, error }` (the message names the jobId) and set a non-zero exit code
    - Add the command to the usage text
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [ ]* 2.2 Write property test for result shape
    - **Property 9: Save and command output report consistent, correctly-shaped results**
    - Drive the store and the `jobs.js text` handler with generated text; check `length`, `truncated`, `changed` against the stored state
    - **Validates: Requirements 1.2, 2.3**

- [ ] 3. Auto-save posting text from `pw.js read`
  - [ ] 3.1 Add optional `nativeIdFromUrl(url)` support to boards
    - Document the optional field in `scripts/boards/_template.js` and `scripts/lib/boards.js` (not added to `REQUIRED`)
    - Implement it in `scripts/boards/indeed.js` (extract `jk` from `viewjob` URLs)
    - Implement it in `scripts/boards/mwejobs.js` if its job-detail URLs carry the id; otherwise leave it unset
    - _Requirements: 1.1, 1.3_

  - [ ] 3.2 Extract a pure helper for the read auto-save decision
    - Create a helper (e.g. in `scripts/lib/postingtext.js` as `saveForPage(paths, jobs, board, url, text)`) that maps URL to jobId through the board, finds the tracked job, saves with source `pw-read`, and returns the `postingText` summary or `undefined` when nothing matches
    - Catch save errors and return `{ saved: false, error }`
    - _Requirements: 1.1, 1.2, 1.3, 1.5_

  - [ ] 3.3 Wire the helper into the `read` action in `scripts/pw.js`
    - Read the full `innerText`, print only the first 6000 characters in `text`, and add `postingText` to the result when the helper returns one
    - Never let a save failure change the normal read output
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

  - [ ]* 3.4 Write property test for unmapped pages and the print cap
    - **Property 10: `pw.js read` always returns its capped text and never mutates state on an unmapped page**
    - Test the helper from 3.2 directly; no browser
    - **Validates: Requirements 1.3, 1.4, 1.5**

- [ ] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 5. Implement the verdict-only filter interface
  - [ ] 5.1 Add `toVerdict` to `scripts/lib/filters.js`
    - Validate that a result has `verdict` equal to `clear`, `flagged` or `unverified`; return `{ verdict, evidence }` with `evidence` defaulting to an empty array; throw an error naming the filter otherwise (including for `{ bucket, signals }` results)
    - Make the registry reject a filter module that declares `buckets`, or lacks `id`, `name` or `classify`, with an error naming the filter and pointing at `_template.js`
    - Export `toVerdict` alongside the existing functions
    - _Requirements: 7.1, 7.2, 9.1, 9.2_
  - [ ]* 5.2 Write property test for Verdict shape
    - **Property 11: Every accepted Verdict has a well-formed shape**
    - **Validates: Requirements 7.1, 7.2, 9.1, 9.3**
  - [ ]* 5.3 Write property test for rejected interfaces
    - **Property 12: Filters outside the verdict interface are rejected**
    - **Validates: Requirements 9.1, 9.2**
  - [ ]* 5.4 Write unit tests in `test/filters.test.js`
    - A filter returning `{ bucket, signals }` is rejected, a filter declaring `buckets` is rejected, an unknown verdict is rejected, and a valid filter without `buckets` is accepted
    - _Requirements: 12.2, 12.6, 12.7, 12.8_
- [ ] 6. Migrate the Clearance_Filter and the filter template
  - [ ] 6.1 Rewrite `classify` in `scripts/filters/clearance.js`
    - Signature `({ job, scannedText, cardOnly, truncated, options })`, returning `{ verdict, evidence }`
    - Strip `NON_SECURITY_CLEAR` phrases first, then apply the existing regexes
    - `ACTIVE_PAT` match gives `flagged` with the exact matched text; `OBTAIN_PAT` or other clearance signal gives `unverified` with the matched text
    - With no text signal, a corridor location or ClearanceJobs source gives `unverified` with the location or source as the quote
    - With no signal at all: `clear` with empty evidence on complete input, `unverified` with empty evidence on card-only or truncated input
    - The corridor or ClearanceJobs fallback applies whether or not the input is card-only
    - Remove the `buckets` table and update the header comment (it is no longer a pre-filter)
    - _Requirements: 7.4, 8.3, 8.4, 8.5, 11.1, 11.2, 11.3, 11.4, 11.5_

  - [ ] 6.2 Rewrite `scripts/filters/_template.js`
    - Show the Verdict interface and the `scannedText` / `cardOnly` input, with the flagged-needs-exact-quote rule
    - State in the header comment that a filter declaring `buckets` is rejected
    - Show `options` (the filter's own `search.filterOptions` block) in the input, and the optional `field` on an evidence item
    - _Requirements: 11.6_

  - [ ]* 6.3 Write property test for scope and incomplete-input behavior
    - **Property 14: Scanned_Text scope matches text availability, and incomplete scope never reads as clean**
    - Check the filter half here (no match on card-only or truncated input gives `unverified`; no match on complete input gives `clear` with empty evidence); the runner half is covered in task 7
    - **Validates: Requirements 7.4, 8.3, 8.5**

  - [ ]* 6.4 Write property test for card-only matches
    - **Property 15: A matching rule under card-only input still flags with its quote**
    - **Validates: Requirements 8.4**

  - [ ]* 6.5 Write property test for the clearance ladder
    - **Property 20: The Clearance_Filter's verdict follows the clearance-language ladder**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5**

  - [ ]* 6.6 Write unit tests in `test/clearance.test.js`
    - A flagged posting with its quote, a clear posting, a card-only unverified result, a non-security "clearance" phrase
    - _Requirements: 12.3, 12.6, 12.7, 12.8_

- [ ] 7. Rewrite the Screen_Runner
  - [ ] 7.1 Extract testable screening logic from `scripts/screen_jobs.js`
    - Move `scannedInputFor`, `needsRescreen`, quote verification, and skip selection into functions in a module such as `scripts/lib/screening.js` that take `paths` and `jobs`, so tests can call them without running the CLI
    - `scannedInputFor` returns title plus full text with the stored hash when posting text is trusted (`truncated` carried through), otherwise Card_Text with `cardOnly: true` and `hash: null`
    - _Requirements: 8.1, 8.2, 8.5_

  - [ ] 7.2 Implement verdict storage and re-screen selection
    - Load the profile once and define `filterOptionsFor(id)` returning `profile.search.filterOptions[id]` or `{}`
    - Call each filter with `{ job, scannedText, cardOnly, truncated, options }` (no other profile data), validate with `toVerdict`, and downgrade a `flagged` verdict to `unverified` (with a note naming the filter) when it has no evidence or no quote is a substring of `scannedText` (or of `job[field]` for an item that names a `field`)
    - Treat a stored `job.screen[filterId]` entry without a string `verdict` (the old bucket format) as missing and screen the job again
    - Store `job.screen[filterId]` with `verdict`, `evidence`, `hash` (or `null`), and `note` when downgraded
    - Select `new` jobs needing a rescreen: no stored verdict, a card-only verdict that now has text, or a hash that differs from the current text hash; `--all` re-screens everything
    - _Requirements: 7.3, 7.5, 8.6, 8.7, 8.8, 8.9, 9.3, 9.4_

  - [ ] 7.3 Implement skip mode and reporting
    - Under `--skip`, call `setStatus(..., 'skipped', { note })` once per `new` job that any enabled filter flagged, with the note naming the filter and its first quote
    - Without `--skip`, change no status and print flagged jobs with their quotes and the note that `--skip` marks them skipped
    - Change status only through `setStatus`
    - _Requirements: 7.6, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [ ]* 7.4 Write property test for unverifiable quotes
    - **Property 13: Screen_Runner never trusts an unverifiable flagged quote**
    - **Validates: Requirements 7.3, 9.3**

  - [ ]* 7.5 Write property test for scanned-text scope in the runner
    - **Property 14: Scanned_Text scope matches text availability, and incomplete scope never reads as clean**
    - Check the runner half: title plus full text with `cardOnly: false` when text is stored, Card_Text with `cardOnly: true` otherwise
    - **Validates: Requirements 8.1, 8.2**

  - [ ]* 7.6 Write property test for stored hashes
    - **Property 16: Stored verdicts carry the correct scanned-text hash**
    - **Validates: Requirements 7.5**

  - [ ]* 7.7 Write property test for re-screening
    - **Property 17: Jobs are re-screened exactly when their scope or text has moved on**
    - Include a job whose stored entry is in the old bucket format
    - **Validates: Requirements 8.6, 8.7, 9.4**

  - [ ]* 7.8 Write property test for skip mode
    - **Property 18: Skip mode changes status exactly for newly flagged jobs, once each**
    - **Validates: Requirements 10.1, 10.2, 10.4, 10.5**

  - [ ]* 7.9 Write property test for skip notes
    - **Property 19: A skip note names the triggering filter and its first quote**
    - **Validates: Requirements 10.3**

  - [ ]* 7.10 Write property test for commute data
    - **Property 21: Screening and saving posting text never change commute data**
    - **Validates: Requirements 9.5**
  - [ ]* 7.12 Write property test for filter options
    - **Property 22: A filter receives only its own options**
    - **Validates: Requirements 8.8, 8.9**
  - [ ]* 7.11 Write unit tests in `test/screening.test.js`
    - A small `jobs.json` fixture with one flagged and one clear job; assert `--skip` logic marks only the flagged one as `skipped`
    - Assert a job with a `commute` object keeps it unchanged after a text save and a screening run
    - _Requirements: 9.5, 12.4, 12.5, 12.6, 12.7, 12.8_

- [ ] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Update steering docs
  - [ ] 9.1 Update `.kiro/steering/filter-clearance.md`
    - Replace the bucket table with the three verdicts, quoted evidence, and the card-only `unverified` result
    - _Requirements: 13.1_

  - [ ] 9.2 Update `.kiro/steering/job-search.md` and `.kiro/steering/adding-a-job-board.md`
    - job-search: reading a posting saves its text; run `screen_jobs.js` after postings are read; document `jobs.js text`, the `jobs/text/` location, and the 200000-character cap
    - adding-a-job-board: document the optional `nativeIdFromUrl` board field, state that `pw.js read` auto-save works only for boards that provide it, and describe the Verdict interface for filters (no `buckets`)
    - _Requirements: 13.2, 13.3, 13.4_

  - [ ] 9.3 Update the file map in `.kiro/steering/job-hunting.md`
    - Add `applicants/<id>/jobs/text/` and the revised `screen_jobs.js` description
    - _Requirements: 13.5_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Run `npm test`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Each property test goes in its own file `test/prop-<n>-<name>.test.js` (matched by the `npm test` glob), so tasks in the same wave never write the same file; Property 14 uses two files (`prop-14a-...`, `prop-14b-...`)
- Property tests validate the 20 correctness properties in design.md; Property 14 is split between task 6.3 (filter half) and task 7.5 (runner half)
- Tasks 7.1 and 3.2 add small helper modules beyond the design's file list so that logic can be tested without a browser or CLI
- Tasks 3.1 and 6.1 each add one small element the design implies but does not list as its own item: the board `nativeIdFromUrl` hook and the `truncated` input flag

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "1.6", "1.7", "1.8", "1.9", "2.1", "3.1"] },
    { "id": 2, "tasks": ["1.10", "2.2", "3.2"] },
    { "id": 3, "tasks": ["3.3", "3.4"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["5.2", "5.3", "6.1", "6.2"] },
    { "id": 7, "tasks": ["5.4", "6.3", "6.4", "6.5", "7.1"] },
    { "id": 8, "tasks": ["6.6", "7.2"] },
    { "id": 9, "tasks": ["7.3"] },
    { "id": 10, "tasks": ["7.4", "7.5", "7.6", "7.7", "7.8", "7.9", "7.10", "7.12"] },
    { "id": 11, "tasks": ["7.11"] },
    { "id": 12, "tasks": ["8"] },
    { "id": 13, "tasks": ["9.1", "9.2", "9.3"] },
    { "id": 14, "tasks": ["10"] }
  ]
}
```
