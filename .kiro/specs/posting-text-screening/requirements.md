# Requirements Document

## Introduction

Screening filters in `scripts/filters/` currently classify jobs from the result-card text only (title, company, location, `cardText`). The Clearance_Filter's own header calls its output a pre-filter, not a verdict. This feature stores the full text of each job posting on disk when the agent reads it, and makes screening filters scan that text. Filters return one of three verdicts (`clear`, `flagged`, `unverified`) with quoted evidence in place of the current buckets. The old bucket interface is removed with no compatibility adapter, and `screen_jobs.js --skip` skips jobs with a `flagged` verdict. Commute checking (`check_commute.js`, `job.commute`) is unchanged. The built-in filters are migrated, unit tests are added, and the steering docs are updated.

Assumptions made where the clarify answers did not give a value:
- The size cap is 200000 characters.
- The `pw.js read` auto-save applies only when the current page URL maps to a tracked job through a Board module.
- Verdicts are the only filter interface. Screening results stored in the old bucket format are ignored and recomputed on the next run.
- `--skip` marks only `flagged` jobs as skipped.

## Glossary

- **Applicant**: The job seeker whose folder `applicants/<id>/` is active.
- **Job_Store**: The module `scripts/lib/jobstore.js` and the `jobs.json` records it manages.
- **Posting_Text_Store**: The new module that reads and writes posting text files and their metadata.
- **Posting_Text_File**: The file `applicants/<id>/jobs/text/<safeJobId>.txt` holding the saved posting text of one job.
- **Safe_Job_Id**: The file-name form of a jobId in which every character outside `[A-Za-z0-9._-]`, including `:`, is replaced by a reversible escape sequence, so distinct jobIds always give distinct file names.
- **Text_Metadata**: The `postingText` object in a job's `jobs.json` record with the fields `hash`, `length`, `source`, `fetchedDate`, `truncated` and `textChangedDate`.
- **Hash**: The SHA-256 hex digest of the saved text.
- **Size_Cap**: The maximum number of characters saved for one posting, 200000.
- **PW_Read**: The `read` action of `scripts/pw.js`.
- **Text_Command**: The new `jobs.js text` command that saves posting text for a given jobId from a file path or standard input.
- **Screen_Runner**: `scripts/screen_jobs.js`.
- **Filter**: A module in `scripts/filters/` registered through `scripts/lib/filters.js`.
- **Verdict**: The result of one Filter on one job, with `verdict` set to `clear`, `flagged` or `unverified`, and an `evidence` list.
- **Evidence_Item**: An object `{ quote, rule }` or `{ quote, rule, field }`. `rule` names the Filter rule that matched. When `field` is absent, `quote` is an exact substring of the Scanned_Text. When `field` is set to `company`, `location` or `source`, `quote` is an exact substring of that field of the job record.
- **Filter_Options**: The object `profile.search.filterOptions[<filterId>]` for one Filter, or an empty object when the profile has none.
- **Scanned_Text**: The job title followed by the full text from the Posting_Text_File.
- **Card_Text**: The job's title, company, location and `cardText` fields from `jobs.json`.
- **Commute_Data**: The `job.commute` object written by `scripts/check_commute.js` and the `job.address` fields it uses.
- **Clearance_Filter**: The built-in filter `scripts/filters/clearance.js`.
- **Skip_Mode**: Running the Screen_Runner with `--skip`.

## Requirements

### Requirement 1: Save posting text when the agent reads a page

**User Story:** As an applicant, I want the posting text saved automatically when Kiro reads a job page, so that screening can use the full description without a second page load.

#### Acceptance Criteria

1. WHEN PW_Read runs on a page whose URL a Board module maps to a jobId present in `jobs.json`, THE PW_Read SHALL save the full visible body text of that page through the Posting_Text_Store with source `pw-read`.
2. WHEN PW_Read saves posting text, THE PW_Read SHALL include a `postingText` summary containing `saved`, `length`, `truncated` and `changed` in its JSON output.
3. WHEN PW_Read runs on a page that no tracked job matches, THE PW_Read SHALL return its existing output and leave the `text` directory unchanged.
4. THE PW_Read SHALL keep the existing 6000-character limit on the `text` field it prints.
5. IF saving the posting text fails, THEN THE PW_Read SHALL return its normal read output with a `postingText` field holding `saved: false` and the error message.

