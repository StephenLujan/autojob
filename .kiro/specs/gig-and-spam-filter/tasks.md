# Implementation Plan: Gig and Spam Filter

## Overview

Implementation language: JavaScript (Node 22, CommonJS), matching `scripts/` and `test/`. Tests use `node:test` (`npm test`). Property tests are hand-rolled randomized loops of at least 100 iterations (no new dependency), each tagged `// Feature: gig-and-spam-filter, Property N: <title>`. All tests build applicant paths under `fs.mkdtempSync` so real applicant folders are never touched.

**Prerequisite: do this work after the posting-text-screening filter interface exists.** Every filter here returns the Verdict shape (`{ verdict, evidence }`) and relies on `Filters.toVerdict`, the `classify({ job, scannedText, cardOnly, truncated, options })` input, and `Filters.ids()` / `Filters.enabledFor()` from `scripts/lib/filters.js`. Those come from the posting-text-screening spec (`.kiro/specs/posting-text-screening/tasks.md`):

- Tasks 5 and 6 of that spec (verdict-only filter interface; migrated `clearance.js` and rewritten `_template.js`) must be complete before starting any task below.
- Task 7 of that spec (rewritten `screen_jobs.js` with `--skip`) must also be complete before tasks 5.1 and 5.2 below, which exercise the Screen_Runner.

