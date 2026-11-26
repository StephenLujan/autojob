# Implementation Plan: skills-split-setup

## Overview

The implementation language is JavaScript (Node, CommonJS, `node:test`), matching the existing repo. Work is ordered so that `scripts/lib/applicant.js` gets `gaps()` and the three validators first (one task per addition, because they share one file), then `scripts/applicant.js` `show()` wires them in. The template and each steering edit are separate tasks. Where several tasks edit one file (`scripts/lib/applicant.js`, `applicant-setup.md`, `job-application.md`), they run in consecutive waves so no two tasks write the same file in one wave. Tests are optional and each lives in its own file.

No task edits an `applicants/<id>/` file other than `applicants/_template/`. No task adds a converter for the legacy shape or any job scoring logic (Requirements 2.3-2.5, 8.9). `README.md` is left unchanged (Requirement 8.10; it does not mention `experienceYears` or a flat `skills` array).

## Tasks

- [ ] 1. Add `gaps()` and the validators to `scripts/lib/applicant.js`
  - [ ] 1.1 Move `gaps()` into `scripts/lib/applicant.js` with scoped array walking and optional-key exemptions
    - Copy `gaps()` from `scripts/applicant.js` into `scripts/lib/applicant.js` and add the design's `SKILLS_LANGUAGES_ARRAY_PATHS` (`skills.paid`, `skills.other`, `languages`, matched on the full dotted path) and `OPTIONAL_LEAF_PATHS` (`skills.other[i].note`, `languages[i].certificate`)
    - Descend into an array only when its path is one of the three named paths, and only into entries that are objects, using the path `key[i].field`. Leave every other array (`workHistory`, `education`, `search.employers`, any later array) unwalked, so a `null` or `TODO` inside it makes no gap
    - A `null` at `skills`, `skills.paid`, `skills.other` or `languages` is added to `unknown` once at that path and not descended into. A `null` at an optional-leaf path adds nothing. Empty arrays add nothing
    - Add `gaps` to `module.exports` by appending to the existing list. Do not remove or rename any existing export
    - Leave `scripts/applicant.js` alone here; task 2.1 switches it over
    - _Requirements: 1.11, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.10, 5.7, 5.8_

  - [ ] 1.2 Add `validateSkills(profile)` to `scripts/lib/applicant.js`
    - Add `LAST_USED_RE = /^\d{4}(-\d{2})?$/` and `validateSkills`: return a list of problem strings, never throw, only read `profile`
    - Legacy branch first: `skills` is an array and/or `experienceYears` is present (any value, including `{}`). Return one combined problem naming each legacy key, whose text mentions re-deriving from `resume.md` and `workHistory`, the skills step of `applicant-setup.md`, deleting `experienceYears`, and asking when the split is unclear. Return early, so a `skills` array never also gets the non-object problem
    - `skills` of `null` or absent returns no problem (left to `gaps()`). Any other non-object `skills` (number, string) returns one problem naming `skills` and saying an object `{ paid, other }` is expected
    - New-shape checks: `skills.paid` and `skills.other` must be arrays when present and non-null (a `null` or absent key gives no problem); `name` is a non-empty string; `years` is a non-negative number (fractions such as `0.25` allowed) or `null`; `lastUsed` is `null`, `'present'`, `YYYY` or `YYYY-MM`; an Other_Skill `note` is absent, `null` or at most 120 characters. Problems name `skills.paid[i]` or `skills.other[i]`
    - Add `validateSkills` to `module.exports`
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.10, 1.11, 2.1, 2.2, 2.3, 2.4_

  - [ ] 1.3 Add `validateWorkAuth(profile)` to `scripts/lib/applicant.js`
    - Add `WORK_AUTH_STATUSES` and `WORK_AUTH_EXPECTED` with the approved pairs: `authorized` (true, false), `needs-sponsorship` (true, true), `eligible-not-authorized` (false, true). Add the pure `validateWorkAuth`: no `fs`, no network
    - A `null` or absent status returns no problems. A status outside the three strings returns one "must be one of" problem listing the allowed values. Otherwise compare each non-null boolean to the expected value and name the status, the key, the current value and the expected value. A `null` boolean is skipped
    - Add `validateWorkAuth` to `module.exports`
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.11_

  - [ ] 1.4 Add `validateLanguages(profile)` to `scripts/lib/applicant.js`
    - Add `LANGUAGE_LEVELS` and `validateLanguages`: a `null` or absent `languages` returns no problem (left to `gaps()`); a non-array value gives one problem; each entry needs a non-empty `language`; `type: null` returns no further problem; `certified` needs non-empty `certificate` and `level`; `self-assessed` needs `level` in `basic|conversational|fluent` and must not carry a `certificate` key; any other `type` is a problem naming the index
    - Add `validateLanguages` to `module.exports`
    - _Requirements: 1.11, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.8_