### Requirement 2: Save posting text manually

**User Story:** As an applicant, I want a command to save posting text myself, so that I can supply text that auto-save missed.

#### Acceptance Criteria

1. WHEN the Text_Command receives a jobId and a `--file <path>` argument, THE Text_Command SHALL save the contents of that file as the posting text of that job with source `manual`.
2. WHEN the Text_Command receives a jobId and no `--file` argument, THE Text_Command SHALL read the posting text from standard input.
3. WHEN the Text_Command completes, THE Text_Command SHALL print a JSON object with `jobId`, `length`, `truncated` and `changed`.
4. IF the jobId matches no record in `jobs.json`, THEN THE Text_Command SHALL exit with a non-zero code and an error naming the jobId.
5. IF the supplied text is empty or contains only whitespace, THEN THE Text_Command SHALL exit with a non-zero code and leave any existing Posting_Text_File unchanged.

### Requirement 3: Storage layout and metadata

**User Story:** As an applicant, I want posting text and its metadata stored in predictable places, so that other scripts can find and trust them.

#### Acceptance Criteria

1. THE Posting_Text_Store SHALL write each posting to `applicants/<id>/jobs/text/<Safe_Job_Id>.txt` for the active Applicant.
2. THE Posting_Text_Store SHALL record Text_Metadata on every `jobs.json` record that shares the saved jobId.
3. THE Posting_Text_Store SHALL set `hash` to the Hash of the saved text and `length` to the number of characters saved.
4. THE Posting_Text_Store SHALL set `source` to one of `pw-read`, `manual` or `feed` (the value `feed` is used by the employer-ats-feeds spec when a feed supplies the posting description), reject any other value with an error naming it, and set `fetchedDate` to the local date of the save.
5. WHEN the Hash of the new text differs from the stored Hash, THE Posting_Text_Store SHALL set `textChangedDate` to the local date of the save.
6. WHEN a job has no previously stored Hash, THE Posting_Text_Store SHALL set `textChangedDate` to the local date of the save.
7. THE Posting_Text_Store SHALL map every jobId to a Safe_Job_Id such that `:` and path separator characters never appear in the file name.
8. THE Posting_Text_Store SHALL create the `text` directory when the directory does not exist.

### Requirement 4: Size cap and truncation record

**User Story:** As an applicant, I want oversized pages capped and marked, so that disk use stays bounded and screening knows the text is partial.

#### Acceptance Criteria

1. IF the text to save exceeds the Size_Cap, THEN THE Posting_Text_Store SHALL save only the first Size_Cap characters.
2. WHEN the Posting_Text_Store saves truncated text, THE Posting_Text_Store SHALL set `truncated` to `true` in the Text_Metadata.
3. WHEN the Posting_Text_Store saves text within the Size_Cap, THE Posting_Text_Store SHALL set `truncated` to `false` in the Text_Metadata.
4. THE Posting_Text_Store SHALL compute the Hash and `length` from the saved (post-truncation) text.

### Requirement 5: Atomic writes and overwrite rule

**User Story:** As an applicant, I want text files written safely and only when something changed, so that a crash never corrupts a posting and repeat reads cost nothing.

#### Acceptance Criteria

1. THE Posting_Text_Store SHALL write each Posting_Text_File to a temporary file in the same directory and rename the temporary file to the final name.
2. IF a write or rename fails, THEN THE Posting_Text_Store SHALL remove the temporary file and leave any existing Posting_Text_File unchanged.
3. WHEN the Hash of the new text equals the stored Hash and the Posting_Text_File exists, THE Posting_Text_Store SHALL leave the file and `textChangedDate` unchanged.
4. WHEN the Hash of the new text equals the stored Hash and the Posting_Text_File exists, THE Posting_Text_Store SHALL update `fetchedDate` to the local date of the read.
5. WHEN the Hash of the new text differs from the stored Hash, THE Posting_Text_Store SHALL replace the Posting_Text_File with the new text.
6. THE Posting_Text_Store SHALL write `jobs.json` through the Job_Store atomic write function.

### Requirement 6: Missing-file tolerance

**User Story:** As an applicant, I want scripts to keep working when a text file is missing or deleted, so that a lost file never blocks screening or applying.