The `options` input (the filter's own `profile.search.filterOptions` block) and the evidence `field` check come from posting-text-screening tasks 6.2 and 7.2, so they must exist before the filter tests that use the runner. Do not redefine or modify the Verdict, Scanned_Text, or registry code in this plan. `scripts/screen_jobs.js` and `scripts/lib/filters.js` stay unchanged.

Build order: the shared data file and `lib/gig-data.js` first, then the three filter modules, the profile validator and template, then Screen_Runner integration tests and the steering docs.

Test files: per-filter unit tests live in `test/ai-training-gig.test.js`, `test/gig-marketplace.test.js` and `test/recruiter-spam.test.js`. To let property tests run in parallel without file conflicts, each cross-filter property test (instantiated once per filter id by a loop) lives in its own file named `test/gig-prop-<NN>-<slug>.test.js`.

## Tasks

- [ ] 1. Implement the shared data file and `lib/gig-data.js`
  - [ ] 1.1 Create `scripts/filters/data/gig-companies.json` and the loader/matching core in `scripts/lib/gig-data.js`
    - Data file: sections `ai-training-gig`, `gig-marketplace`, `recruiter-spam`, each with `denyCompanies` and `millPhrases` as in the design
    - `normalizeCompany` (lowercase, trim, strip punctuation, strip one trailing Inc/LLC/Ltd/Corp) and `sameCompany`
    - `compilePhrase(source, filterId)`: case-insensitive; each run of plain spaces or hyphens outside a character class and not preceded by a backslash becomes one separator pattern matching a plain space, plain hyphen, `\-` or U+00A0; this is the only separator mechanism, and data-file entries use plain spaces; throws `Invalid millPhrases entry "<src>" for filter "<id>"` on a bad regex
    - `load()`: read on first call (never at require time) and cache; throw naming `scripts/filters/data/gig-companies.json` and the problem for a missing file, invalid JSON, a missing section or list for any of the three ids, a non-string entry, or an invalid regex source
    - `isDenylisted(filterId, job, options)`: union of data-file and `options.denyCompanies`, with `options.allowCompanies` winning ties; empty `company` is never denylisted
    - `matchMillPhrase(filterId, scannedText)`: first match across the filter's compiled phrases, or `null`; returns the exact text from `scannedText` (backslash kept)
    - Export `normalizeCompany`, `sameCompany`, `compilePhrase`, `load`, `isDenylisted`, `matchMillPhrase`, `DATA_PATH`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.7, 12.1, 12.3, 12.4_

  - [ ] 1.2 Add the decision ladder helpers to `scripts/lib/gig-data.js`
    - `matchPayStructure` (an amount or range with a unit such as per hour, per task, per project) and `matchAny`
    - `decide(filterId, input, gigWordingPatterns, gigRuleName)` implementing the Requirement 3 ladder from the design: read `options` from `input`; build one evidence item per matched rule (denylist item `{ quote: job.company, rule: 'denylisted-company', field: 'company' }`, mill, gig wording, pay); `flagged` only for a denylisted employer or Strong_Mill_Wording without Clear_Pay_Structure; `unverified` for any other mill or gig-wording match, whether or not the employer is identifiable; otherwise `unverified` with empty evidence for card-only or truncated input and `clear` with empty evidence for complete input
    - Export the new functions
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.1, 4.3, 4.4, 9.6, 9.7, 12.2_

  - [ ]* 1.3 Write unit tests for the shared loader in `test/gig-data.test.js`
    - Data file loads with all three sections, every entry a string
    - Requiring a filter module and calling the registry's id list do not read the data file; a bad file throws only on the first `classify`
    - Missing file, invalid JSON, missing section, non-string entry and bad regex source each throw with the path and the problem (use temp-dir fixtures and a path override)
    - `allowCompanies` / `denyCompanies` (passed as `options`) override the data file, including an employer in both lists and empty options
    - Escaped-hyphen match returns a quote that keeps the backslash
    - _Requirements: 8.1, 8.3, 8.5, 8.6, 9.1, 9.2, 9.3, 9.5, 12.2, 13.3, 13.4, 13.6, 13.9, 13.10_

  - [ ]* 1.4 Write property test for data file loading
    - **Property 14: The shared data file loads successfully and only with valid, string-only content**
    - Add to `test/gig-data.test.js`; include the lazy-load check
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6**

  - [ ]* 1.5 Write property test for company name normalization
    - **Property 10: Company name comparison is normalization-stable**
    - Add to `test/gig-data.test.js`
    - **Validates: Requirements 9.4**

  - [ ]* 1.6 Write property test for per-applicant overrides
    - **Property 11: Per-applicant overrides combine with the data file by set union/difference, with allow winning ties**
    - Add to `test/gig-data.test.js`
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.5**

- [ ] 2. Implement the three filter modules
  - [ ] 2.1 Create `scripts/filters/ai-training-gig.js`
    - Export `id: 'ai-training-gig'`, `name`, `description`, `optionKeys: ['allowCompanies', 'denyCompanies']`, and `classify: input => GigData.decide(...)`; do not require the context loader or read the profile
    - Gig wording: AI training, data annotation, model evaluation or prompt-writing within a short window of per-task, per-project or per-item pay; "no prior AI experience required" is a mill phrase in the data file
    - A salaried "machine learning engineer" posting with no per-task pay wording matches nothing
    - Do not read `profile.search.employment` or `profile.search.avoid`
    - _Requirements: 1.1, 1.4, 1.5, 5.1, 5.2, 5.3, 5.4, 9.7, 10.5, 11.1, 11.2_

  - [ ] 2.2 Create `scripts/filters/gig-marketplace.js`
    - Export `id: 'gig-marketplace'`, `optionKeys` and a `classify` with the same shape
    - Gig wording: bidding on projects/tasks/jobs, claiming tasks, signing up as an independent provider/contractor/freelancer, freelance marketplace
    - Do not treat contract, temporary or part-time as gig wording
    - _Requirements: 1.1, 1.4, 1.5, 6.1, 6.2, 6.3, 6.4, 9.7, 10.5, 11.1, 11.2_

  - [ ] 2.3 Create `scripts/filters/recruiter-spam.js`
    - Export `id: 'recruiter-spam'`, `optionKeys` and a `classify` with the same shape
    - Spam wording (gig wording in the ladder, not in the data file's mill list): talent pool, future openings, general resume or application collection, no specific role
    - Do not read `profile.search.avoid`
    - _Requirements: 1.1, 1.4, 1.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.7, 10.5, 11.1, 11.2_

  - [ ]* 2.4 Write property test for filter selection
    - **Property 1: Filter selection is exact and independent**
    - File: `test/gig-prop-01-selection.test.js`
    - **Validates: Requirements 1.2, 1.3**

  - [ ]* 2.5 Write property test for evidence quotes
    - **Property 2: Every evidence quote is an exact substring, and every matched rule is represented**
    - File: `test/gig-prop-02-evidence.test.js`; loop over the three filter ids
    - **Validates: Requirements 2.2, 2.5**

  - [ ]* 2.6 Write property test for clean text
    - **Property 3: Clean text is `clear` with full input and `unverified` with partial input**
    - File: `test/gig-prop-03-clean.test.js`; cover card-only and truncated input
    - **Validates: Requirements 2.3, 2.4**

  - [ ]* 2.7 Write property test for denylisted employers
    - **Property 4: Denylisted employer always flags, with a traceable quote**
    - File: `test/gig-prop-04-denylist.test.js`; check the `field: 'company'` evidence item
    - **Validates: Requirements 3.1**

  - [ ]* 2.8 Write property test for Strong_Mill_Wording
    - **Property 5: Strong_Mill_Wording alone always flags with the matched text**
    - File: `test/gig-prop-05-mill.test.js`
    - **Validates: Requirements 3.2**

  - [ ]* 2.9 Write property test for the flagging rule
    - **Property 6: `flagged` occurs only via the denylist or Strong_Mill_Wording rules**
    - File: `test/gig-prop-06-flag-only.test.js`; include contract/temporary/part-time wording and an employer listed in `profile.search.avoid`
    - **Validates: Requirements 3.6, 4.1, 4.3, 6.4, 7.5, 11.1, 11.2**

  - [ ]* 2.10 Write property test for pay-structure downgrade
    - **Property 7: Clear_Pay_Structure downgrades mill wording, and pairs with Gig_Wording, into `unverified`**
    - File: `test/gig-prop-07-pay.test.js`
    - **Validates: Requirements 3.4, 3.5**

  - [ ]* 2.11 Write property test for identifiable-employer gig wording
    - **Property 8: Gig wording without a denylist or mill hit is `unverified`, never `flagged`, and names the gig rule**
    - File: `test/gig-prop-08-identifiable.test.js`; include jobs with no company
    - **Validates: Requirements 3.3, 3.7, 4.4**

  - [ ]* 2.12 Write property test for `allowCompanies` scope
    - **Property 12: `allowCompanies` never suppresses a Strong_Mill_Wording match**
    - File: `test/gig-prop-12-allow-scope.test.js`
    - **Validates: Requirements 9.6**

  - [ ]* 2.13 Write property test for separator and case variants
    - **Property 13: Separator and case variants of a phrase match identically, and the quote preserves the original text**
    - File: `test/gig-prop-13-separators.test.js`; separators: space, hyphen, `\-`, U+00A0
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4**

  - [ ]* 2.17 Write property test for the options-only input
    - **Property 16: A Gig_Filter's Verdict depends only on its classify input**
    - File: `test/gig-prop-16-options-only.test.js`; stub the context loader to throw and replace `process.argv`
    - **Validates: Requirements 9.7, 11.1, 11.2**

  - [ ]* 2.14 Write unit tests for `ai-training-gig` in `test/ai-training-gig.test.js`
    - Flagged denylisted employer, flagged mill phrase with a quote, `unverified` identifiable-employer gig posting, `unverified` clear-pay-structure posting, `clear` posting, card-only `unverified`, truncated `unverified`
    - Call `classify` with `options` supplied directly
    - Salaried ML engineer posting is not flagged; `allowCompanies` / `denyCompanies` effect; quote is a substring of the scanned text
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10_

  - [ ]* 2.15 Write unit tests for `gig-marketplace` in `test/gig-marketplace.test.js`
    - The same six verdict cases, plus a contract/part-time posting that is not flagged and the allow/deny overrides
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10_

  - [ ]* 2.16 Write unit tests for `recruiter-spam` in `test/recruiter-spam.test.js`
    - The same six verdict cases, plus talent-pool wording from an identifiable employer returning `unverified`, and the allow/deny overrides
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.6, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10_

- [ ] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Add profile validation and update the template
  - [ ] 4.1 Add `validateFilterOptions(profile)` to `scripts/lib/applicant.js` and wire it into `show`
    - Return problem strings for: an unknown id in `search.filters`; `filterOptions` not a plain object (arrays and `null` included); an unknown key under `filterOptions`; a Filter id value that is not a plain object; a key the filter does not list in its `optionKeys` (including `employment`, `avoid`, and every key under `clearance`); a declared key whose value is not an array of non-empty strings
    - Return no problems when `filterOptions` is absent or well formed
    - Use only the registry's id list and `Filters.get(id).optionKeys`, never the gig data file
    - In `scripts/applicant.js` `show`, call it right after the unknown-boards check and push its strings onto `problems`; export it from `scripts/lib/applicant.js`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 11.3_

  - [ ] 4.2 Update `applicants/_template/profile.js`
    - In the `search` block, document `filters` with the three new ids and add `filterOptions` with `allowCompanies` / `denyCompanies` and a commented example
    - State in a comment that `employment` and `avoid` stay the authority for employment types and avoided employers
    - _Requirements: 10.8, 11.4_

  - [ ]* 4.3 Write property test for the validator
    - **Property 15: Validator flags each malformed `filterOptions` shape and nothing else**
    - File: `test/applicant-filter-options.test.js`
    - **Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 11.3**

  - [ ]* 4.4 Write unit tests for the validator
    - Add to `test/applicant-filter-options.test.js`: valid `filterOptions`, non-object value, unknown Filter id, non-array list, empty-string entry, unknown option key, `employment` / `avoid` key, unknown id in `filters`
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6, 11.3, 13.5, 13.9_

- [ ] 5. Verify Screen_Runner integration
  - [ ]* 5.1 Write property test for Skip_Mode
    - **Property 9: Skip mode never changes status for gig-filter-only clear/unverified jobs**
    - File: `test/gig-skip.test.js`; run `screen_jobs.js --skip` against a temp-dir applicant fixture
    - **Validates: Requirements 4.2**

  - [ ]* 5.2 Write integration tests in `test/gig-skip.test.js`
    - A fixture with one `flagged` and one `unverified`-only job: `--skip` skips only the flagged job
    - Each Gig_Filter enabled alone runs alone (via `Filters.enabledFor`)
    - _Requirements: 1.2, 1.3, 4.2, 13.6, 13.7, 13.9_

- [ ] 6. Update steering documentation
  - [ ] 6.1 Add `.kiro/steering/filter-ai-training-gig.md`, `filter-gig-marketplace.md` and `filter-recruiter-spam.md`
    - Follow the layout of `.kiro/steering/filter-clearance.md`
    - Each doc covers: what the filter screens for; enabling it in `profile.search.filters`; the three verdicts and the flagging rule (denylisted employer or strong mill wording only); `allowCompanies` / `denyCompanies`; how to judge an `unverified` result from the posting; that a gig posting from an identifiable employer is never skipped automatically
    - Describe `scripts/filters/data/gig-companies.json` and the steps to add a denylisted company or mill phrase
    - State that `profile.search.employment` and `profile.search.avoid` remain the authority for employment types and avoided employers
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.6, 11.4_

  - [ ] 6.2 Update `.kiro/steering/job-hunting.md`
    - List `ai-training-gig`, `gig-marketplace` and `recruiter-spam` next to the filter documentation entries and in the `scripts/filters/<id>.js` file-map row
    - _Requirements: 14.5_

- [ ] 7. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Do not start task 1 until tasks 5 and 6 of the posting-text-screening plan are complete; do not start tasks 5.1 and 5.2 until its task 7 is complete
- Each task references specific requirements for traceability
- Property tests validate universal correctness properties; unit tests validate specific examples and edge cases
- Run `npm test` with limited parallelism in this container; avoid watch mode

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "4.2"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1", "2.2", "2.3"] },
    { "id": 3, "tasks": ["1.4", "4.1", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10", "2.11", "2.12", "2.13", "2.14", "2.15", "2.16", "2.17"] },
    { "id": 4, "tasks": ["1.5", "4.3"] },
    { "id": 5, "tasks": ["1.6", "4.4"] },
    { "id": 6, "tasks": ["3"] },
    { "id": 7, "tasks": ["5.1", "6.1", "6.2"] },
    { "id": 8, "tasks": ["5.2"] },
    { "id": 9, "tasks": ["7"] }
  ]
}
```
