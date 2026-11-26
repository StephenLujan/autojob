# Requirements Document

## Introduction

This feature adds three separate, opt-in screening filters to `scripts/filters/`: `ai-training-gig`, `gig-marketplace` and `recruiter-spam`. Each filter scans posting text and returns the `clear`, `flagged` or `unverified` verdicts with quoted evidence defined by the posting-text-screening spec. A filter flags a job only when the employer is on a denylist or the posting uses strong mill wording. Gig wording from an identifiable employer, or a posting with a clear pay structure, yields `unverified` and never a skip. The filters share one data file, `scripts/filters/data/gig-companies.json`, and read per-applicant overrides from `profile.search.filterOptions`. The existing `profile.search.employment` and `profile.search.avoid` fields stay the authority for employment types and avoided employers.

Assumptions made where the clarify answers did not give a value:
- This spec depends on the interfaces of the posting-text-screening spec (Verdict, Evidence_Item, Scanned_Text, card-only input, the verdict-only filter registry, and `screen_jobs.js --skip` skipping `flagged` jobs). This spec does not redefine them.
- Company names are compared case-insensitively after trimming whitespace and removing punctuation and common corporate suffixes (Inc, LLC, Ltd, Corp).
- The shared data file holds the default denylist companies and the strong mill phrase lists for all three filters.
- Filter documentation follows the existing `.kiro/steering/filter-clearance.md` layout.
- The Screen_Runner passes each Filter only its own options as the `options` field of the `classify` input (posting-text-screening requirement 8.8). A Gig_Filter never loads the applicant profile itself.
- An Evidence_Item may name a job field (`field: 'company'`), and the Screen_Runner then checks the quote against that field of the job record (posting-text-screening requirement 7.3).

## Glossary

- **Applicant**: The job seeker whose folder `applicants/<id>/` is active.
- **Filter**: A module in `scripts/filters/` registered through `scripts/lib/filters.js` that implements the posting-text-screening verdict interface.
- **AI_Training_Filter**: The Filter `scripts/filters/ai-training-gig.js` with id `ai-training-gig`. It screens for AI-training and data-annotation gig postings.
- **Gig_Marketplace_Filter**: The Filter `scripts/filters/gig-marketplace.js` with id `gig-marketplace`. It screens for freelance and task-marketplace postings.
- **Recruiter_Spam_Filter**: The Filter `scripts/filters/recruiter-spam.js` with id `recruiter-spam`. It screens for mass-recruiting and talent-pool postings that do not describe a real opening.
- **Gig_Filters**: The AI_Training_Filter, the Gig_Marketplace_Filter and the Recruiter_Spam_Filter together.
- **Verdict**: The Posting_Text_Screening result `{ verdict, evidence }` with `verdict` equal to `clear`, `flagged` or `unverified`.
- **Evidence_Item**: An object `{ quote, rule }` or `{ quote, rule, field }`. When `field` is absent, `quote` is an exact substring of the Scanned_Text. When `field` is `company`, `quote` is an exact substring of the job `company` field.
- **Scanned_Text**: The job title followed by the saved posting text, or the Card_Text when the input is card-only, as defined by the posting-text-screening spec.
- **Screen_Runner**: `scripts/screen_jobs.js`.
- **Gig_Data_File**: The JSON file `scripts/filters/data/gig-companies.json` that holds the default denylist companies and the strong mill phrase lists.
- **Denylisted_Employer**: An employer whose normalized name appears in the Gig_Data_File denylist for the running Filter, or in `denyCompanies` for that Filter, and not in `allowCompanies` for that Filter.
- **Strong_Mill_Wording**: Posting text matched by a pattern in the Gig_Data_File phrase list for the running Filter that marks a mill posting, such as an "unlimited earning potential" claim, "no interview, start today" language, or a "pay per task" claim with no employer named.
- **Gig_Wording**: Posting text that describes gig, freelance, per-task or on-demand work but does not qualify as Strong_Mill_Wording.
- **Identifiable_Employer**: A job whose `company` field is non-empty and is not a generic placeholder such as "Confidential", "Hiring Now" or "Private Employer". It matters only for documentation and tests: the Gig_Filters return the same Verdict for Gig_Wording whether or not the employer is identifiable.
- **Clear_Pay_Structure**: Posting text that states a pay amount or range together with its unit (for example hourly, per task or per project).
- **Filter_Options**: The `options` object that the Screen_Runner passes to a Gig_Filter. It equals `profile.search.filterOptions[<filterId>]`, or an empty object when the profile has no entry for that id. `profile.search.filterOptions` as a whole is keyed by Filter id.
- **Allow_Companies**: The list `profile.search.filterOptions.<filterId>.allowCompanies` of employer names that the named Filter never treats as Denylisted_Employers.
- **Deny_Companies**: The list `profile.search.filterOptions.<filterId>.denyCompanies` of extra employer names that the named Filter treats as Denylisted_Employers.
- **Applicant_Validator**: The function `validateFilterOptions` in `scripts/lib/applicant.js`, called from the `show` command in `scripts/applicant.js` next to the unknown-boards check.
- **Profile_Template**: `applicants/_template/profile.js`.
- **Escaped_Hyphen**: A hyphen written as `\-` in markdown-derived posting text, as in `pay\-per\-task`.

