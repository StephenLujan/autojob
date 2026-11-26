# Requirements Document

## Introduction

The applicant profile (`applicants/<id>/profile.js`) records skills as a flat `skills` array plus an `experienceYears` map. That shape cannot tell paid experience from hobby or self-taught skills, so years-of-experience screeners can be answered from the wrong evidence. Work authorization is two booleans (`answers.workAuthorized`, `answers.requiresSponsorship`) that cannot express "authorized now but needs sponsorship later" or "eligible but not yet authorized". Language ability is not recorded at all.

This feature makes three profile changes and updates the code, templates, tests and steering that depend on them:

1. One `skills` block, `skills: { paid: [{ name, years, lastUsed }], other: [{ name, note? }] }`, replaces the flat `skills` array and the `experienceYears` map.
2. A precise work-authorization status (`answers.workAuthStatus`) sits next to the two existing booleans, and `applicant.js show` reports a problem when they disagree.
3. A `languages` list records each language as `certified` or `self-assessed`.

Out of scope: job scoring or grading, and any edit to existing applicants' `profile.js` files by the implementation.

Assumptions made where the clarify answers left room:
- The migration is a `show` problem, not a converter. Old data is not preserved; Kiro re-derives the new block from `resume.md` and `workHistory`.
- `applicant.js` currently defines `gaps()` locally. It moves to `scripts/lib/applicant.js` and is exported so unit tests can reach it.
- Status-to-boolean mapping (approved): `authorized` = authorized now and needs no sponsorship now or later (`workAuthorized` true, `requiresSponsorship` false); `needs-sponsorship` = authorized to work now but will need sponsorship in the future (true, true); `eligible-not-authorized` = not authorized to work now and needs an employer to sponsor or petition (false, true). `workAuthorized` means authorized now; `requiresSponsorship` means needs sponsorship at any point.
- Both existing applicants (`other-applicant`, `stephen-lujan`) are in the Legacy_Skills_Shape. `show` reports the legacy problem for each until their skills are re-derived through the Setup_Interview. This spec never edits their `profile.js` unless the user asks.
- Language levels `basic`, `conversational`, `fluent`, in ascending order, are the allowed self-assessed levels.

## Glossary

- **Profile**: The module exported by `applicants/<id>/profile.js` for one applicant.
- **Skills_Block**: The `skills` object in the Profile with arrays `paid` and `other`.
- **Paid_Skill**: A `skills.paid` entry `{ name, years, lastUsed }` for a skill used in paid work. `years` is a non-negative number, and fractional values such as `0.25` are valid. `lastUsed` is `YYYY`, `YYYY-MM` or `'present'`.
- **Other_Skill**: A `skills.other` entry `{ name, note? }` for a hobby, self-taught or personal-project skill. `note` is an optional string of at most 120 characters.
- **Legacy_Skills_Shape**: A Profile in which `skills` is an array, or in which `experienceYears` is present.
- **Work_Auth_Status**: The value of `answers.workAuthStatus`: `authorized` (authorized now, no sponsorship now or later), `needs-sponsorship` (authorized now, sponsorship needed in the future), `eligible-not-authorized` (not authorized now, an employer must sponsor or petition), or `null` (ask the applicant).
- **Auth_Booleans**: `answers.workAuthorized` (authorized to work now) and `answers.requiresSponsorship` (needs sponsorship at any point).
- **Language_Entry**: A `languages` entry, either `{ language, type: 'certified', certificate, level }` or `{ language, type: 'self-assessed', level }`. A `type` of `null` means ask the applicant.
- **Language_Level**: For self-assessed entries, one of `basic`, `conversational`, `fluent`. For certified entries, the level string printed on the certificate (for example `B2`).
- **Applicant_Lib**: `scripts/lib/applicant.js`.
- **Applicant_CLI**: `scripts/applicant.js`, including the `show` command.
- **Gaps_Function**: `gaps()`, which walks the Profile and collects `TODO` strings and `null` values by dotted path. Its array walk covers only `skills.paid`, `skills.other` and `languages`.
- **Skill_Match**: The procedure of Requirement 7 that maps the skill named in a screener question to Paid_Skill entries.
- **Show_Output**: The JSON printed by `applicant.js show`, with fields `problems` and `unknownAskWhenNeeded`.
- **Setup_Interview**: The new-applicant and new-resume procedure in `.kiro/steering/applicant-setup.md`.
- **Apply_Flow**: The application procedure in `.kiro/steering/job-application.md`.
- **Agent**: Kiro, driving the job-hunting scripts.
- **Existing_Profile**: Any `applicants/<id>/profile.js` other than `applicants/_template/profile.js`.