- [ ] 2. Wire the validators into `scripts/applicant.js`
  - [ ] 2.1 Update `show()` in `scripts/applicant.js`
    - Delete the local `gaps()` definition and change `const g = gaps(profile)` to `const g = A.gaps(profile)`
    - Insert `problems.push(...A.validateSkills(profile))`, `problems.push(...A.validateWorkAuth(profile))` and `problems.push(...A.validateLanguages(profile))` immediately after `problems.push(...Resume.resumeProblems(P));` and before the `cdpPort` clash check
    - Keep the existing `Fill in:` entry (from `g.todo`) and `unknownAskWhenNeeded: g.unknown` behavior
    - Edit only those lines. The `gig-and-spam-filter` and `employer-ats-feeds` specs also edit `show()`; see the cross-spec notes below
    - Do not read, write or convert any `applicants/<id>/profile.js`
    - _Requirements: 1.9, 2.1, 2.3, 2.7, 3.8, 4.7, 4.10, 5.9_

- [ ] 3. Update the applicant template
  - [ ] 3.1 Edit `applicants/_template/profile.js`
    - Replace `skills: []` and `experienceYears: {}` with `skills: { paid: [], other: [] }`, plus one commented Paid_Skill example `{ name, years, lastUsed }` and one commented Other_Skill example `{ name, note }`
    - Add `answers.workAuthStatus: null` beside `workAuthorized` and `requiresSponsorship`, with a comment listing `authorized` (true, false), `needs-sponsorship` (true, true), `eligible-not-authorized` (false, true) and `null` (ask)
    - Add `languages: []` with a commented `certified` example and a commented `self-assessed` example (no `certificate` key on the self-assessed one)
    - Edit only the regions for these keys; the other two specs also edit this file in other regions
    - The edited template must still load and pass the three validators with no problems
    - _Requirements: 8.1, 8.2, 8.3_

  - [ ] 3.2 Edit `applicants/_template/notes.md`
    - In the "Experience ground truth" section, add a sentence distinguishing paid from other experience, and state that `notes.md` holds wording decisions while the `skills` block holds the numbers
    - _Requirements: 8.4_