#### Acceptance Criteria

1. IF the Posting_Text_File does not exist, THEN THE Posting_Text_Store SHALL return no text without throwing an error.
2. IF a job has Text_Metadata but the Posting_Text_File does not exist, THEN THE Posting_Text_Store SHALL treat the job as having no posting text.
3. WHEN a save finds Text_Metadata with an equal Hash but no Posting_Text_File, THE Posting_Text_Store SHALL write the file again.
4. IF a Posting_Text_File exists and its Hash differs from the Hash in the Text_Metadata, THEN THE Posting_Text_Store SHALL treat the job as having no posting text.

### Requirement 7: Verdict model

**User Story:** As an applicant, I want each filter to say clear, flagged or unverified and quote its proof, so that I can trust or check every decision.

#### Acceptance Criteria

1. THE Filter interface SHALL return a Verdict with `verdict` equal to `clear`, `flagged` or `unverified`, and an `evidence` list.
2. WHEN a Filter returns `flagged`, THE Filter SHALL include at least one Evidence_Item.
3. THE Screen_Runner SHALL accept a `flagged` Verdict only when at least one Evidence_Item `quote` is an exact substring of the Scanned_Text (when the item has no `field`) or of the named job field (when the item has `field`), and otherwise SHALL record the job as `unverified` with a note naming the Filter.
4. WHEN a Filter finds no matching rule in complete Scanned_Text, THE Filter SHALL return `clear` with an empty `evidence` list.
5. THE Screen_Runner SHALL store each Verdict at `job.screen[<filterId>]` together with the Hash of the scanned text, or `null` when only Card_Text was scanned.
6. THE Screen_Runner SHALL print each flagged job with its quoted evidence.

### Requirement 8: Scan scope and fallback

**User Story:** As an applicant, I want filters to scan the whole posting, and to admit when they only saw the card, so that a missing description never looks like a clean job.

#### Acceptance Criteria

1. WHEN a job has posting text and the Posting_Text_File is not truncated, THE Screen_Runner SHALL pass the job title and the full posting text to each Filter as the Scanned_Text.
2. WHEN a job has no posting text, THE Screen_Runner SHALL pass the Card_Text to each Filter and mark the input as card-only.
3. WHEN a Filter receives card-only input and finds no matching rule, THE Filter SHALL return `unverified`.
4. WHEN a Filter receives card-only input and finds a matching rule, THE Filter SHALL return `flagged` with the matching quote.
5. WHEN a job has truncated posting text and a Filter finds no matching rule, THE Filter SHALL return `unverified`.
6. WHEN the Screen_Runner runs without `--all` and a job's stored Verdict was made on card-only input, THE Screen_Runner SHALL re-screen the job once posting text exists.
7. WHEN the Hash of a job's posting text differs from the Hash stored with its Verdict, THE Screen_Runner SHALL re-screen the job.
8. THE Screen_Runner SHALL call each Filter with `{ job, scannedText, cardOnly, truncated, options }`, where `options` is that Filter's Filter_Options, and SHALL NOT pass any other part of the applicant profile to the Filter.
9. THE Screen_Runner SHALL obtain the profile once per run and SHALL NOT make a Filter load the profile or read `process.argv`.

### Requirement 9: Verdict-only filter interface
**User Story:** As a maintainer, I want one filter interface, so that every filter reports a verdict with evidence and a forgotten old-style filter fails loudly.
#### Acceptance Criteria
1. THE Filter registry SHALL accept only Filters whose `classify` returns a Verdict.
2. IF a Filter returns a result without a valid `verdict` of `clear`, `flagged` or `unverified`, or declares `buckets`, THEN THE Filter registry SHALL reject it with an error naming the Filter and the expected interface.
3. WHEN a Filter returns `flagged` without an Evidence_Item, THE Screen_Runner SHALL record the job as `unverified` with a note naming the Filter.
4. WHEN the Screen_Runner finds a stored `job.screen[<filterId>]` entry in the old bucket format, THE Screen_Runner SHALL ignore it and screen the job again.
5. THE Screen_Runner SHALL leave Commute_Data unchanged.

### Requirement 10: Skip behavior

**User Story:** As an applicant, I want `--skip` to keep removing clearly unsuitable jobs, so that my shortlist stays short.