## Requirements

### Requirement 1: Skills block split

**User Story:** As an applicant, I want my skills split into paid and other, so that years-of-experience answers only count paid work.

#### Acceptance Criteria

1. THE Profile SHALL hold skills in a single Skills_Block of the shape `{ paid: [{ name, years, lastUsed }], other: [{ name, note? }] }`.
2. THE Applicant_Lib SHALL provide a function that validates a Profile's Skills_Block and returns a list of problem strings.
3. IF a Paid_Skill lacks a non-empty string `name`, THEN THE Applicant_Lib SHALL return a problem naming the entry's index in `skills.paid`.
4. IF a Paid_Skill `years` is neither a non-negative number nor `null`, THEN THE Applicant_Lib SHALL return a problem naming the entry.
5. IF a Paid_Skill `lastUsed` is neither `null`, `'present'`, nor a string matching `YYYY` or `YYYY-MM`, THEN THE Applicant_Lib SHALL return a problem naming the entry.
6. IF an Other_Skill lacks a non-empty string `name`, or has a `note` that is neither absent, `null`, nor a string of at most 120 characters, THEN THE Applicant_Lib SHALL return a problem naming the entry's index in `skills.other`.
7. IF `skills.paid` or `skills.other` is present, is not `null`, and is not an array, THEN THE Applicant_Lib SHALL return a problem naming the offending key.
8. THE Applicant_Lib SHALL accept empty `paid` and `other` arrays without a problem.
9. WHEN Applicant_CLI `show` runs, THE Applicant_CLI SHALL append every problem returned by the Skills_Block validation to `problems` in Show_Output.
10. IF `skills` is a number or a string, THEN THE Applicant_Lib SHALL return a problem that names `skills` and states that an object `{ paid, other }` is expected. IF `skills` is an array, THEN THE Applicant_Lib SHALL report only the Legacy_Skills_Shape problem of Requirement 2.1 for `skills` and SHALL NOT also report this non-object problem.
11. IF `skills`, `skills.paid`, `skills.other` or `languages` is `null`, THEN THE Applicant_Lib SHALL return no validation problem for that key, and THE Gaps_Function SHALL report that key once, in the form defined in Requirement 3.

### Requirement 2: Legacy profile migration

**User Story:** As a maintainer, I want old profiles flagged on the old shape, so that Kiro re-derives the skills data instead of silently using stale fields.

#### Acceptance Criteria

1. WHEN Applicant_CLI `show` runs on a Profile with the Legacy_Skills_Shape, THE Applicant_CLI SHALL add one problem to `problems` that names each legacy key found (`skills` as an array, `experienceYears`), and this SHALL be the only problem reported for a `skills` array (see Requirement 1.10).
2. THE problem text for the Legacy_Skills_Shape SHALL tell the Agent to re-derive `skills: { paid, other }` from `resume.md` and `workHistory`, to follow the skills step of the Setup_Interview, to delete `experienceYears`, and to ask the applicant when the paid/other split is unclear.
3. THE Applicant_CLI SHALL leave every Existing_Profile unmodified when `show` runs.
4. THE implementation SHALL provide no automatic converter for the Legacy_Skills_Shape.
5. THE implementation SHALL NOT modify any Existing_Profile, `notes.md` or `resume.md` under `applicants/<id>/` unless the user explicitly asks for that edit.
6. WHERE the user asks for a one-time edit of an Existing_Profile, THE Agent SHALL perform that edit through the Setup_Interview procedure.
7. WHEN Applicant_CLI `show` runs on `other-applicant` or `stephen-lujan`, THE Applicant_CLI SHALL report the legacy problem for that applicant until the applicant's skills are re-derived through the Setup_Interview.

### Requirement 3: Null handling in gaps

**User Story:** As an applicant, I want unknown values inside the skills block treated as questions to ask, so that the Agent never guesses a number or date.

#### Acceptance Criteria

