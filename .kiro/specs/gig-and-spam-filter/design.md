# Design Document

## Overview

This feature adds three opt-in screening filters — `ai-training-gig`, `gig-marketplace`, `recruiter-spam` — built on the Verdict interface defined by the posting-text-screening spec (`toVerdict`, `{ verdict, evidence }`, `classify({ job, scannedText, cardOnly, truncated, options })`). Each filter is its own file in `scripts/filters/`, following the same shape as the migrated `clearance.js`. The Screen_Runner passes each filter only its own `profile.search.filterOptions[<filterId>]` block as `options` (posting-text-screening requirement 8.8), so a filter never loads the profile. They share one read-only data file of denylisted companies and mill phrases, and each applicant can tune the denylist per filter through `profile.search.filterOptions`.

Four new pieces of code carry the work:

- `scripts/filters/data/gig-companies.json` — the shared data file: `denyCompanies` and `millPhrases` arrays for each of the three filter ids.
- `scripts/lib/gig-data.js` — loads and validates that file once (throws on missing file, bad JSON, missing section, non-string entry, or an invalid regex source), and exposes a small matching toolkit (company normalization/comparison, phrase-to-regex compilation with the escaped-hyphen/separator tolerance) that all three filters call.
- `scripts/filters/ai-training-gig.js`, `scripts/filters/gig-marketplace.js`, `scripts/filters/recruiter-spam.js` — three filter modules, each a thin set of per-filter phrase lists (gig-wording, pay-structure is shared) plus a shared decision ladder function from `lib/gig-data.js`.
- `scripts/lib/applicant.js` gains `validateFilterOptions(profile)`. `scripts/applicant.js` calls it in `show`, next to the unknown-boards check, so the strings join the existing `problems` array (same pattern as `envProblems`/`Resume.resumeProblems`).

Everything is plain Node/CommonJS. No new dependencies. The three filters do not call each other and do not read `profile.search.employment` or `profile.search.avoid`. Their `classify` only ever sees `{ job, scannedText, cardOnly, truncated, options }`, and `options` holds only the filter's own `allowCompanies` and `denyCompanies`, so they cannot read those fields (Requirements 9.7, 11.1, 11.2). A test stubs the context loader to throw and checks that classification still works.

## Architecture

```
scripts/filters/data/gig-companies.json
        │
        ▼
scripts/lib/gig-data.js            (load, validate, cache; normalizeCompany, isDenylisted,
        │                            matchMillPhrase, matchGigWording, matchPayStructure)
        ├──────────────┬──────────────────┐
        ▼              ▼                  ▼
ai-training-gig.js  gig-marketplace.js  recruiter-spam.js    (classify(input) -> Verdict)
        │              │                  │
        └──────────────┴──────────────────┘
                       ▼
          scripts/lib/filters.js (enabledFor, toVerdict — unchanged, from posting-text-screening)
                       ▼
             scripts/screen_jobs.js (not changed by this spec; the posting-text-screening rewrite passes `options`)

profile.search.filterOptions.<filterId>.{allowCompanies,denyCompanies}
                       │
                       ▼
          screen_jobs.js passes it to the filter as `options`
          (filterOptionsFor(id), from posting-text-screening)

scripts/lib/applicant.js: validateFilterOptions(profile) -> string[]
          called from scripts/applicant.js show(), next to the unknown-boards check
```

`screen_jobs.js`, `scripts/lib/filters.js` and the Verdict/Scanned_Text machinery are unchanged by this feature (the `options` input comes from the posting-text-screening spec). This feature adds filter modules and their shared data loader, plus one validation function wired into the existing `show` command.

## Components and Interfaces

### `scripts/filters/data/gig-companies.json`

```json
{
  "ai-training-gig": {
    "denyCompanies": ["DataAnnotation", "YO IT Consulting", "YO AI Labs", "Alignerr"],
    "millPhrases": [
      "train (the )?next generation ai",
      "no prior ai experience required",
      "per project pay",
      "unlimited earning potential",
      "no interview,? start today"
    ]
  },
  "gig-marketplace": {
    "denyCompanies": ["Twine", "Ethos"],
    "millPhrases": [
      "expert opportunity",
      "pay per task",
      "unlimited earning potential"
    ]
  },
  "recruiter-spam": {
    "denyCompanies": [],
    "millPhrases": [
      "line\\s*/\\s*telegram",
      "line id[:\\s]",
      "no interview,? start today"
    ]
  }
}
```