#### Acceptance Criteria

1. WHILE the Screen_Runner is in Skip_Mode, THE Screen_Runner SHALL set the status of each job with status `new` and a `flagged` Verdict from any enabled Filter to `skipped`.
2. WHILE the Screen_Runner is in Skip_Mode, THE Screen_Runner SHALL leave jobs with only `clear` or `unverified` Verdicts at their current status.
3. WHEN the Screen_Runner skips a job, THE Screen_Runner SHALL record a note naming the Filter and the first quoted Evidence_Item.
4. WHEN a job is flagged by more than one Filter, THE Screen_Runner SHALL skip the job once.
5. WHEN the Screen_Runner is not in Skip_Mode, THE Screen_Runner SHALL leave every job status unchanged and print the flagged jobs with the note that `--skip` marks them skipped.
6. THE Screen_Runner SHALL change job status only through `setStatus` in the Job_Store.

### Requirement 11: Migrate built-in filters

**User Story:** As an applicant, I want the clearance filter to quote real posting text, so that I can see why a job was flagged.

#### Acceptance Criteria

1. THE Clearance_Filter SHALL return Verdicts instead of `{ bucket, signals }`.
2. WHEN the Scanned_Text contains active or day-one clearance language, THE Clearance_Filter SHALL return `flagged` with the matched text as an Evidence_Item quote.
3. WHEN the Scanned_Text contains clearance language that is not active or day-one, such as "able to obtain", THE Clearance_Filter SHALL return `unverified` with the matched text as an Evidence_Item quote.
4. WHEN the Scanned_Text contains only non-security uses of "clearance" such as "customs clearance", THE Clearance_Filter SHALL ignore those phrases when it decides the Verdict.
5. WHEN the job location is in the defense corridor or the source is ClearanceJobs and the Scanned_Text has no clearance language, THE Clearance_Filter SHALL return `unverified` with the location or source as the Evidence_Item, whether or not the input is card-only.
6. THE `_template.js` Filter SHALL show the Verdict interface and the Scanned_Text input.

### Requirement 12: Unit tests

**User Story:** As a maintainer, I want unit tests for the new behavior, so that later changes to shared code do not break it.

#### Acceptance Criteria

1. THE test suite SHALL include `test/postingtext.test.js` covering Safe_Job_Id mapping, save, overwrite-only-on-hash-change, `textChangedDate`, truncation, atomic write cleanup and missing-file tolerance.
2. THE test suite SHALL include tests for the Filter registry covering rejection of a bucket-style Filter and of a `flagged` result without evidence.
3. THE test suite SHALL include tests for the Clearance_Filter covering a flagged posting with a quote, a clear posting, a card-only unverified result and a non-security "clearance" phrase.
4. THE test suite SHALL include a test that `--skip` marks only flagged jobs as skipped.
5. THE test suite SHALL include a test that saving posting text and running the Screen_Runner leave `job.commute` unchanged.
6. WHEN `npm test` runs, THE test suite SHALL pass with the new tests included.
7. THE tests SHALL call Filters with `options` supplied directly and SHALL NOT need an applicant profile on disk.
8. THE tests SHALL use a temporary directory and leave real applicant folders unchanged.

### Requirement 13: Steering documentation

**User Story:** As a future Kiro session, I want the steering docs to describe the new flow, so that I save text and read verdicts correctly.

#### Acceptance Criteria

1. THE documentation SHALL update `.kiro/steering/filter-clearance.md` to describe the three Verdicts, quoted evidence and the card-only `unverified` result in place of the bucket table.
2. THE documentation SHALL update `.kiro/steering/job-search.md` to state that reading a posting saves its text and that `screen_jobs.js` should run after postings are read.
3. THE documentation SHALL update the filter template notes to describe the Verdict interface, and `.kiro/steering/adding-a-job-board.md` to describe the optional `nativeIdFromUrl` board field and state that PW_Read auto-save works only for boards that provide it.
4. THE documentation SHALL describe the Text_Command, the `jobs/text/` location and the Size_Cap.
5. THE documentation SHALL update the file map in `.kiro/steering/job-hunting.md` with `applicants/<id>/jobs/text/` and the revised `screen_jobs.js` description.