1. THE Applicant_Lib SHALL export the Gaps_Function.
2. WHEN a Paid_Skill has `years: null` or `lastUsed: null`, THE Gaps_Function SHALL add the path `skills.paid[<index>].years` or `skills.paid[<index>].lastUsed` to the `unknown` list.
3. WHEN `skills` is `null`, THE Gaps_Function SHALL add `skills` to the `unknown` list once, and WHEN `skills.paid`, `skills.other` or `languages` is `null`, THE Gaps_Function SHALL add that dotted path to the `unknown` list once, using the same path style.
4. WHEN a Paid_Skill or Other_Skill has a string field containing the word `TODO`, THE Gaps_Function SHALL add the indexed path to the `todo` list.
5. THE Gaps_Function SHALL add no path for an optional key, namely `skills.other[<index>].note` and `languages[<index>].certificate` of a `self-assessed` Language_Entry, even when its value is `null`.
6. WHEN `skills.paid` or `skills.other` is an empty array, THE Gaps_Function SHALL add no path for that array.
7. THE Gaps_Function SHALL walk arrays only under `skills.paid`, `skills.other` and `languages`, so that a `null` or `TODO` inside any other array (`workHistory`, `education`, `search.employers` and every other array) creates no gap.
8. WHEN Applicant_CLI `show` runs, THE Applicant_CLI SHALL list the paths from the Gaps_Function `unknown` list in `unknownAskWhenNeeded`, and the paths from the `todo` list in a `Fill in:` entry of `problems`.

### Requirement 4: Work-authorization status

**User Story:** As an applicant, I want a precise work-authorization status, so that sponsorship and authorization questions are answered correctly in cases the two booleans cannot express.

#### Acceptance Criteria

1. THE Profile SHALL hold `answers.workAuthStatus` next to `answers.workAuthorized` and `answers.requiresSponsorship`, and SHALL keep both Auth_Booleans.
2. THE Work_Auth_Status SHALL take one of the values `authorized`, `needs-sponsorship`, `eligible-not-authorized`, or `null`.
3. IF Work_Auth_Status is a value other than the four allowed ones, THEN THE Applicant_Lib SHALL return a problem listing the allowed values.
4. WHEN Work_Auth_Status is `authorized`, THE Applicant_Lib SHALL expect `workAuthorized` true and `requiresSponsorship` false.
5. WHEN Work_Auth_Status is `needs-sponsorship`, THE Applicant_Lib SHALL expect `workAuthorized` true and `requiresSponsorship` true.
6. WHEN Work_Auth_Status is `eligible-not-authorized`, THE Applicant_Lib SHALL expect `workAuthorized` false and `requiresSponsorship` true.
7. IF Work_Auth_Status is non-null and a non-null Auth_Boolean differs from the expected value, THEN THE Applicant_CLI SHALL add a problem to `problems` that names the status, the disagreeing boolean, its current value and its expected value.
8. WHILE an Auth_Boolean is `null`, THE Applicant_Lib SHALL treat that boolean as not disagreeing with Work_Auth_Status.
9. WHILE Work_Auth_Status is `null`, THE Applicant_Lib SHALL report no disagreement problem.
10. WHEN Work_Auth_Status is `null`, THE Gaps_Function SHALL list `answers.workAuthStatus` in `unknown`, and Applicant_CLI `show` SHALL include it in `unknownAskWhenNeeded`.
11. THE disagreement check SHALL be a pure function of the Profile, so that it runs without network access or filesystem access.

### Requirement 5: Language proficiency

**User Story:** As an applicant, I want my languages recorded as certified or self-assessed, so that the Agent never claims a certificate I do not hold.

#### Acceptance Criteria

1. THE Profile SHALL hold `languages` as an array of Language_Entry objects.
2. WHEN a Language_Entry has `type: 'certified'`, THE Applicant_Lib SHALL require a non-empty string `certificate` and a non-empty string `level`.
3. WHEN a Language_Entry has `type: 'self-assessed'`, THE Applicant_Lib SHALL require `level` to be one of `basic`, `conversational`, `fluent`.
4. IF a Language_Entry has a `type` other than `certified`, `self-assessed` or `null`, THEN THE Applicant_Lib SHALL return a problem naming the entry's index.
5. IF a `self-assessed` Language_Entry carries a `certificate` value, THEN THE Applicant_Lib SHALL return a problem naming the entry's index.
6. IF a Language_Entry lacks a non-empty string `language`, THEN THE Applicant_Lib SHALL return a problem naming the entry's index.
7. WHEN a Language_Entry has `type: null`, THE Gaps_Function SHALL add `languages[<index>].type` to the `unknown` list.
8. WHEN `languages` is an empty array, THE Applicant_Lib and THE Gaps_Function SHALL report no problem and no unknown path.
9. WHEN Applicant_CLI `show` runs, THE Applicant_CLI SHALL append the language problems to `problems`.

### Requirement 6: Setup interview

**User Story:** As an applicant, I want the setup interview to derive the paid/other split from my resume and work history, so that I only answer what the documents cannot tell.

#### Acceptance Criteria