Shapes (Requirement 8): every top-level key is one of the three filter ids; every id's value has `denyCompanies: string[]` and `millPhrases: string[]`. `millPhrases` entries are regex *source* strings (no inline flags, no functions, per Requirement 8.4), compiled with the `i` flag and the separator transform described under `compilePhrase`. Word separators are written as plain spaces (Requirement 8.7). The `recruiter-spam` list holds only strong signals. "Talent pool" and "future openings" wording is not in it: it lives in that filter's gig-wording patterns, so an employer that is not denylisted gets `unverified` (Requirement 7.6). The `$N/hr … remote|contract` pattern from the source project is also not a mill phrase here, because an amount with a unit is always a Clear_Pay_Structure and could never produce `flagged`. The company names and phrase shapes come from the known gig-mill and recruiter-spam patterns in a sibling project's job-search tooling ([`find-a-job-ai`'s `AI_GIG_COMPANIES`/`AI_GIG_PATTERNS`/`GIG_MARKETPLACE_COMPANIES`/`GIG_MARKETPLACE_PATTERNS`/`RECRUITER_SPAM_PATTERNS`](~/dev/find-a-job-ai/scripts/daily_job_search.py) and its [job-search skill's gotchas list](~/dev/find-a-job-ai/.claude/skills/job-search/SKILL.md)). "Unlimited earning potential" and "no interview, start today" are classic mill-ad phrasing named in this spec's Glossary. These are starting lists, maintained in the JSON file and not hardcoded in any filter module.

### `scripts/lib/gig-data.js`

```js
/**
 * Loads scripts/filters/data/gig-companies.json on first use, validates its
 * shape, and exposes the matching primitives shared by the three filters.
 * Nothing is read at require time (Requirement 8.6). Validation throws (not
 * returns) because a broken data file is a maintainer mistake, not a per-job
 * condition (Requirements 8.3, 8.5).
 */
const CORP_SUFFIX = /\b(inc|llc|ltd|corp)\.?$/i;

/** Lowercase, trim, strip punctuation, strip one trailing corp suffix. */
function normalizeCompany(name) { ... }

/** True if jobCompany and companyName normalize to the same string. */
function sameCompany(jobCompany, companyName) { ... }

/**
 * Build a case-insensitive RegExp from a phrase source string. This is the one
 * separator mechanism (Requirements 8.7, 12.3): every run of plain spaces or
 * plain hyphens in the source that is outside a character class and not
 * preceded by a backslash is replaced with SEP = `(?:\-|[\s-])+`, which matches
 * a plain space, a plain hyphen, an escaped hyphen ("\-") or a non-breaking
 * space (JS `\s` includes U+00A0). Data-file entries therefore write plain
 * spaces only ("per project pay" matches "per-project pay", "per\-project pay"
 * and "per\u00a0project pay"). Throws
 * `Invalid millPhrases entry "<src>" for filter "<id>"` if `new RegExp` throws.
 */
function compilePhrase(source, filterId) { ... }

/** Load (and cache) the data file on first call; throws as described under Error Handling. */
function load() { ... }

/**
 * Effective denylist check for one filter id. `options` is the Filter_Options
 * object the filter received in its classify input ({} when none).
 * allowCompanies wins over denyCompanies when both list the same employer
 * (Requirement 9.3). An empty job.company is never denylisted.
 */
function isDenylisted(filterId, job, options) {
  const allow = (options && options.allowCompanies) || [];
  const deny = [...load()[filterId].denyCompanies, ...((options && options.denyCompanies) || [])];
  const company = job.company || '';
  if (!company) return false;
  if (allow.some(n => sameCompany(company, n))) return false;
  return deny.some(n => sameCompany(company, n));
}

/** First regex match across a filter's compiled millPhrases, or null. The match text is copied from scannedText. */
function matchMillPhrase(filterId, scannedText) { ... }

/** An amount or range with a unit, e.g. "$25/hr", "$20-$30 per hour", "$5 per task", "$500 per project". */
const PAY_STRUCTURE = /[$€£]\s?\d[\d,]*(?:\.\d+)?(?:\s?[-\u2013]\s?[$€£]?\d[\d,]*(?:\.\d+)?)?\s*(?:\/|per\s)\s*(?:hr|hour|task|project|item|word)\b/i;
function matchPayStructure(scannedText) { return PAY_STRUCTURE.exec(scannedText); }

/** First match across an array of RegExps, or null. */
function matchAny(patterns, scannedText) { ... }

module.exports = { normalizeCompany, sameCompany, compilePhrase, load, isDenylisted, matchMillPhrase, matchPayStructure, matchAny, decide, DATA_PATH };
```

The filters take `options` from their input, so `screen_jobs.js` stays unchanged and a unit test needs no profile.

### Shared decision ladder (Requirement 3)

All three filters call one function in `lib/gig-data.js`, parameterized by filter id and by the filter's own gig-wording patterns:

```js
/**
 * Requirement-3 ladder. gigWordingPatterns are RegExps compiled with compilePhrase;
 * gigRuleName is the `rule` string for a gig-wording hit (e.g. 'ai-training-gig-wording').
 */
function decide(filterId, input, gigWordingPatterns, gigRuleName) {
  const { job, scannedText, cardOnly, truncated } = input;
  const options = input.options || {};
  const denied = isDenylisted(filterId, job, options);
  const mill = matchMillPhrase(filterId, scannedText);
  const gig = matchAny(gigWordingPatterns, scannedText);
  const pay = mill || gig ? matchPayStructure(scannedText) : null;

  const evidence = [];                                   // one item per matched rule (Requirement 2.5)
  if (denied) evidence.push({ quote: job.company, rule: 'denylisted-company', field: 'company' });
  if (mill) evidence.push({ quote: mill[0], rule: 'strong-mill-wording' });
  if (gig) evidence.push({ quote: gig[0], rule: gigRuleName });
  if (pay) evidence.push({ quote: pay[0], rule: 'clear-pay-structure' });

  if (denied || (mill && !pay)) return { verdict: 'flagged', evidence };   // 3.1, 3.2
  if (mill || gig) return { verdict: 'unverified', evidence };             // 3.3, 3.4, 3.5, 3.7
  return { verdict: cardOnly || truncated ? 'unverified' : 'clear', evidence: [] };  // 2.3, 2.4
}
```

The first `flagged` condition is the only place `flagged` is produced, which enforces Requirement 3.6. The denylist item uses `field: 'company'`, so the runner checks the quote against `job.company` and never downgrades a denylisted employer because the name is missing from the posting text. Gig wording gives `unverified` whether or not the employer is identifiable (Requirement 3.7), so the ladder has no employer-identifiability branch.

### `scripts/filters/ai-training-gig.js`

```js
const GigData = require('../lib/gig-data');
const ID = 'ai-training-gig';
// Gig wording: AI training / annotation / evaluation work paid per task, project or item.
// (The data file holds the strong mill phrases, such as "no prior AI experience required".)
const GIG_WORDING = [
  GigData.compilePhrase('(ai training|data annotation|model evaluation|prompt writing)[\\s\\S]{0,60}per (task|project|item)', ID),
];

module.exports = {
  id: ID,
  name: 'AI-training gig screen',
  description: 'Flags AI-training/data-annotation contractor mills; leaves real ML engineering roles alone.',
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'ai-training-gig-wording'),
};
```

`compilePhrase` only builds RegExps, so requiring this module does not read the data file. The data file is read on the first `classify` call (Requirement 8.6), so a bad file cannot break `Filters.ids()` or the registry for applicants who never enable a gig filter.

Requirement 5.4 (ignore ordinary "machine learning engineer" salaried roles) is satisfied structurally: `GIG_WORDING` only matches AI/training/annotation language *co-occurring with* per-task/per-project/per-item pay wording within a short window, or the specific "no prior AI experience required" mill tell. A salaried ML engineer posting with no per-task language never matches `GIG_WORDING`, so with no denylist/mill hit it falls through to `clear`/`unverified` (never flagged, and not even `unverified` for gig wording it doesn't have).

### `scripts/filters/gig-marketplace.js`

Same shape, with `optionKeys` and no profile access; `GIG_WORDING` matches bidding/claiming-tasks/sign-up-as-independent-provider language (`bid(ding)? on (projects|tasks|jobs)`, `claim (available )?tasks`, `sign up as an? (independent )?(provider|contractor|freelancer)`, `freelance marketplace`). Requirement 6.4 (employment-type words like contract/temporary/part-time are *not* gig wording by themselves) is satisfied by not including those words in `GIG_WORDING` at all — they are only matched by `profile.search.employment`, which this filter never reads.

### `scripts/filters/recruiter-spam.js`

Same shape, with `optionKeys` and no profile access; `GIG_WORDING` here is spam/talent-pool wording (`talent pool`, `future openings?`, `general (resume|application) (collection|submission)`, `no specific (role|position) (yet|at this time)`). Requirement 7.5 (avoided employers stay `profile.search.avoid`'s job) is satisfied the same structural way as 11.1/11.2: `classify` only receives `options`, never `profile.search.avoid`. Talent-pool and future-openings wording is gig wording here and is not in the data file's mill list, so it gives `unverified` unless the employer is denylisted (Requirement 7.6).

### `scripts/lib/applicant.js` — `validateFilterOptions(profile)`

```js
const Filters = require('./filters'); // registry; Filters.ids() and Filters.get(id)
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Returns an array of problem strings (same shape as envProblems/Resume.resumeProblems). */
function validateFilterOptions(profile) {
  const out = [];
  const search = profile.search || {};
  const registered = Filters.ids();
  for (const id of search.filters || []) {
    if (!registered.includes(id)) out.push(`search.filters lists unknown filter id "${id}"`);
  }
  const opts = search.filterOptions;
  if (opts === undefined) return out;
  if (!isPlainObject(opts)) { out.push('search.filterOptions must be an object'); return out; }
  for (const [id, filterOpts] of Object.entries(opts)) {
    if (!registered.includes(id)) { out.push(`search.filterOptions has unknown filter id "${id}"`); continue; }
    if (!isPlainObject(filterOpts)) { out.push(`search.filterOptions.${id} must be an object`); continue; }
    const allowed = Filters.get(id).optionKeys || [];
    for (const [key, val] of Object.entries(filterOpts)) {
      if (!allowed.includes(key)) {
        out.push(`search.filterOptions.${id} has unknown option "${key}"` +
          (allowed.length ? ` (allowed: ${allowed.join(', ')})` : ' (this filter takes no options)'));
        continue;
      }
      if (!Array.isArray(val) || val.some(v => typeof v !== 'string' || v.trim() === '')) {
        out.push(`search.filterOptions.${id}.${key} must be an array of non-empty strings`);
      }
    }
  }
  return out;
}
module.exports = { /* ...existing exports..., */ validateFilterOptions };
```

The Gig_Filters declare `optionKeys: ['allowCompanies', 'denyCompanies']`. `clearance` declares none, so any option under it is reported. Wiring, in `scripts/applicant.js` `show`, right after the unknown-boards check:

```js
problems.push(...A.validateFilterOptions(profile));   // A = the alias show() already uses for ./lib/applicant
```

This satisfies Requirement 10.7 using the existing mechanism. Requirement 11.3 (an `employment` or `avoid` key under a Filter id is a problem) falls out of the "not in `optionKeys`" branch. The registry lists ids without reading the data file, so the validator works even when the data file is broken.

### `applicants/_template/profile.js`

Extends the existing `search` block's comments:

```js
search: {
  // ...
  filters: [],                // opt-in screening filters, e.g. ['clearance', 'ai-training-gig', 'gig-marketplace', 'recruiter-spam']
  // Per-filter overrides for the shared denylist in scripts/filters/data/gig-companies.json.
  // Only affects the denylist rule; mill-phrase matching is unchanged by these options.
  // filterOptions: {
  //   'ai-training-gig': { allowCompanies: ['Acme Robotics'], denyCompanies: ['Some Mill LLC'] },
  // },
  filterOptions: {},
  // employment types and avoided employers stay here — the gig/spam filters never read them:
  employment: ['permanent', 'contract', 'contract-to-hire', 'temporary', 'part-time'],
  avoid: [],
},
```

## Data Models

No `jobs.json` schema change: `job.screen['ai-training-gig']` / `['gig-marketplace']` / `['recruiter-spam']` use the existing `{ verdict, evidence, hash }` shape from the posting-text-screening spec, written by the unchanged `screen_jobs.js`.

`scripts/filters/data/gig-companies.json` is the only new persisted data, shape shown above under Components.

## Error Handling

- `gig-data.js`'s `load()` runs on the first `classify` call, never at require time or when the registry lists ids (Requirement 8.6), and throws synchronously (not per-job) for: file missing (`ENOENT` caught and re-thrown with the path), `JSON.parse` failure, a missing `denyCompanies`/`millPhrases` key under a required filter id, a non-string entry in either list, or a `millPhrases` entry whose source throws from `new RegExp(...)`. Every message names the file path (`scripts/filters/data/gig-companies.json`) and the specific problem (and the filter id, for a per-id problem) per Requirement 8.3/8.5. The module caches the loaded (and validated) result after the first successful load, same lifetime as `lib/filters.js`'s own module-level cache.
- A filter's `classify` never throws for a well-formed job and well-formed data file; the decision ladder in `gig-data.js#decide` is total over its inputs (it always falls through to the final `clear`/`unverified` branch).
- `validateFilterOptions` never throws; it returns problem strings for `applicant.js show` to print, mirroring `envProblems`.
- The runner's evidence-quote check from posting-text-screening still applies to these filters' `flagged` verdicts. The denylist item names `field: 'company'`, so it is checked against `job.company` and passes. A mill-wording quote is checked against the scanned text. A flagged result with no verifiable quote is downgraded to `unverified`, so a filter bug degrades to "ask a human" rather than wrongly skipping a job.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Filter selection is exact and independent

For any `profile.search.filters` list and any subset of the Gig_Filter ids it contains, `Filters.enabledFor(profile)` includes a Gig_Filter if and only if that Gig_Filter's id is in the list, and the set of Gig_Filters returned does not depend on which other (gig or non-gig) ids are also listed.

**Validates: Requirements 1.2, 1.3**

### Property 2: Every evidence quote is an exact substring, and every matched rule is represented

For any Gig_Filter and any Scanned_Text, every Evidence_Item in a `flagged` or `unverified` Verdict has a non-empty `rule` and a `quote` that is an exact substring of the Scanned_Text (or of `job.company` when the item has `field: 'company'`); when the Scanned_Text matches more than one of the filter's rules at once, the Verdict's evidence contains one item per matched rule.

**Validates: Requirements 2.2, 2.5**

### Property 3: Clean text is `clear` with full input and `unverified` with partial input

For any Gig_Filter and any Scanned_Text containing no denylisted company, no Strong_Mill_Wording, and no Gig_Wording for that filter, the Verdict is `clear` with empty evidence when the input is complete (neither card-only nor truncated), and `unverified` with empty evidence when the input is card-only or truncated.

**Validates: Requirements 2.3, 2.4**

### Property 4: Denylisted employer always flags, with a traceable quote

For any Gig_Filter and any job whose `company` (after the Requirement 9.4 normalization) matches an entry in that filter's effective denylist, the Verdict is `flagged`, and its evidence includes the item `{ quote: job.company, rule: 'denylisted-company', field: 'company' }`.

**Validates: Requirements 3.1**

### Property 5: Strong_Mill_Wording alone always flags with the matched text

For any Gig_Filter and any Scanned_Text that is not from a Denylisted_Employer and contains a Strong_Mill_Wording match for that filter but no Clear_Pay_Structure, the Verdict is `flagged` with that matched text as an Evidence_Item quote.

**Validates: Requirements 3.2**

### Property 6: `flagged` occurs only via the denylist or Strong_Mill_Wording rules

For any Gig_Filter and any job/Scanned_Text combination that is not a Denylisted_Employer and contains no Strong_Mill_Wording match, the Verdict is never `flagged` — regardless of how much Gig_Wording, Clear_Pay_Structure, or employment-type/avoided-employer wording (contract, temporary, part-time, or an employer in `profile.search.avoid`) the text contains.

**Validates: Requirements 3.6, 4.1, 4.3, 6.4, 7.5, 11.1, 11.2**

### Property 7: Clear_Pay_Structure downgrades mill wording, and pairs with Gig_Wording, into `unverified`

For any Gig_Filter and any Scanned_Text that is not from a Denylisted_Employer: if it contains both Strong_Mill_Wording and Clear_Pay_Structure, the Verdict is `unverified` (not `flagged`) with both the matched mill text and the pay text as Evidence_Items; if it contains Gig_Wording together with Clear_Pay_Structure, the Verdict is `unverified` with both the gig-wording match and the pay text as Evidence_Items.

**Validates: Requirements 3.4, 3.5**

### Property 8: Gig wording without a denylist or mill hit is `unverified`, never `flagged`, and names the gig rule

For any Gig_Filter and any job that is not a Denylisted_Employer, with or without an Identifiable_Employer, when the Scanned_Text contains that filter's Gig_Wording but no Strong_Mill_Wording, the Verdict is `unverified`, its Evidence_Item's `rule` identifies the gig-wording rule (distinct from the denylist or mill-wording rule names), and the Verdict is never `flagged`.

**Validates: Requirements 3.3, 3.7, 4.4**

### Property 9: Skip mode never changes status for gig-filter-only clear/unverified jobs

For any job with status `new` whose only enabled Gig_Filter Verdicts are `clear` or `unverified` (none `flagged`), running `screen_jobs.js --skip` leaves that job's status unchanged.

**Validates: Requirements 4.2**

### Property 10: Company name comparison is normalization-stable

For any base company name and any combination of case changes, surrounding whitespace, punctuation, and a trailing corporate suffix (Inc, LLC, Ltd, or Corp, with or without a trailing period) applied independently to a job's `company` and to a denylist/allow/deny entry, the two compare equal under the Gig_Filter's normalization if and only if their base names are the same.

**Validates: Requirements 9.4**

### Property 11: Per-applicant overrides combine with the data file by set union/difference, with allow winning ties

For any Gig_Filter id, any data-file denylist, and any `allowCompanies`/`denyCompanies` lists in `profile.search.filterOptions` for that id: an employer is treated as a Denylisted_Employer if and only if it (after normalization) is in the data file's denylist or in `denyCompanies`, and is not in `allowCompanies`. This holds in particular when `filterOptions` is absent or has no entry for the id (effective lists equal the data file's lists exactly) and when an employer appears in both `allowCompanies` and `denyCompanies` (treated as not denylisted).

**Validates: Requirements 9.1, 9.2, 9.3, 9.5**

### Property 12: `allowCompanies` never suppresses a Strong_Mill_Wording match

For any Gig_Filter, any employer in that filter's `allowCompanies`, and any Scanned_Text for a job from that employer that independently contains a Strong_Mill_Wording match (and no Clear_Pay_Structure), the Verdict is still `flagged` via the mill-wording rule.

**Validates: Requirements 9.6**

### Property 13: Separator and case variants of a phrase match identically, and the quote preserves the original text

For any mill phrase, gig-wording phrase, or multi-word company name, and for any choice of separator (plain space, plain hyphen, escaped hyphen `\-`, or non-breaking space) between its words and any letter-casing of it embedded in otherwise-identical surrounding Scanned_Text, the Gig_Filter's match outcome (which rule fires, and whether the Verdict is `flagged`/`unverified`/`clear`) is the same across all separator/case variants, and when a rule matches a phrase containing an escaped hyphen, the returned Evidence_Item `quote` is copied exactly from the Scanned_Text, backslash included.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4**

### Property 14: The shared data file loads successfully and only with valid, string-only content

For any well-formed `gig-companies.json` (all three filter ids present, each with `denyCompanies` and `millPhrases` arrays of strings, each `millPhrases` entry a valid regex source), `gig-data.js#load()` succeeds and every loaded entry is a string. For any malformed variant — missing file, invalid JSON, a missing section for one of the three ids, a non-string list entry, or an invalid regex source in `millPhrases` — `load()` throws an error naming the file path and, for a per-id problem, the filter id and the offending entry. For any such malformed file, requiring a Gig_Filter module and calling `Filters.ids()` still succeed without reading the file, and the error appears only on the first `classify` call.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6**

### Property 15: Validator flags each malformed `filterOptions` shape and nothing else

For any `profile.search.filterOptions` value, `validateFilterOptions` reports a problem naming `search.filterOptions` if and only if the value is present and not a plain object (arrays and `null` are not plain objects); for any object value, it reports a problem naming an unknown key if and only if that key is not a registered Filter id; for any registered Filter id whose value is not a plain object, it reports a problem naming the Filter id; for a plain-object value, it reports a problem naming the Filter id and the option if and only if a key the Filter declares in `optionKeys` has a value that is not an array of non-empty strings, and a problem naming the Filter id and the key for any key the Filter does not declare (including `employment` and `avoid`, and every key under `clearance`). For any `profile.search.filters` entry that is not a registered Filter id, `validateFilterOptions` reports a problem naming that id. A well-formed `filterOptions` (absent, or built entirely from registered ids with valid `allowCompanies`/`denyCompanies` arrays) produces no problems.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 11.3**

### Property 16: A Gig_Filter's Verdict depends only on its classify input
For any Gig_Filter and any `classify` input, the Verdict is the same whether or not an applicant profile exists on disk and whatever the process arguments are. The test stubs the context loader to throw and replaces `process.argv`. The Verdict also does not change when the surrounding profile has arbitrary `employment` and `avoid` values, because the filter receives only `options`.

**Validates: Requirements 9.7, 11.1, 11.2**

## Testing Strategy

**Unit tests** — one file per filter (`test/ai-training-gig.test.js`, `test/gig-marketplace.test.js`, `test/recruiter-spam.test.js`) covering, per Requirement 13.1: a flagged denylisted employer, a flagged Strong_Mill_Wording posting with a quote, an `unverified` identifiable-employer gig posting, an `unverified` Clear_Pay_Structure posting, a `clear` posting, and a card-only `unverified` result. Plus `test/gig-data.test.js` for the shared loader (missing file, bad JSON, missing section, bad regex source — Requirement 8.3/8.5) and `test/applicant-filter-options.test.js` (or an extension of `test/applicant.test.js`) for `validateFilterOptions`'s concrete example cases per Requirement 13.5. Integration-style examples: each filter running alone (Requirement 13.6 independence check via `Filters.enabledFor`), and a `--skip` run over a small fixture with one `flagged` and one `unverified`-only job confirming only the flagged one is skipped (Requirement 13.7). Filter tests call `classify` with `options` given directly, so they need no profile on disk (Requirement 13.10). Tests that do need files (the loader, the validator, the `--skip` run) build them under `fs.mkdtempSync`, matching `test/jobstore.test.js`/`test/applicant.test.js` (Requirement 13.9). The cross-filter property tests live in `test/gig-prop-<NN>-<slug>.test.js`, one file each, as listed in `tasks.md`; per-filter unit tests stay in the three per-filter files.

**Property tests** (files named in `tasks.md`, hand-rolled randomized loops under `node:test`, no new dependency, each run at least 100 iterations and tagged with its feature name and property number, e.g. `// Feature: gig-and-spam-filter, Property 10: Company name comparison is normalization-stable`): implement Properties 1–16 above. Properties 2–9, 12, 13 and 16 are instantiated once per filter id (parametrized loops over the three modules) since the decision ladder and separator/case handling are shared code exercised through three thin wrappers; Properties 10, 11, 14 and 15 are tested once against `lib/gig-data.js`/`lib/applicant.js` directly, independent of which filter is involved.

Property-to-test mapping follows the property list one-to-one. Generators needed: random employer-name decorations (case/whitespace/punctuation/corporate-suffix) for Properties 10–12; random surrounding "noise" text plus an embedded known trigger phrase at a random position/case/separator for Properties 2, 3, 5, 7, 8, 13; synthetic small `gig-companies.json` fixtures (valid and deliberately malformed) for Property 14; synthetic `filterOptions`/`search.filters` values (well-formed and malformed) for Property 15.