## Requirements

### Requirement 1: Three independent opt-in filters

**User Story:** As an applicant, I want to enable each gig or spam filter on its own, so that I screen out only the kinds of postings I do not want.

#### Acceptance Criteria

1. THE AI_Training_Filter SHALL be registered under the id `ai-training-gig`, THE Gig_Marketplace_Filter under the id `gig-marketplace`, and THE Recruiter_Spam_Filter under the id `recruiter-spam`.
2. WHERE an Applicant lists exactly one Gig_Filter id in `profile.search.filters`, THE Screen_Runner SHALL run only that Gig_Filter among the Gig_Filters.
3. WHERE an Applicant lists none of the Gig_Filter ids in `profile.search.filters`, THE Screen_Runner SHALL run none of the Gig_Filters.
4. THE Gig_Filters SHALL each decide their Verdict without reading the result of another Gig_Filter.
5. THE Gig_Filters SHALL each be defined in a separate module file whose name equals the Filter id.

### Requirement 2: Verdicts with quoted evidence

**User Story:** As an applicant, I want every flag or doubt to quote the posting, so that I can check the reason myself.

#### Acceptance Criteria

1. THE Gig_Filters SHALL return a Verdict as defined by the posting-text-screening spec.
2. WHEN a Gig_Filter returns `flagged` or `unverified` for a matched rule, THE Gig_Filter SHALL include an Evidence_Item whose `rule` names the matched rule and whose `quote` is an exact substring of the Scanned_Text, or of the job `company` field when the Evidence_Item has `field` set to `company`.
3. WHEN a Gig_Filter finds no matching rule in complete Scanned_Text, THE Gig_Filter SHALL return `clear` with an empty `evidence` list.
4. WHEN a Gig_Filter receives card-only or truncated input and finds no matching rule, THE Gig_Filter SHALL return `unverified` with an empty `evidence` list.
5. WHEN a job matches more than one rule of a Gig_Filter, THE Gig_Filter SHALL include one Evidence_Item for each matched rule.

### Requirement 3: Flagging rule

**User Story:** As an applicant, I want only clear mills flagged, so that real employers are never skipped by mistake.

#### Acceptance Criteria

1. WHEN the job `company` is a Denylisted_Employer for the running Gig_Filter, THE Gig_Filter SHALL return `flagged` with an Evidence_Item whose `rule` is `denylisted-company`, whose `field` is `company` and whose `quote` is the job `company` value.
2. WHEN the Scanned_Text contains Strong_Mill_Wording for the running Gig_Filter and no Clear_Pay_Structure, THE Gig_Filter SHALL return `flagged` with the matched text as an Evidence_Item quote.
3. WHEN the job has an Identifiable_Employer, the job is not a Denylisted_Employer for the running Gig_Filter, and the Scanned_Text contains Gig_Wording but no Strong_Mill_Wording, THE Gig_Filter SHALL return `unverified` with the matched text as an Evidence_Item quote.
4. WHEN the Scanned_Text contains Gig_Wording and Clear_Pay_Structure, and the job is not a Denylisted_Employer for the running Gig_Filter, THE Gig_Filter SHALL return `unverified` with the Gig_Wording and the pay text as Evidence_Items.
5. WHEN the Scanned_Text contains both Strong_Mill_Wording and Clear_Pay_Structure for a job that is not a Denylisted_Employer, THE Gig_Filter SHALL return `unverified` with the matched Strong_Mill_Wording and the pay text as Evidence_Items.
6. THE Gig_Filters SHALL return `flagged` only through the rules in acceptance criteria 1 and 2 of this requirement.
7. WHEN the Scanned_Text contains Gig_Wording but no Strong_Mill_Wording, and the job is not a Denylisted_Employer, THE Gig_Filter SHALL return `unverified` with the matched text as an Evidence_Item quote, whether or not the job has an Identifiable_Employer.

### Requirement 4: No auto-skip for identifiable gig employers

