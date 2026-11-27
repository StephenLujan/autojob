# Design Document

## Overview

This feature replaces the flat `skills` array and `experienceYears` map with a `skills: { paid, other }` block, adds a precise `answers.workAuthStatus` next to the two existing booleans, and adds a `languages` list. All new validation lives in `scripts/lib/applicant.js`, alongside the `gaps()` function moved there from `scripts/applicant.js`. `scripts/applicant.js`'s `show()` calls the new validators and appends their problem strings to `problems`, the same pattern the `gig-and-spam-filter` and `employer-ats-feeds` specs use for `validateFilterOptions`/`validateEmployers`/`validateCommute`.

No existing `applicants/<id>/profile.js` is edited by this implementation. A profile still holding the old shape is flagged by `show()` as a Legacy_Skills_Shape problem; a human (or Kiro, asked explicitly) re-derives the new fields through the Setup_Interview.

## Architecture

```
applicants/<id>/profile.js
   skills: { paid: [{name, years, lastUsed}], other: [{name, note?}] }
   answers: { workAuthStatus, workAuthorized, requiresSponsorship, ... }
   languages: [{ language, type, certificate?, level }]
        │
        ▼
scripts/lib/applicant.js
   gaps(obj)                         moved here from scripts/applicant.js, exported
   validateSkills(profile)           Requirement 1, 2 (legacy shape)
   validateWorkAuth(profile)         Requirement 4
   validateLanguages(profile)        Requirement 5
        │
        ▼
scripts/applicant.js  show()
   problems.push(...A.validateSkills(profile));       // includes Legacy_Skills_Shape
   problems.push(...A.validateWorkAuth(profile));
   problems.push(...A.validateLanguages(profile));
   unknownAskWhenNeeded = gaps(profile).unknown;       // via A.gaps, already walks skills/languages generically
```

`gaps()` itself needs little feature-specific code for `skills`/`languages`: it already recurses into plain objects and treats `null` as unknown and strings containing `TODO` as todo. The one thing it needs is a way to walk **arrays** of objects, which the current `gaps()` does not descend into at all (it only recurses into non-array objects). This design extends `gaps()` to recurse into array entries that are plain objects, indexing the path as `key[i].field`, but — per Requirement 3.7 — only for the three paths `skills.paid`, `skills.other` and `languages`. Every other array (`workHistory`, `education`, `search.employers`, and any array added later) is left exactly as unwalked as it is today, so this is a narrowly-scoped addition, not a general array-recursion feature.

## Components and Interfaces

### `scripts/lib/applicant.js` — `gaps()` (moved and extended)

```js
/** Walk the profile and collect 'TODO' strings and null values by dotted/indexed path. */
function gaps(obj, prefix = '', acc = { todo: [], unknown: [] }) {
  for (const [k, v] of Object.entries(obj || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v === null) acc.unknown.push(p);
    else if (typeof v === 'string' && /\bTODO\b/.test(v)) acc.todo.push(p);
    else if (Array.isArray(v)) {
      v.forEach((entry, i) => {
        if (entry && typeof entry === 'object') gaps(entry, `${p}[${i}]`, acc);
      });
    } else if (v && typeof v === 'object') gaps(v, p, acc);
  }
  return acc;
}
```

This is the existing function (currently local to `scripts/applicant.js`) with one added branch (`Array.isArray(v)`), restricted to the three keys Requirement 3.7 names.

**Scoping the array walk (Requirement 3.7).** `gaps()` only descends into an array when its key is exactly `skills.paid`, `skills.other`, or `languages` (matched by the current dotted path `p`, not just the last segment, so a coincidental `other.paid` elsewhere would not match). Every other array — `workHistory`, `education`, `search.employers`, and any array added later — is left exactly as the old code left it: untouched, so a `null` or `'TODO'` buried inside one of those arrays creates no gap, matching current behavior and Requirement 3.7 explicitly rather than by accident of "entry is an object."

```js
const SKILLS_LANGUAGES_ARRAY_PATHS = new Set(['skills.paid', 'skills.other', 'languages']);
const OPTIONAL_LEAF_PATHS = /^skills\.other\[\d+\]\.note$|^languages\[\d+\]\.certificate$/;

/** Walk the profile and collect 'TODO' strings and null values by dotted/indexed path. */
function gaps(obj, prefix = '', acc = { todo: [], unknown: [] }) {
  for (const [k, v] of Object.entries(obj || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v === null) {
      if (!OPTIONAL_LEAF_PATHS.test(p)) acc.unknown.push(p);
    } else if (typeof v === 'string' && /\bTODO\b/.test(v)) {
      acc.todo.push(p);
    } else if (Array.isArray(v)) {
      if (SKILLS_LANGUAGES_ARRAY_PATHS.has(p)) {
        v.forEach((entry, i) => {
          if (entry && typeof entry === 'object') gaps(entry, `${p}[${i}]`, acc);
        });
      }
      // any other array (workHistory, education, search.employers, ...) is left unwalked, unchanged from before
    } else if (v && typeof v === 'object') {
      gaps(v, p, acc);
    }
  }
  return acc;
}
```