1. WHEN the Agent drafts a Profile in the Setup_Interview, THE Setup_Interview SHALL direct the Agent to classify each skill from `resume.md` as paid when the skill appears in a work-history job's bullets or title, and as other when it appears only in sections outside work history (projects, hobbies, education, a skills list).
2. THE Setup_Interview SHALL direct the Agent to compute `years` for each Paid_Skill from `workHistory` dates, counting overlapping jobs once per skill, rounding down, and showing the arithmetic to the applicant.
3. THE Setup_Interview SHALL direct the Agent to set `lastUsed` from the end date of the most recent job that used the skill.
4. IF the classification of a skill is unclear, THEN THE Setup_Interview SHALL direct the Agent to ask the applicant in the grouped interview message, and to leave the skill's uncertain field `null` until answered.
5. THE Setup_Interview SHALL direct the Agent to ask for hobby, self-taught and personal-project skills and to record each as an Other_Skill with an optional note.
6. THE Setup_Interview SHALL direct the Agent to ask which of `authorized`, `needs-sponsorship` and `eligible-not-authorized` applies, to set Work_Auth_Status from the answer, and to set both Auth_Booleans to the matching values.
7. THE Setup_Interview SHALL direct the Agent to ask which languages the applicant uses, whether each is backed by a certificate (recording certificate name and level) or is self-assessed (recording `basic`, `conversational` or `fluent`).
8. THE Setup_Interview SHALL remove the instruction to fill `skills` as a flat list and to compute `experienceYears`.
9. WHERE the applicant updates an applicant from a new resume, THE Setup_Interview SHALL apply the same paid/other derivation and the Legacy_Skills_Shape instructions from Requirement 2.

### Requirement 7: Apply flow answers

**User Story:** As an applicant, I want application answers drawn from the correct evidence, so that no screener answer overstates my experience, authorization or language ability.

#### Acceptance Criteria

1. WHEN an application asks "how many years of X", THE Apply_Flow SHALL direct the Agent to apply Skill_Match and to answer with the `years` of the matching Paid_Skill rounded down to a whole number, counting no Other_Skill and no certification.
2. THE Apply_Flow SHALL define Skill_Match as: compare the skill in the question to `skills.paid` names case-insensitively, ignoring punctuation and a trailing version or edition word, accept clear synonyms and abbreviations, and use the largest `years` when several entries match.
3. IF no Paid_Skill matches the skill asked about, THEN THE Apply_Flow SHALL direct the Agent to look at `workHistory` titles, employers and bullets and at `resume.md`, and to sum the paid years of the roles that clearly involve the skill.
4. IF the Agent is unsure whether a role involves the skill, THEN THE Apply_Flow SHALL direct the Agent to ask the applicant.
5. IF the skill does not appear in the applicant's paid work, THEN THE Apply_Flow SHALL direct the Agent to answer `0`.
6. IF the matching Paid_Skill has `years: null`, THEN THE Apply_Flow SHALL direct the Agent to ask the applicant, and to save the answer into the Skills_Block per the existing rule that answers are saved to `profile.js`.
7. WHEN an application asks whether the applicant has a skill, hobby or familiarity that matches an Other_Skill, THE Apply_Flow SHALL direct the Agent to answer truthfully from that entry and to describe it as non-paid experience wherever the form allows free text.
8. WHEN a form splits sponsorship into a "now" question and an "in the future" question, THE Apply_Flow (F3) SHALL direct the Agent to let Work_Auth_Status decide each answer: `authorized` answers No and No, `needs-sponsorship` answers No for now and Yes for the future, and `eligible-not-authorized` answers Yes and Yes.
9. WHEN a form asks a single "will you now or in the future require sponsorship" question, THE Apply_Flow (F3) SHALL direct the Agent to answer from `requiresSponsorship`.
10. WHEN a form asks whether the applicant is legally authorized to work, THE Apply_Flow (F3) SHALL direct the Agent to answer from `workAuthorized`.
11. IF Work_Auth_Status and the Auth_Booleans disagree, THEN THE Apply_Flow (F3) SHALL direct the Agent to stop and ask the applicant instead of answering.
12. IF Work_Auth_Status is `null`, THEN THE Apply_Flow SHALL direct the Agent to ask the applicant, to save the status and both Auth_Booleans, and to continue.
13. WHEN an application question has options that fit none of the three statuses exactly (for example "authorized, but will need sponsorship"), THE Apply_Flow SHALL direct the Agent to pick the option whose meaning matches the recorded status and to ask the applicant if no option does.
14. WHEN an application asks for language proficiency, THE Apply_Flow SHALL direct the Agent to choose an option no higher than the recorded Language_Level for that language.
15. IF an application asks whether the applicant holds a language certificate or test result that no `certified` Language_Entry records, THEN THE Apply_Flow SHALL direct the Agent to answer No or to leave the field blank.
16. IF the `type` of the Language_Entry for the asked language is `null`, or no Language_Entry exists for that language, THEN THE Apply_Flow SHALL direct the Agent to ask the applicant and to save the answer into `languages`.
17. WHEN a form's proficiency scale maps ambiguously to the recorded level, THE Apply_Flow SHALL direct the Agent to pick the lower of the candidate options.
18. THE Apply_Flow SHALL apply these rules in the F3 (common fields, work authorization) and F6 (knockout screeners, years of experience) sections.