**User Story:** As an applicant, I want gig work from a real employer left on my list, so that I decide whether it suits me.

#### Acceptance criteria

1. WHEN the job has an Identifiable_Employer that is not a Denylisted_Employer and the Scanned_Text contains no Strong_Mill_Wording, THE Gig_Filters SHALL return a Verdict other than `flagged`.
2. WHILE the Screen_Runner is in Skip_Mode, THE Screen_Runner SHALL leave the status of every job that has only `clear` or `unverified` Gig_Filter Verdicts unchanged.
3. THE Gig_Filters SHALL return `flagged` for no job solely because the posting describes gig, freelance, contract, per-task, part-time or on-demand work.
4. WHEN a Gig_Filter returns `unverified` for Gig_Wording, THE Gig_Filter SHALL name the Gig_Wording rule in the Evidence_Item `rule` so that the Screen_Runner output shows why the job needs a manual check.

### Requirement 5: AI-training gig screening

**User Story:** As an applicant, I want AI-training gig mills identified, so that I do not spend time on task-based annotation listings that are not jobs.

#### Acceptance Criteria

1. WHEN the Scanned_Text describes AI training, data annotation, model evaluation or prompt-writing work as paid per task or per project, THE AI_Training_Filter SHALL treat the text as Gig_Wording.
2. WHEN the Scanned_Text matches a Strong_Mill_Wording pattern in the `ai-training-gig` phrase list of the Gig_Data_File, THE AI_Training_Filter SHALL return `flagged` with the matched text as an Evidence_Item quote.
3. WHEN the job `company` is in the `ai-training-gig` denylist of the Gig_Data_File, THE AI_Training_Filter SHALL return `flagged` unless the company is in Allow_Companies for `ai-training-gig`.
4. THE AI_Training_Filter SHALL ignore wording about artificial intelligence that describes ordinary employment, such as a salaried "machine learning engineer" role, when the Scanned_Text has no per-task or per-project pay wording.

### Requirement 6: Gig-marketplace screening

**User Story:** As an applicant, I want freelance and task-marketplace listings identified, so that I can keep the real employers and drop the lead-generation listings.

#### Acceptance Criteria

1. WHEN the Scanned_Text describes work obtained by bidding, by claiming tasks, or by signing up as an independent provider on a marketplace, THE Gig_Marketplace_Filter SHALL treat the text as Gig_Wording.
2. WHEN the Scanned_Text matches a Strong_Mill_Wording pattern in the `gig-marketplace` phrase list of the Gig_Data_File, THE Gig_Marketplace_Filter SHALL return `flagged` with the matched text as an Evidence_Item quote.
3. WHEN the job `company` is in the `gig-marketplace` denylist of the Gig_Data_File, THE Gig_Marketplace_Filter SHALL return `flagged` unless the company is in Allow_Companies for `gig-marketplace`.
4. THE Gig_Marketplace_Filter SHALL leave the decision on employment types such as contract, temporary or part-time to `profile.search.employment` and SHALL treat those types alone as no match.

### Requirement 7: Recruiter-spam screening

**User Story:** As an applicant, I want talent-pool and mass-recruiting postings identified, so that I see only postings for real openings.

#### Acceptance Criteria

1. WHEN the Scanned_Text describes a talent pool, a future-openings list or a general resume collection with no specific role, THE Recruiter_Spam_Filter SHALL treat the text as spam wording.
2. WHEN the Scanned_Text matches a Strong_Mill_Wording pattern in the `recruiter-spam` phrase list of the Gig_Data_File, THE Recruiter_Spam_Filter SHALL return `flagged` with the matched text as an Evidence_Item quote.
3. WHEN the job `company` is in the `recruiter-spam` denylist of the Gig_Data_File, THE Recruiter_Spam_Filter SHALL return `flagged` unless the company is in Allow_Companies for `recruiter-spam`.
4. WHEN the Scanned_Text contains talent-pool wording and the job has an Identifiable_Employer that is not a Denylisted_Employer, THE Recruiter_Spam_Filter SHALL return `unverified` with the matched text as an Evidence_Item quote.
5. THE Recruiter_Spam_Filter SHALL leave the decision on employers the Applicant avoids to `profile.search.avoid`.
6. THE Gig_Data_File SHALL NOT list talent-pool, future-openings or general resume-collection wording as Strong_Mill_Wording for the `recruiter-spam` id, so that this wording from an employer that is not a Denylisted_Employer always gives `unverified`.

### Requirement 8: Shared data file

**User Story:** As a maintainer, I want one data file for denylists and mill phrases, so that I update the lists without editing code.