- `skills.paid[2].years: null` produces `skills.paid[2].years` in `unknown` (Requirement 3.2).
- `languages[0].type: null` produces `languages[0].type` (Requirement 5.7).
- `skills: null`, `skills.paid: null`, `skills.other: null`, and `languages: null` are each caught once by the plain `v === null` branch at the parent level, before the array branch is ever reached for that key — satisfying Requirement 3.3's "report that key once" for every one of the four keys named there, and Requirement 1.11's matching rule that these four keys never produce a validation problem, only a gap (see `validateSkills`/`validateLanguages` below).
- `skills.other[<i>].note: null` and a `self-assessed` `languages[<i>].certificate: null` are optional leaves: `OPTIONAL_LEAF_PATHS` exempts them from `unknown` even though they are `null`, satisfying Requirement 3.5. No other `null` field is exempted — in particular `skills.paid[<i>].years`/`lastUsed` and `languages[<i>].type` are not optional leaves and are still reported.
- Empty arrays (Requirement 3.6, 5.8) produce no entries because `v.forEach` does nothing.
- `workHistory[<i>].something: null` or a `TODO` string inside `education` is never visited, because `workHistory` and `education` are not in `SKILLS_LANGUAGES_ARRAY_PATHS` — satisfying Requirement 3.7's "no other array" clause precisely, not as an accidental side effect of entries happening to be objects.

### `scripts/lib/applicant.js` — `validateSkills(profile)`

```js
const LAST_USED_RE = /^\d{4}(-\d{2})?$/; // YYYY or YYYY-MM

/** Returns an array of problem strings (same shape as envProblems/Resume.resumeProblems). */
function validateSkills(profile) {
  const problems = [];
  const skills = profile && profile.skills;

  // Legacy_Skills_Shape (Requirement 2): a `skills` ARRAY is the legacy shape.
  // Requirement 1.11: skills === null produces no problem at all (gaps() flags it as unknown instead).
  const legacyKeys = [];
  if (Array.isArray(skills)) legacyKeys.push('skills (array)');
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'experienceYears')) legacyKeys.push('experienceYears');
  if (legacyKeys.length) {
    problems.push(
      `Legacy skills shape found: ${legacyKeys.join(', ')}. Re-derive skills: { paid, other } from ` +
      `resume.md and workHistory (see the skills step of applicant-setup.md), then delete experienceYears. ` +
      `Ask the applicant when the paid/other split is unclear. This is not done automatically.`
    );
    return problems; // skills is not in the new shape; nothing further to validate, and no non-object problem either
  }

  if (skills === null || skills === undefined) return problems; // Requirement 1.11: null/absent skills is a gap, not a problem

  // Requirement 1.10: any OTHER non-object skills value (number, string) is a distinct problem from legacy.
  // The array case is excluded here because it was already reported above, as legacy, and must not double-report.
  if (typeof skills !== 'object') {
    problems.push(`skills must be an object { paid, other }, got ${typeof skills}: ${JSON.stringify(skills)}`);
    return problems;
  }

  for (const key of ['paid', 'other']) {
    const list = skills[key];
    if (list === undefined || list === null) continue; // Requirement 1.11: null/absent key is a gap, not a problem
    if (!Array.isArray(list)) { problems.push(`skills.${key} must be an array`); continue; }
    list.forEach((entry, i) => {
      if (!entry || typeof entry !== 'object') { problems.push(`skills.${key}[${i}] must be an object`); return; }
      if (typeof entry.name !== 'string' || !entry.name.trim()) problems.push(`skills.${key}[${i}].name must be a non-empty string`);
      if (key === 'paid') {
        if (entry.years !== null && !(typeof entry.years === 'number' && entry.years >= 0)) {
          problems.push(`skills.paid[${i}].years must be a non-negative number or null`);
        }
        if (entry.lastUsed !== null && entry.lastUsed !== 'present' && !(typeof entry.lastUsed === 'string' && LAST_USED_RE.test(entry.lastUsed))) {
          problems.push(`skills.paid[${i}].lastUsed must be null, 'present', 'YYYY', or 'YYYY-MM'`);
        }
      } else if (key === 'other') {
        if (entry.note != null && !(typeof entry.note === 'string' && entry.note.length <= 120)) {
          problems.push(`skills.other[${i}].note must be absent, null, or a string of at most 120 characters`);
        }
      }
    });
  }
  return problems;
}
```