- [ ] 4. Update steering docs (one task per file section)
  - [ ] 4.1 `.kiro/steering/applicant-setup.md`, step A.4 (fill identity / skills / experience years)
    - Remove the instruction to fill `skills` as a flat list and to compute `experienceYears`
    - Direct the Agent to classify each skill from `resume.md` as paid (appears in a work-history job's bullets or title) or other (only outside work history: projects, hobbies, education, a skills list), compute `years` from `workHistory` dates (overlaps counted once per skill, rounded down, arithmetic shown to the applicant), set `lastUsed` from the end date of the most recent job using the skill, ask in the grouped interview message when classification is unclear and leave the uncertain field `null`, and ask for hobby, self-taught and personal-project skills recorded as Other_Skills with an optional note
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.8_

  - [ ] 4.2 `.kiro/steering/applicant-setup.md`, step A.5 ("Eligibility" bullet, new languages bullet, "Gaps" bullet)
    - Rewrite the Eligibility bullet to ask which of `authorized`, `needs-sponsorship`, `eligible-not-authorized` applies, set `answers.workAuthStatus`, and set both booleans to the matching pair
    - Add a bullet asking which languages the applicant uses, and whether each is certified (record certificate name and level) or self-assessed (`basic`, `conversational` or `fluent`)
    - Update the "Gaps" bullet wording that treats `skills` as a flat list of listed skills
    - _Requirements: 6.6, 6.7, 6.8_

  - [ ] 4.3 `.kiro/steering/applicant-setup.md`, section C (update from a new resume)
    - Add a line applying the same paid/other derivation as 4.1, and a line explaining the legacy-shape problem that `applicant.js show` reports: re-derive `skills: { paid, other }` from `resume.md` and `workHistory`, delete `experienceYears`, and ask when the split is unclear. State that an existing `profile.js` is edited only when the user explicitly asks
    - _Requirements: 2.2, 2.5, 2.6, 6.9_

  - [ ] 4.4 `.kiro/steering/job-application.md`, F3 (common fields, work authorization and sponsorship)
    - Rewrite the work-authorization and sponsorship bullet around `answers.workAuthStatus`, with the status definitions from the requirements (`authorized`: authorized now, no sponsorship now or later; `needs-sponsorship`: authorized now, sponsorship needed in the future; `eligible-not-authorized`: not authorized now, an employer must sponsor or petition)
    - A form that splits "now" and "in the future" gets: `authorized` No and No, `needs-sponsorship` No and Yes, `eligible-not-authorized` Yes and Yes. A single "now or in the future" question is answered from `requiresSponsorship`. A "legally authorized to work" question is answered from `workAuthorized`
    - When `workAuthStatus` and the booleans disagree, stop and ask the applicant instead of answering. When `workAuthStatus` is `null`, ask, save the status and both booleans, and continue. When no option fits the three statuses exactly (for example "authorized, but will need sponsorship"), pick the option whose meaning matches the recorded status, and ask the applicant if none does
    - _Requirements: 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 7.18_

  - [ ] 4.5 `.kiro/steering/job-application.md`, F6 (years of experience and Other_Skill answers)
    - Rewrite the "How many years of X" bullet around Skill_Match: compare the asked skill to `skills.paid` names case-insensitively, ignoring punctuation and a trailing version or edition word, accept clear synonyms and abbreviations, and use the largest `years` when several entries match. Answer with that `years` rounded down to a whole number, counting no `skills.other` entry and no certification
    - Fallback: when no Paid_Skill matches, read `workHistory` titles, employers and bullets and `resume.md`, and sum the paid years of roles that clearly involve the skill; ask the applicant when unsure whether a role involves the skill; answer `0` when the skill does not appear in paid work. When the matching entry has `years: null`, ask and save the answer into the skills block
    - Add a bullet for questions about a skill, hobby or familiarity matching a `skills.other` entry: answer truthfully from it and describe it as non-paid experience wherever the form allows free text
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.18_

  - [ ] 4.6 `.kiro/steering/job-application.md`, F6 (language proficiency bullet)
    - Add a bullet: choose an option no higher than the recorded level for that language; answer No or leave blank when asked about a certificate or test result no `certified` entry records; ask and save into `languages` when the entry's `type` is `null` or no entry exists; pick the lower candidate when the form's scale maps ambiguously to the recorded level
    - _Requirements: 7.14, 7.15, 7.16, 7.17, 7.18_

  - [ ] 4.7 `.kiro/steering/job-search.md`, the `--fit "<one line>"` annotate step (around lines 82-87)
    - Tell the Agent to cite only `skills.paid` entries as experience in the one-line fit note, and to label a `skills.other` entry as non-paid when mentioned
    - Make the years-required comparison in that step (around line 83) compare against `skills.paid` years as well
    - Leave the "fit the applicant" keep-criterion bullet near line 98 unchanged. Add no scoring or grading
    - _Requirements: 8.5, 8.9_

  - [ ] 4.8 `.kiro/steering/job-hunting.md`, the "Source every answer" non-negotiable
    - Add the `skills` block, `answers.workAuthStatus` and `languages` to the listed sources of answers, and state that a `null` in them means ask and save
    - Edit only that bullet; the other two specs edit other regions of this file
    - _Requirements: 8.6_

  - [ ] 4.9 `.kiro/steering/ats-playbooks.md`, sponsorship pointer (near line 69)
    - Next to the line that answers sponsorship from `profile.answers`, add a one-line pointer stating that F3 in `job-application.md` governs sponsorship and work-authorization answers
    - _Requirements: 8.7, 8.8_

- [ ] 5. Unit, property and wording tests (each in its own file under `test/`, `node:test` plus `assert/strict`, in-memory profiles, no network, no Chrome, no read or write of any real applicant)
  - [ ]* 5.1 Write property test for paid-skill validation in `test/applicant-skills-paid.test.js`
    - **Property 1: Paid-skill field validation names exactly the invalid entries**
    - Hand-rolled randomized loop of at least 100 iterations, tagged `// Feature: skills-split-setup, Property 1`
    - Examples: a valid block, an empty `paid` array, `years: 0.25`, `lastUsed` of `'2021'`, `'2021-06'`, `'present'` and `null` (valid), and `'21'`, `'2021-6'`, `'2021-06-01'`, `'Present'` (invalid)
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.8, 9.5**

  - [ ]* 5.2 Write property test for other-skill validation in `test/applicant-skills-other.test.js`
    - **Property 2: Other-skill field validation names exactly the invalid entries**
    - Cover `note` absent, `null`, 120 characters and 121 characters, and an empty `other` array
    - **Validates: Requirements 1.6, 1.8, 9.5**

  - [ ]* 5.3 Write property test for non-array `paid`/`other` in `test/applicant-skills-shape.test.js`
    - **Property 3: Non-array `skills.paid`/`skills.other` is always flagged by key, and `null`/absent is never flagged**
    - Examples: `paid` as an object, string and number is flagged; `paid: null`, `other: null` and absent keys give no problem
    - **Validates: Requirements 1.7, 1.11, 9.5**

  - [ ]* 5.4 Write property test and example tests for the legacy and non-object shapes in `test/applicant-skills-legacy.test.js`
    - **Property 4: Legacy shape, non-object shape, and null `skills` are three disjoint, non-overlapping outcomes**
    - Examples: a flat `skills` array gives exactly one problem (the legacy one) and no non-object problem; `skills` as a number and as a string each give exactly one non-object problem naming `skills` and no legacy problem; `skills: null` gives no problem; `experienceYears` alone (including `{}`) gives the legacy problem; the new shape gives neither; the legacy message mentions `experienceYears` and `resume.md`
    - Include a deep-clone before/after check that `validateSkills` does not mutate the profile
    - **Validates: Requirements 1.10, 1.11, 2.1, 2.2, 2.3, 2.4, 9.6**

  - [ ]* 5.5 Write property test and examples for `gaps()` in `test/applicant-gaps.test.js`
    - **Property 5: Gaps_Function finds every null and TODO inside skills and languages, indexed by position, and nowhere else**
    - Examples: `A.gaps` is exported as a function; `null` `years`; `null` `lastUsed`; `null` `skills` reported once; `null` `skills.paid`, `skills.other` and `languages` each reported once; absent `note`; `note: null`; a `null` `certificate` on a self-assessed entry (no gap); empty arrays (no gap); a `TODO` string in an entry (in `todo`); a `null` language `type`; `null` `answers.workAuthStatus`; a `null` or `TODO` inside `workHistory`, `education` and `search.employers` entries creating no gap
    - **Validates: Requirements 1.11, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.10, 5.7, 5.8, 9.7**

  - [ ]* 5.6 Write property test for work-authorization checks in `test/applicant-workauth.test.js`
    - **Property 6: Work-authorization disagreement is reported exactly when a non-null boolean mismatches the status's expectation**
    - Examples: each status with matching booleans; each status with one disagreeing boolean; `null` status; `null` booleans; an invalid status string. If a pure helper for the now and future sponsorship answers is added to `scripts/lib/applicant.js`, also test `authorized` giving No/No, `needs-sponsorship` giving No/Yes and `eligible-not-authorized` giving Yes/Yes; the design defines no such helper, so otherwise task 5.10 covers those rules as steering wording
    - **Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 7.11, 9.8**

  - [ ]* 5.7 Write property test for language validation in `test/applicant-languages.test.js`
    - **Property 7: Language-entry validation names exactly the invalid entries**
    - Examples: valid certified; certified missing `certificate`; valid self-assessed; self-assessed with an invalid level; self-assessed carrying a certificate; unknown `type`; `type: null`; empty array; `languages: null` giving no problem
    - **Validates: Requirements 1.11, 5.2, 5.3, 5.4, 5.5, 5.6, 5.8, 9.9**

  - [ ]* 5.8 Write the template test in `test/applicant-template.test.js`
    - **Property 8: The template profile validates clean**
    - `require('../applicants/_template/profile.js')`, then assert `validateSkills`, `validateWorkAuth` and `validateLanguages` each return `[]`
    - **Validates: Requirements 8.1, 8.2, 8.3, 9.10**

  - [ ]* 5.9 Write the `show` wiring test in `test/applicant-show.test.js`
    - Create the temporary applicant folder `applicants/zz-skills-split-test/` with a hand-built minimal `profile.js` containing one bad paid skill, one bad language, a status/boolean disagreement and a `null` `years`. Run `node scripts/applicant.js show --applicant zz-skills-split-test` with `child_process.spawnSync`, and remove the folder in a `finally` block. If the shared helpers make this heavy, call the validators and `A.gaps` directly instead
    - Check that `problems` has all three messages and that `unknownAskWhenNeeded` contains `skills.paid[<i>].years`. Repeat with a legacy flat-array profile: one legacy problem, and the `profile.js` bytes are unchanged afterwards
    - Never read, run `show` against, or modify `other-applicant`, `stephen-lujan` or any other real applicant folder
    - **Validates: Requirements 1.9, 2.1, 2.3, 3.8, 4.7, 4.10, 5.9, 9.2, 9.3, 9.4**

  - [ ]* 5.10 Write the steering wording test in `test/steering-skills-split.test.js`
    - Read only repo steering files (not applicant files) and assert key phrases: `applicant-setup.md` mentions rounding down, `workAuthStatus` and `languages` and no longer mentions computing `experienceYears` as an instruction; `job-application.md` F3 contains the now/future mappings and the stop-and-ask on disagreement, and F6 contains rounding down and the answer `0`; `job-search.md` fit step mentions `skills.paid`; `ats-playbooks.md` contains the F3 pointer
    - **Validates: Requirements 6.2, 6.8, 7.1, 7.5, 7.8, 7.11, 8.5, 8.7**

  - [ ]* 5.11 Confirm existing tests still pass
    - Run `npm test` with a single run and no watch mode; `test/applicant.test.js` and the other existing tests must pass unchanged
    - _Requirements: 9.1, 9.11_

- [ ] 6. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests validate universal correctness properties (design Properties 1-8); unit and example tests cover specific cases
- The design lists one test file, `test/applicant-skills.test.js`. This plan splits it into one file per concern so test tasks never write the same file in one wave
- Years rounding and the now/future sponsorship answers are steering rules, not functions in the design, so they are checked by the wording test in 5.10 unless a pure helper is added
- **Cross-spec ordering:** the `gig-and-spam-filter` and `employer-ats-feeds` specs edit different regions of the same files as this one: `scripts/applicant.js` `show()`, `.kiro/steering/job-hunting.md`, `.kiro/steering/job-search.md` and `applicants/_template/profile.js`. In `show()`, task 2.1 here edits the `gaps` call near the top and three `problems.push` lines right after `Resume.resumeProblems(P)`. `gig-and-spam-filter` adds `validateFilterOptions` after the unknown-boards check. `employer-ats-feeds` edits the unknown-boards check and adds `validateEmployers`/`validateCommute`. The three specs can land in any order. Whichever lands later must re-read the file first and edit only its own region
- **`scripts/lib/applicant.js` exports:** all three specs append names to `module.exports`. Append to the existing list and do not rewrite it, so a later merge keeps the earlier additions
- Task 5.9 does not depend on the other two specs. If one of them has landed and adds a problem for the temporary profile, give the temporary profile whatever fields that spec requires
- No existing `applicants/<id>/` file is modified by any task. Re-deriving an existing applicant's skills is a separate step done through the Setup_Interview, only when the user asks. Until then `show` reports the legacy problem for `other-applicant` and `stephen-lujan`

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "3.2", "4.1", "4.4", "4.7", "4.8", "4.9"] },
    { "id": 1, "tasks": ["1.2", "4.2", "4.5"] },
    { "id": 2, "tasks": ["1.3", "4.3", "4.6"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["2.1"] },
    { "id": 5, "tasks": ["5.1", "5.2", "5.3", "5.4", "5.5", "5.6", "5.7", "5.8", "5.9", "5.10"] },
    { "id": 6, "tasks": ["5.11"] },
    { "id": 7, "tasks": ["6"] }
  ]
}
```