#### Acceptance Criteria

1. THE Gig_Data_File SHALL exist at `scripts/filters/data/gig-companies.json` and hold, for each Gig_Filter id, a `denyCompanies` list and a `millPhrases` list.
2. WHEN a Gig_Filter loads, THE Gig_Filter SHALL read the denylist and phrase lists for its own id from the Gig_Data_File.
3. IF the Gig_Data_File is missing, is not valid JSON, or lacks the section for a Gig_Filter id, THEN THE Gig_Filter SHALL throw an error that names the file path and the problem.
4. THE Gig_Data_File SHALL contain only plain strings and JSON-serializable regular-expression source strings, so that the data file holds no code.
5. IF a `millPhrases` entry is not a valid regular expression, THEN THE Gig_Filter SHALL throw an error that names the entry and the Filter id.
6. THE Gig_Filters SHALL read and validate the Gig_Data_File on the first call to `classify`, and THE Gig_Filter modules SHALL NOT read the Gig_Data_File when they are loaded or when the Filter registry lists Filter ids, so that an invalid data file affects only Applicants who enable a Gig_Filter.
7. THE Gig_Data_File entries SHALL write the separator between words as a plain space, and THE Gig_Filters SHALL treat each plain space or plain hyphen in an entry, outside a character class, as the separators allowed by Requirement 12.3.

### Requirement 9: Per-applicant options

**User Story:** As an applicant, I want to allow or deny specific companies for each filter, so that I can correct the shared list for my own search.

#### Acceptance Criteria

1. WHERE `profile.search.filterOptions.<filterId>.denyCompanies` lists an employer, THE Gig_Filter with that id SHALL treat the employer as a Denylisted_Employer for that Applicant.
2. WHERE `profile.search.filterOptions.<filterId>.allowCompanies` lists an employer, THE Gig_Filter with that id SHALL treat the employer as not a Denylisted_Employer for that Applicant, even when the Gig_Data_File lists the employer.
3. WHERE an employer is in both `allowCompanies` and `denyCompanies` of one Filter, THE Gig_Filter SHALL treat the employer as not a Denylisted_Employer.
4. WHEN a Gig_Filter compares an employer name with a list entry, THE Gig_Filter SHALL compare the names case-insensitively after trimming whitespace and removing punctuation and the suffixes Inc, LLC, Ltd and Corp.
5. WHERE `profile.search.filterOptions` is absent or has no entry for a Gig_Filter id, THE Gig_Filter SHALL use only the Gig_Data_File lists.
6. THE `allowCompanies` option SHALL change only the denylist rule and SHALL leave the Strong_Mill_Wording rule unchanged.
7. THE Gig_Filters SHALL read `allowCompanies` and `denyCompanies` only from the `options` field of the `classify` input, and SHALL NOT load the applicant profile, read `process.argv` or call the context loader.

### Requirement 10: Profile validation and template

**User Story:** As an applicant, I want bad filter options reported when my profile loads, so that a typo does not silently disable a filter.

#### Acceptance Criteria

1. THE Applicant_Validator SHALL validate `profile.search.filterOptions` when it is present.
2. IF `filterOptions` is not a plain object (a value of another type, an array or `null`), THEN THE Applicant_Validator SHALL report a problem naming `search.filterOptions`.
3. IF `filterOptions` has a key that is not the id of a registered Filter, THEN THE Applicant_Validator SHALL report a problem naming the key.
4. IF the value under a Filter id is not a plain object, or `allowCompanies` or `denyCompanies` under a Filter id is not an array of non-empty strings, THEN THE Applicant_Validator SHALL report a problem naming the Filter id and, for a list, the option.
5. IF `filterOptions` has an option key under a Filter id that the Filter does not declare in its `optionKeys` list, THEN THE Applicant_Validator SHALL report a problem naming the Filter id and the unknown key. Each Gig_Filter SHALL declare `optionKeys` equal to `allowCompanies` and `denyCompanies`, and the `clearance` Filter declares none.
6. IF `profile.search.filters` lists an id that is not a registered Filter, THEN THE Applicant_Validator SHALL report a problem naming the id.
7. WHEN the Applicant_Validator reports a problem, THE Applicant_Validator SHALL include the problem in the `problems` output of `node scripts/applicant.js show`.
8. THE Profile_Template SHALL document `filterOptions`, the `allowCompanies` and `denyCompanies` options, and the three Gig_Filter ids as values for `filters`, with an example in a comment.

### Requirement 11: Employment and avoided employers stay authoritative

**User Story:** As an applicant, I want one place to set employment types and avoided employers, so that the gig filters never contradict or duplicate my other settings.