- Requirement 1.3–1.8 are covered directly. Requirement 1.8 (empty arrays) falls out of `list.forEach` doing nothing. Requirement 1.5's `lastUsed` format is `YYYY` or `YYYY-MM`, matched by `LAST_USED_RE = /^\d{4}(-\d{2})?$/`.
- **Legacy vs. non-object, the exact rule (Requirement 1.10, 1.11, and resolving the double-problem case):** the legacy check runs first and only matches `Array.isArray(skills)` or an `experienceYears` key. If `skills` is an array, the function returns immediately after pushing the one legacy problem — it never reaches the non-object check, so an array is reported exactly once, as legacy, never as a second "must be an object" problem. The non-object check that follows only runs once `skills` is known not to be an array (and not `null`/`undefined`, handled by Requirement 1.11 just above it), so it only fires for a `number` or a `string` — values that are not the legacy shape and not the new shape. The rule in one sentence: **a `skills` array is reported once, as legacy; any other non-object `skills` value (number, string) is reported once, as a non-object problem; `null`/absent `skills` is reported as a gap, never as a problem.**
- Requirement 1.11: `skills === null`, and `skills.paid`/`skills.other` each `null` or absent, produce no problem anywhere in this function — each is left entirely to `gaps()`, which reports it once in `unknown` (see the `gaps()` section above).
- Requirement 2.1–2.2: the legacy branch returns early with one combined problem string naming every legacy key found, in the wording Requirement 2.2 specifies. Requirement 2.3/2.4/2.5: `validateSkills` only reads `profile`; it never writes to disk, so `show()` calling it cannot modify `Existing_Profile`, and no converter is provided anywhere in this design.
- Requirement 2.3's "leave Existing_Profile unmodified" is additionally covered by a unit test that snapshots a legacy profile object (deep-cloned) before calling `show()`'s underlying functions and asserts no mutation.
- Requirement 2.7: `other-applicant` and `stephen-lujan` both currently have a flat `skills` array (confirmed by inspection), so `show --applicant other-applicant` and `show --applicant stephen-lujan` each report the legacy problem today; this design makes no edit to either profile, so the problem persists until a future, separate Setup_Interview session re-derives each applicant's `Skills_Block` by hand.

### `scripts/lib/applicant.js` — `validateWorkAuth(profile)`

```js
const WORK_AUTH_STATUSES = ['authorized', 'needs-sponsorship', 'eligible-not-authorized'];
const WORK_AUTH_EXPECTED = {
  'authorized': { workAuthorized: true, requiresSponsorship: false },
  'needs-sponsorship': { workAuthorized: true, requiresSponsorship: true },
  'eligible-not-authorized': { workAuthorized: false, requiresSponsorship: true },
};

/** Pure: no filesystem or network access (Requirement 4.11). */
function validateWorkAuth(profile) {
  const problems = [];
  const answers = (profile && profile.answers) || {};
  const status = answers.workAuthStatus;
  if (status === null || status === undefined) return problems; // Requirement 4.9 / 3-handled via gaps()
  if (!WORK_AUTH_STATUSES.includes(status)) {
    problems.push(`answers.workAuthStatus must be one of: ${WORK_AUTH_STATUSES.join(', ')} (or null)`);
    return problems;
  }
  const expected = WORK_AUTH_EXPECTED[status];
  for (const key of ['workAuthorized', 'requiresSponsorship']) {
    const actual = answers[key];
    if (actual === null || actual === undefined) continue; // Requirement 4.8
    if (actual !== expected[key]) {
      problems.push(
        `answers.workAuthStatus is "${status}", which expects ${key}: ${expected[key]}, but answers.${key} is ${actual}`
      );
    }
  }
  return problems;
}
```