### Requirement 8: Template and steering

**User Story:** As a maintainer, I want the template, steering and fit notes to match the new shape, so that new applicants and later sessions use the new fields.

#### Acceptance Criteria

1. THE `applicants/_template/profile.js` SHALL replace the flat `skills` array and the `experienceYears` map with a documented Skills_Block whose commented examples show one Paid_Skill and one Other_Skill.
2. THE `applicants/_template/profile.js` SHALL add `answers.workAuthStatus: null` with a comment listing its three values and the boolean pairs each implies.
3. THE `applicants/_template/profile.js` SHALL add `languages: []` with commented examples of a `certified` entry and a `self-assessed` entry.
4. THE `applicants/_template/notes.md` SHALL describe paid versus other experience in the "Experience ground truth" section, and SHALL state that `notes.md` holds wording decisions while the Skills_Block holds the numbers.
5. THE `.kiro/steering/job-search.md` `--fit "<one line>"` annotate step (around lines 82-87) SHALL tell the Agent to cite only Paid_Skills as experience in the one-line fit note and to label an Other_Skill as non-paid when mentioned, and SHALL make the years-required comparison in that step (around line 83) compare against `skills.paid` years as well. THE "fit the applicant" bullet near line 98 is a keep criterion and SHALL be left unchanged as a fit note.
6. THE `.kiro/steering/job-hunting.md` SHALL state that the Skills_Block, Work_Auth_Status and `languages` are among the sources of answers, and that a `null` in them means ask and save.
7. THE `.kiro/steering/ats-playbooks.md` SHALL carry a one-line pointer near line 69, where sponsorship is answered from `profile.answers`, stating that F3 in `job-application.md` governs sponsorship and work-authorization answers.
8. THE `.kiro/steering/applicant-setup.md` and `.kiro/steering/job-application.md` SHALL be updated as stated in Requirements 6 and 7.
9. THE implementation SHALL add no job scoring or grading logic to any script or steering document.
10. THE `README.md` SHALL be left unchanged unless it mentions `experienceYears` or the flat `skills` array.

### Requirement 9: Unit tests

**User Story:** As a maintainer, I want unit tests for the new validation, so that regressions are caught without a browser or network.

#### Acceptance Criteria

1. THE test suite SHALL add tests under `test/` using the existing `node:test` style, run by `npm test`.
2. THE tests SHALL run without network access and without Chrome, and no test SHALL read or modify an Existing_Profile or any other real applicant folder.
3. THE tests SHALL build Profile objects in memory and pass them to the Applicant_Lib functions.
4. WHERE a test exercises the Applicant_CLI `show` wiring, THE test SHALL run against a temporary applicant folder named `zz-skills-split-test` and SHALL delete that folder afterwards, or THE test SHALL call the validators directly instead.
5. THE tests SHALL cover the Skills_Block validation for a valid block, an empty block, and each problem case in Requirement 1.
6. THE tests SHALL cover Legacy_Skills_Shape detection for a flat `skills` array, for a non-object `skills` (number, string), for `experienceYears` alone, and for the new shape producing no legacy problem.
7. THE tests SHALL cover the Gaps_Function for `null` `years`, `null` `lastUsed`, `null` `skills`, an absent `note`, a `null` `certificate` on a self-assessed entry, empty arrays, a `TODO` string in an entry, a `null` or `TODO` inside `workHistory` and `education` creating no gap, `null` `skills.paid`, `skills.other` and `languages`, and a `null` Language_Entry `type`.
8. THE tests SHALL cover the work-authorization consistency check for each of the three statuses with matching booleans, each status with one disagreeing boolean, a `null` status, and `null` booleans.
9. THE tests SHALL cover the language validation for a valid certified entry, a certified entry missing `certificate`, a valid self-assessed entry, a self-assessed entry with an invalid level, a self-assessed entry carrying a certificate, and an unknown `type`.
10. THE tests SHALL confirm that `applicants/_template/profile.js` loads and produces no validation problem from the Skills_Block, work-authorization and language checks.
11. WHEN `npm test` runs, THE existing tests in `test/` SHALL continue to pass.