#### Acceptance Criteria

1. THE Gig_Filters SHALL read no setting from `profile.search.employment` and SHALL make no employment-type decision.
2. THE Gig_Filters SHALL read no setting from `profile.search.avoid` and SHALL make no avoided-employer decision.
3. THE Applicant_Validator SHALL accept `filterOptions` with no `employment` or `avoid` key and SHALL report a problem for an `employment` or `avoid` key under a Gig_Filter id.
4. THE documentation SHALL state that `profile.search.employment` and `profile.search.avoid` remain the authority for employment types and avoided employers.

### Requirement 12: Escaped-hyphen tolerance

**User Story:** As an applicant, I want filters to match wording in markdown-derived posting text, so that escaped punctuation does not hide a mill phrase.

#### Acceptance Criteria

1. WHEN the Scanned_Text writes a hyphenated phrase with an Escaped_Hyphen, THE Gig_Filters SHALL match the phrase the same way as when the Scanned_Text writes the phrase with a plain hyphen.
2. WHEN a Gig_Filter matches a phrase containing an Escaped_Hyphen, THE Gig_Filter SHALL return the quote exactly as the quote appears in the Scanned_Text, including the backslash.
3. WHEN the Scanned_Text separates the words of a phrase with a space, a plain hyphen, an Escaped_Hyphen, or a non-breaking space, THE Gig_Filters SHALL treat the separators as equivalent for matching.
4. THE Gig_Filters SHALL match phrases case-insensitively.

### Requirement 13: Unit tests

**User Story:** As a maintainer, I want unit tests for the new filters, so that later changes do not turn a real employer into a flag.

#### Acceptance Criteria

1. THE test suite SHALL include a test file for each Gig_Filter covering a flagged denylisted employer, a flagged Strong_Mill_Wording posting with a quote, an `unverified` identifiable-employer gig posting, an `unverified` clear-pay-structure posting, a `clear` posting, a card-only `unverified` result and a truncated-input `unverified` result.
2. THE test suite SHALL include a test that a Gig_Filter returns a Verdict other than `flagged` for gig wording from an identifiable employer.
3. THE test suite SHALL include tests for `allowCompanies` and `denyCompanies` overriding the Gig_Data_File, including the case where one employer is in both lists.
4. THE test suite SHALL include a test that each Evidence_Item quote is a substring of the Scanned_Text, and a test of Escaped_Hyphen matching that checks the returned quote keeps the backslash.
5. THE test suite SHALL include tests for the Applicant_Validator covering a valid `filterOptions`, a non-object value, an unknown Filter id, a non-array list, an empty-string entry and an unknown option key.
6. THE test suite SHALL include tests that each Gig_Filter runs independently when enabled alone, that the Gig_Data_File loads with all three sections, and that requiring a Gig_Filter module and listing Filter ids do not read the Gig_Data_File.
7. THE test suite SHALL include a test that `--skip` leaves jobs with only `unverified` Gig_Filter Verdicts at their current status.
8. WHEN `npm test` runs, THE test suite SHALL pass with the new tests included.
9. THE tests SHALL use a temporary directory and leave real applicant folders unchanged.
10. THE tests SHALL call each Gig_Filter with `options` supplied directly in the `classify` input, and SHALL NOT need an applicant profile on disk.

### Requirement 14: Steering documentation

**User Story:** As a future Kiro session, I want one steering doc per filter and an updated start-here file, so that I read verdicts correctly and enable the right filters.

#### Acceptance Criteria

1. THE documentation SHALL add `.kiro/steering/filter-ai-training-gig.md`, `.kiro/steering/filter-gig-marketplace.md` and `.kiro/steering/filter-recruiter-spam.md`, one for each Gig_Filter.
2. THE documentation in each filter steering doc SHALL describe what the Filter screens for, how to enable it in `profile.search.filters`, the three Verdicts with the flagging rule of Requirement 3, the `allowCompanies` and `denyCompanies` options, and how to judge an `unverified` result from the posting.
3. THE documentation in each filter steering doc SHALL state that a gig posting from an Identifiable_Employer is never skipped automatically.
4. THE documentation SHALL describe the Gig_Data_File location and the steps to add a denylisted company or a mill phrase.
5. THE documentation SHALL update `.kiro/steering/job-hunting.md` to list the filter ids `ai-training-gig`, `gig-marketplace` and `recruiter-spam` next to the filter documentation entries and the `scripts/filters/<id>.js` file-map row.
6. THE documentation SHALL state in the steering docs that `profile.search.employment` and `profile.search.avoid` remain the authority for employment types and avoided employers.