- Requirement 4.3: unknown non-null status → one problem listing the allowed values (Requirement 4.2's four values; `null` is handled by the early return, so the listed values in the message are the three strings — "or null" is stated in the message, satisfying "listing the allowed values" without re-asserting null as an error case).
- Requirement 4.4–4.6: encoded in `WORK_AUTH_EXPECTED`.
- Requirement 4.7: problem names the status, the disagreeing boolean's key, its current value, and its expected value.
- Requirement 4.8: a `null`/`undefined` boolean is skipped (`continue`), never compared, so it never disagrees.
- Requirement 4.9: `status == null` returns immediately with no problems.
- Requirement 4.10 (gaps/show wiring): handled by `gaps()` (status `null` → `answers.workAuthStatus` in `unknown`) and by `show()` listing `unknownAskWhenNeeded` as it already does; `validateWorkAuth` itself does not need to know about `unknownAskWhenNeeded`.
- Requirement 4.11: the function takes a plain object and returns a plain array; it has no `fs`/`fetch`/`require` of IO modules, so it is trivially pure and side-effect-free, and the unit tests call it directly with in-memory objects (Requirement 9.2, 9.3).

### `scripts/lib/applicant.js` — `validateLanguages(profile)`

```js
const LANGUAGE_LEVELS = ['basic', 'conversational', 'fluent'];

function validateLanguages(profile) {
  const problems = [];
  const languages = profile && profile.languages;
  if (languages === undefined || languages === null) return problems; // absent/null: gaps() already covers null `languages` the same way other null fields are covered
  if (!Array.isArray(languages)) { problems.push('languages must be an array'); return problems; }

  languages.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') { problems.push(`languages[${i}] must be an object`); return; }
    if (typeof entry.language !== 'string' || !entry.language.trim()) {
      problems.push(`languages[${i}].language must be a non-empty string`);
    }
    const type = entry.type;
    if (type === null || type === undefined) return; // Requirement 5.7 handled by gaps(); nothing else to check yet
    if (type === 'certified') {
      if (typeof entry.certificate !== 'string' || !entry.certificate.trim()) problems.push(`languages[${i}].certificate must be a non-empty string`);
      if (typeof entry.level !== 'string' || !entry.level.trim()) problems.push(`languages[${i}].level must be a non-empty string`);
    } else if (type === 'self-assessed') {
      if (!LANGUAGE_LEVELS.includes(entry.level)) problems.push(`languages[${i}].level must be one of: ${LANGUAGE_LEVELS.join(', ')}`);
      if (entry.certificate !== undefined) problems.push(`languages[${i}].certificate must be absent for a self-assessed entry`);
    } else {
      problems.push(`languages[${i}].type must be 'certified', 'self-assessed', or null`);
    }
  });
  return problems;
}
```

- Requirement 5.2, 5.3, 5.4, 5.6 covered directly per-entry.
- Requirement 5.5: a self-assessed entry is only flagged for `certificate !== undefined`, so a `certificate: null` would also be flagged — this is intentional and stricter than the letter of 5.5 ("carries a `certificate` value"); `null` is a value carried in the object literal, and the Setup_Interview never writes `certificate: null` for self-assessed entries (it omits the key), so this does not create false positives for correctly-authored profiles. The template (Requirement 8.3) omits `certificate` entirely on self-assessed examples.
- Requirement 5.8: empty array → `forEach` does nothing → no problems, and `gaps()` finds no array entries to walk.
- Requirement 5.9: wired into `show()` alongside the other two validators.

### `scripts/applicant.js` — `show()` changes

```js
const A = require('./lib/applicant');
// gaps() is removed from this file; callers use A.gaps
...
function show(id) {
  const profile = A.loadProfile(id);
  const P = A.applicantPaths(id);
  A.loadEnv(id);
  const resume = A.resumePath(id, profile);
  const g = A.gaps(profile);
  if ((profile.policies || {}).eeo === 'decline') g.unknown = g.unknown.filter(k => !k.startsWith('policies.eeoAnswers.'));
  const portMap = ports();
  const port = A.cdpPort(profile);
  const clash = Object.entries(portMap).filter(([other, p]) => other !== id && p === port).map(([o]) => o);
  const problems = [];
  if (g.todo.length) problems.push(`Fill in: ${g.todo.join(', ')}`);
  if (!resume || !fs.existsSync(resume)) problems.push(`Resume file missing: ${profile.resumeFile}`);
  problems.push(...Resume.resumeProblems(P));
  problems.push(...A.validateSkills(profile));
  problems.push(...A.validateWorkAuth(profile));
  problems.push(...A.validateLanguages(profile));
  if (clash.length) problems.push(`browser.cdpPort ${port} is also used by: ${clash.join(', ')}. Give each applicant its own port.`);
  if ((profile.commute || {}).mode !== 'OFF' && !process.env.GOOGLE_MAPS_API_KEY) problems.push('GOOGLE_MAPS_API_KEY not set (repo-root .env or applicant .env)');
  const enabled = Boards.enabledIds(profile);
  const unknownBoards = enabled.filter(b => !Boards.ids().includes(b));
  if (unknownBoards.length) problems.push(`search.boards has unknown board(s): ${unknownBoards.join(', ')}. Available: ${Boards.ids().join(', ')}`);
  problems.push(...envProblems(P.env), ...envProblems(A.ROOT_ENV_FILE));
  if (!fs.existsSync(P.chromeProfile)) problems.push('No Chrome profile yet (run: node scripts/launch_chrome.js, then sign in to each job board)');
  const jobsCount = fs.existsSync(P.jobs) ? JSON.parse(fs.readFileSync(P.jobs, 'utf8') || '[]').length : 0;
  out({
    ...
    problems,
    unknownAskWhenNeeded: g.unknown,
  });
}
```

Only two edits to the existing file: `gaps()`'s definition is deleted (moved to `scripts/lib/applicant.js`), and three `problems.push(...)` lines are inserted right after `problems.push(...Resume.resumeProblems(P));` and before the `cdpPort` clash check. `show()` already calls `A.gaps` is new (`const g = A.gaps(profile)` replaces `const g = gaps(profile)`); every other line of `show()` is untouched.

**Collision check with `gig-and-spam-filter` and `employer-ats-feeds`:** both of those specs also insert `problems.push(...)` lines into this same `show()` function.
- `gig-and-spam-filter`'s design places `validateFilterOptions` "next to the unknown-boards check" — i.e. *after* the `unknownBoards` block.
- `employer-ats-feeds`'s design places `validateEmployers`/`validateCommute`, plus its own `search.boards` feed-id check, also around the unknown-boards check, and additionally changes the unknown-boards check itself (from `Boards.enabledIds(profile)` to the raw `profile.search.boards` list, intersected with feed ids).
- This spec's three `push` calls are placed **immediately after `Resume.resumeProblems(P)` and before the `cdpPort` clash check** — earlier in the function than either other spec's insertion point, and on lines neither other spec edits or depends on. They also don't touch `g`/`gaps` consumers beyond the `A.gaps` rename (a one-line change the other two specs have no reason to touch). Whichever of the three specs lands first, the other two insert into blank lines around the (by-then-already-edited) unknown-boards block; this spec's hunk is far enough away (above the clash/`unknownBoards` region) that there is no line overlap in any merge order. The one shared line across all three specs is `A.gaps`/`gaps(profile)` → only this spec touches that line, so no conflict there either.
- `employer-ats-feeds`'s change to the unknown-boards check body does not interact with this spec's output fields (`unknownAskWhenNeeded`, `problems`'s skills/work-auth/language entries) since they are orthogonal keys appended to the same arrays from different call sites.

### `scripts/lib/applicant.js` — exports

```js
module.exports = {
  ROOT, APPLICANTS_DIR, TEMPLATE_DIR, ACTIVE_FILE, ROOT_ENV_FILE, ID_RE, DEFAULT_CDP_PORT,
  listApplicants, readActiveFile, takeApplicantFlag, resolveApplicantId,
  applicantPaths, loadProfile, loadEnv, cdpPort, cdpUrl, resumePath, localDate,
  gaps, validateSkills, validateWorkAuth, validateLanguages,
};
```

This is additive to the existing export list (no existing export is removed or renamed), so `test/applicant.test.js` and every script that does `require('./lib/applicant')` continues to work unchanged.

## Data Models

### `Skills_Block`

```js
skills: {
  paid: [
    // { name: 'Customer service', years: 6, lastUsed: 'present' },
  ],
  other: [
    // { name: 'Home networking', note: 'Built a home lab; no paid IT work.' },
  ],
}
```

- `name`: non-empty string.
- `years` (paid only): non-negative number, or `null` (ask).
- `lastUsed` (paid only): `'YYYY'`, `'YYYY-MM'`, `'present'`, or `null` (ask).
- `note` (other only, optional): string of at most 120 characters, or absent/`null`.

### `Work_Auth_Status`

```js
answers: {
  // one of: 'authorized' (workAuthorized true, requiresSponsorship false)
  //         'needs-sponsorship' (workAuthorized true, requiresSponsorship true)
  //         'eligible-not-authorized' (workAuthorized false, requiresSponsorship true)
  //         null (ask)
  workAuthStatus: null,
  workAuthorized: null,
  requiresSponsorship: null,
  ...
}
```

The two booleans remain the fields `profile.answers`-reading code already uses. Per Requirement 7.8–7.11 (F3), the Apply_Flow reads `workAuthStatus` first to decide "now" and "future" sponsorship answers and the split-question mapping (`authorized` → No/No, `needs-sponsorship` → No/Yes, `eligible-not-authorized` → Yes/Yes); a single combined sponsorship question reads `requiresSponsorship` directly, and a plain "authorized to work" question reads `workAuthorized` directly. Before answering from either source, the Agent checks `validateWorkAuth`'s disagreement result for the current status/booleans: if they disagree, F3 stops and asks the applicant instead of answering from either value (Requirement 7.11), since picking one of two conflicting sources could overstate or understate authorization.

### `Language_Entry`

```js
languages: [
  // { language: 'Spanish', type: 'certified', certificate: 'DELE', level: 'B2' },
  // { language: 'French', type: 'self-assessed', level: 'conversational' },
]
```

## Error Handling

- Every validator returns an array of human-readable strings; none throws for a malformed profile (matching the existing `envProblems`/`Resume.resumeProblems` convention), so one bad field never crashes `applicant.js show` for the rest of the output.
- `validateSkills` short-circuits on the Legacy_Skills_Shape (returns immediately after the one combined problem) because the old shape (`skills` as an array) would otherwise make every subsequent `skills.paid`/`skills.other` check meaningless (`skills.paid` is `undefined` on an array, which the per-key loop already tolerates via `if (list === undefined) continue`, but short-circuiting keeps the "do not guess at the old shape" intent explicit and avoids a confusing second message like "skills.paid must be an array" stacked on top of the legacy notice).
- `gaps()`'s new array branch only recurses into `skills.paid`, `skills.other`, and `languages`, and only into entries that are themselves objects. A `TODO` or `null` inside any other array (`workHistory`, `education`, `search.employers`, a bare array element) is still not reported — unchanged from current behavior.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Paid-skill field validation names exactly the invalid entries

For any array assigned to `skills.paid` where each entry independently is either well-formed (`name` a non-empty string, `years` a non-negative number or `null`, `lastUsed` `null`/`'present'`/`'YYYY'`/`'YYYY-MM'`) or malformed in one of those three fields, `validateSkills` returns a problem naming `skills.paid[<index>]` if and only if that index's entry is malformed in at least one field, and returns no problem for an entry that is well-formed or for an empty `paid` array.

**Validates: Requirements 1.3, 1.4, 1.5, 1.8**

### Property 2: Other-skill field validation names exactly the invalid entries

For any array assigned to `skills.other` where each entry independently is either well-formed (`name` a non-empty string, `note` absent/`null`/a string of at most 120 characters) or malformed, `validateSkills` returns a problem naming `skills.other[<index>]` if and only if that index's entry is malformed, and returns no problem for an entry that is well-formed or for an empty `other` array.

**Validates: Requirements 1.6, 1.8**

### Property 3: Non-array `skills.paid`/`skills.other` is always flagged by key, and `null`/absent is never flagged

For any value assigned to `skills.paid` or `skills.other` that is present and non-null, `validateSkills` returns a problem naming that key if and only if the value is not an array. A key left absent or set to `null` produces no validation problem (Requirement 1.11); that case is reported, if at all, only by `gaps()`.

**Validates: Requirements 1.7, 1.11**

### Property 4: Legacy shape, non-object shape, and null `skills` are three disjoint, non-overlapping outcomes

For any value assigned to `skills`:
- if it is an **array**, `validateSkills` returns exactly one problem, the legacy-shape problem, naming `skills (array)` (plus `experienceYears` if also present), and returns **no** non-object-shape problem for that same `skills` value;
- if it is `null` or absent, `validateSkills` returns no problem for `skills` itself (Requirement 1.11), independent of whether `experienceYears` is present (which still produces its own legacy problem);
- if it is present, non-null, and not an array and not a plain object (a `number` or a `string`), `validateSkills` returns exactly one problem, the non-object-shape problem naming `skills`, and **not** the legacy-shape problem;
- if it is a plain object (the new shape), `validateSkills` returns no legacy-shape and no non-object-shape problem for `skills` itself.

Separately, for any profile where `experienceYears` is present (as any value, including `{}`), `validateSkills` includes `experienceYears` in the one legacy problem regardless of what `skills` is. Calling `validateSkills` (and, by extension, `show`) on any profile never changes that profile object or the file it was loaded from.

**Validates: Requirements 1.10, 1.11, 2.1, 2.2, 2.3, 2.4**

### Property 5: Gaps_Function finds every null and TODO inside skills and languages, indexed by position, and nowhere else

For any profile whose `skills.paid`, `skills.other`, or `languages` arrays contain entries with `null`-valued fields, string fields containing the word `TODO`, or entries with an absent/`null` optional field (`note`, `certificate`), `gaps()`'s `unknown` list contains the path `<key>[<index>].<field>` if and only if that field is `null` at that index and is not one of the two optional-leaf paths, `gaps()`'s `todo` list contains that path if and only if that field is a string containing `TODO` at that index, and `gaps()` adds no path for an absent/`null` optional field or for an empty array. For `skills`, `skills.paid`, `skills.other`, and `languages` individually, a `null` value at that key is added to `unknown` exactly once, at that key's own path (not descended into). For any array other than `skills.paid`, `skills.other`, or `languages` (for example `workHistory`, `education`, `search.employers`), `gaps()` never descends into its entries regardless of their contents, matching the pre-existing implementation's behavior for every path outside the three named arrays.

**Validates: Requirements 1.11, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5.7, 5.8**

### Property 6: Work-authorization disagreement is reported exactly when a non-null boolean mismatches the status's expectation

For any `workAuthStatus` in `{'authorized', 'needs-sponsorship', 'eligible-not-authorized'}` and any pair of values for `workAuthorized` and `requiresSponsorship`, each independently `true`, `false`, or `null`, `validateWorkAuth` returns a problem for a given boolean if and only if that boolean is non-null and differs from the value `WORK_AUTH_EXPECTED[workAuthStatus]` specifies for it; and for `workAuthStatus` equal to `null`, or any value outside the three allowed strings, the disagreement check contributes no boolean-mismatch problem (the invalid-status case instead produces the single "must be one of" problem). Consequently, the F3 Apply_Flow rule "stop and ask when `workAuthStatus` and the booleans disagree" (Requirement 7.11) fires in exactly the cases where this property finds at least one boolean-mismatch problem, and never fires when `validateWorkAuth` returns no problem.

**Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 7.11**

### Property 7: Language-entry validation names exactly the invalid entries

For any array assigned to `languages` where each entry independently is either well-formed for its `type` (`certified` with non-empty `certificate` and `level`; `self-assessed` with `level` in `{'basic', 'conversational', 'fluent'}` and no `certificate` key; `type: null` with no further field requirements) or malformed (missing/empty `language`, a `type` outside `{'certified', 'self-assessed', null}`, a `certified` entry missing `certificate`/`level`, or a `self-assessed` entry with an invalid `level` or a present `certificate`), `validateLanguages` returns a problem naming `languages[<index>]` if and only if that index's entry is malformed, and returns no problem for a well-formed entry or for an empty `languages` array.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6, 5.8**

### Property 8: The template profile validates clean

For the Profile object `applicants/_template/profile.js` exports, `validateSkills`, `validateWorkAuth`, and `validateLanguages` each return an empty array.

**Validates: Requirements 9.10**

## Testing Strategy

**Unit tests** (new file `test/applicant-skills.test.js`, following the existing `node:test`/`assert/strict` style of `test/applicant.test.js`, building Profile objects in memory, no filesystem or network access except reading the template via `require`):

- `show()` wiring: a profile with one bad paid skill, one bad language, and a workAuthStatus/boolean disagreement produces all three problem strings in `problems`, and `unknownAskWhenNeeded` includes a `skills.paid[i].years` path for a `null` years (Requirements 1.9, 3.8, 4.10, 5.9).
- Exact wording of the Legacy_Skills_Shape message mentions "experienceYears" and "resume.md" (Requirement 2.2) — example test, since Property 4 only asserts a problem exists, not its exact prose.
- `gaps()` export and basic shape (Requirement 3.1) — example test: `require('../scripts/lib/applicant').gaps` is a function.
- Non-regression: existing `test/applicant.test.js` keeps passing unchanged (Requirement 9.11); no existing export name changes.
- Template profile load-and-validate-clean (Requirement 9.10, Property 8) — also covers Requirement 8.1–8.3 indirectly (if the template's commented examples were mis-shaped, this test would fail once uncommented for a manual check, though the committed template keeps them as comments so this test exercises the empty `skills`/`languages` defaults; the task that edits the template should temporarily uncomment one example of each kind while developing to self-check, then may leave the committed defaults empty or with one real example per the task's own decision).
- **Wiring-test isolation (Requirement 9.4):** the one test that exercises `show()`'s CLI wiring (rather than calling `validateSkills`/`validateWorkAuth`/`validateLanguages`/`gaps` directly) creates a throwaway applicant folder named `zz-skills-split-test` under `applicants/` (via the same helpers `applicant.js new` uses, or a hand-built minimal profile written to that path), runs `show` against it, asserts on `problems`/`unknownAskWhenNeeded`, and deletes the folder in a `finally` block so it is removed even if an assertion throws. No test reads or writes `other-applicant`, `stephen-lujan`, or any other real applicant folder; every other test in this file calls the validators/`gaps` directly on in-memory objects and touches no filesystem path under `applicants/`.

**Property tests** (same file, hand-rolled randomized loops under `node:test`, no new dependency, each run at least 100 iterations, tagged `// Feature: skills-split-setup, Property N: <title>`): implement Properties 1–7 above with small in-memory generators (random strings, random choice from `{true, false, null}`, random valid/invalid field combinations per entry, random array lengths including 0).

## Setup_Interview and Apply_Flow changes (Requirements 6, 7, 8)

These are documentation-only edits (no code), listed here so the tasks phase can scope them precisely:

- `.kiro/steering/applicant-setup.md` — step A.4 (currently: "Fill identity...`skills`...Compute `experienceYears`...") is rewritten to direct the Agent to classify each resume skill as paid (appears in a work-history job's bullets or title) or other (appears only outside work history — projects, hobbies, education, a skills list), per Requirement 6.1; to compute each Paid_Skill's `years` from `workHistory` dates, counting overlapping jobs once per skill, **rounding down**, and showing the arithmetic to the applicant (Requirement 6.2); and to set `lastUsed` from the end date of the most recent job that used the skill (Requirement 6.3). An unclear classification is asked in the grouped interview message, leaving the uncertain field `null` until answered (Requirement 6.4). Step A.5's "Eligibility" bullet is rewritten to ask which of the three `workAuthStatus` values applies and to set both booleans to the matching pair (Requirement 6.6). A new bullet asks which languages the applicant uses, whether each is backed by a certificate (certificate name + level) or self-assessed (`basic`/`conversational`/`fluent`) (Requirement 6.7). The old flat-`skills`-list and `experienceYears` instructions are removed outright (Requirement 6.8). Section C (update from new resume) gets a line applying the same paid/other derivation and pointing at Requirement 2's Legacy_Skills_Shape instructions (Requirement 6.9).
- `.kiro/steering/job-application.md` — F6's "How many years of X" bullet is rewritten around **Skill_Match**: compare the asked-about skill to `skills.paid` names case-insensitively, ignoring punctuation and a trailing version/edition word, accepting clear synonyms/abbreviations, and taking the largest `years` when several entries match (Requirement 7.2); answer with that `years` **rounded down** to a whole number, counting no Other_Skill and no certification (Requirement 7.1). If no Paid_Skill matches, fall back to reading `workHistory` titles/employers/bullets and `resume.md`, summing the paid years of roles that clearly involve the skill, asking the applicant when a role's involvement is unsure (Requirement 7.3–7.4); if the skill never appears in paid work, answer `0` (Requirement 7.5); if the matching Paid_Skill has `years: null`, ask the applicant and save the answer into the Skills_Block (Requirement 7.6). A new bullet covers Other_Skill questions: answer truthfully from the entry, described as non-paid experience wherever the form allows free text (Requirement 7.7). F3's "work authorization, sponsorship" bullet is rewritten around `workAuthStatus`: a split now/future question reads `authorized`→No/No, `needs-sponsorship`→No/Yes, `eligible-not-authorized`→Yes/Yes (Requirement 7.8); a single combined sponsorship question reads `requiresSponsorship` (Requirement 7.9); a plain "authorized to work" question reads `workAuthorized` (Requirement 7.10); **if `workAuthStatus` and the booleans disagree, F3 stops and asks the applicant instead of answering** (Requirement 7.11); a `null` status is asked, saved (status and both booleans), and the flow continues (Requirement 7.12); an option that fits none of the three statuses exactly is matched by meaning, asking the applicant if none fits (Requirement 7.13). New language-proficiency bullets direct the Agent to choose no higher than the recorded Language_Level (Requirement 7.14); answer No or leave blank when asked about a certificate/test result not recorded for a `certified` Language_Entry (Requirement 7.15); ask and save when the asked language's `type` is `null` or the language has no entry (Requirement 7.16); and pick the lower candidate option when a form's scale maps ambiguously (Requirement 7.17). All of the above are placed in the F3 (common fields, work authorization) and F6 (knockout screeners, years of experience) sections (Requirement 7.18).
- `.kiro/steering/job-search.md` — the `--fit "<one line>"` annotate step (around lines 82–87) is updated so the fit note cites only Paid_Skills as experience and labels an Other_Skill as non-paid when mentioned, and so the years-required comparison in that step (around line 83) also compares against `skills.paid` years; the "fit the applicant" keep-criterion bullet near line 98 is left unchanged (Requirement 8.5).
- `.kiro/steering/job-hunting.md` — the "Source every answer" non-negotiable is updated to list the Skills_Block, `workAuthStatus`, and `languages` among the sources of answers, and to state that a `null` in any of them means ask and save (Requirement 8.6).
- `.kiro/steering/ats-playbooks.md` — a one-line pointer is added near line 69, where sponsorship is currently answered from `profile.answers`, stating that F3 in `job-application.md` governs sponsorship and work-authorization answers (Requirement 8.7).
- `applicants/_template/profile.js` — `skills: []` / `experienceYears: {}` replaced with the `Skills_Block` shown above, with one commented `paid` and one commented `other` example (Requirement 8.1); `answers.workAuthStatus: null` added with a comment listing the three values and their boolean pairs (Requirement 8.2); `languages: []` added with one commented `certified` and one commented `self-assessed` example (Requirement 8.3).
- `applicants/_template/notes.md` — the "Experience ground truth" section gets a sentence distinguishing paid vs. other experience and stating `notes.md` holds wording, `skills` holds numbers (Requirement 8.4).
- `README.md` — left unchanged (Requirement 8.10); it does not mention `experienceYears` or a flat `skills` array (confirmed by grep during the clarify pass; the only hits outside this spec were `applicants/stephen-lujan/profile.js`, `applicants/_template/profile.js`, and `applicant-setup.md`).
