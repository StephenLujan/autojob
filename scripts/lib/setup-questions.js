/**
 * The setup questions (applicant-setup.md A.4 and A.5), in the order
 * `node scripts/setup_profile.js next` asks them.
 *
 * Each entry: { path, ask, format, values?, validate?, how? }
 *   path      dotted profile.js path
 *   ask       the question in plain words (A.4 entries are read from the resume, not asked)
 *   format    'text' | 'number' | 'yes/no' | 'list' | 'json' | 'HH:MM' | 'YYYY-MM' ... : how to write the value
 *   values    allowed values, when there is a fixed set
 *   validate  fn(value) -> error sentence | null
 *   how       the command to use when `set` is not the way (work history, skills)
 * `next` serves the first entry whose value is 'TODO', null or empty and that
 * was neither skipped nor answered (setup-state.json).
 */
const isTime = v => v === null || (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v)) ? null : 'Write the time as HH:MM, e.g. 09:00, or null.';
const isStringList = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim()) ? null : 'Write a list of words, e.g. ["Cashier", "Customer Service"].';
const isNumberOrNull = v => v === null || (typeof v === 'number' && v >= 0) ? null : 'Write a number, or null for no limit.';
const isBoolOrNull = v => v === null || typeof v === 'boolean' ? null : 'Write true, false, or null (ask later).';
const minutes = v => v === null || (typeof v === 'number' && v > 0) ||
  (v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, n]) => ['onsite', 'hybrid'].includes(k) && typeof n === 'number' && n > 0))
  ? null : 'Write minutes as a number, null (no limit), or {"onsite": 40, "hybrid": 60}.';

const QUESTIONS = [
  // A.4: from the resume (confirm contact details in the interview).
  { path: 'firstName', ask: 'First name (from the resume).', format: 'text' },
  { path: 'lastName', ask: 'Last name (from the resume).', format: 'text' },
  { path: 'email', ask: 'Is the email on the resume current?', format: 'text' },
  { path: 'phone', ask: 'Is the phone number on the resume current?', format: 'text' },
  { path: 'address.street', ask: 'Street address (home).', format: 'text' },
  { path: 'address.city', ask: 'City.', format: 'text' },
  { path: 'address.state', ask: 'State (two letters).', format: 'text' },
  { path: 'address.zip', ask: 'ZIP code.', format: 'text' },
  { path: 'preferredName', ask: 'Do you go by a name other than your first name?', format: 'text' },
  { path: 'resumeFile', ask: 'The resume file name in this folder.', format: 'text' },
  { path: 'workHistory', ask: 'Jobs from the resume, most recent first.', format: 'json',
    how: `node scripts/setup_profile.js add-job '{"title":"...","employer":"...","location":"City, ST","start":"YYYY-MM","end":"YYYY-MM or present"}'` },
  { path: 'education', ask: 'Schools and credentials from the resume.', format: 'json',
    how: `node scripts/setup_profile.js set education '[{"school":"...","credential":"...","year":2018}]'` },
  { path: 'highestEducation', ask: 'Highest completed credential (from the resume).', format: 'text' },
  { path: 'summary', ask: '2-4 sentences paraphrased from the resume only.', format: 'text' },
  { path: 'skills.paid', ask: 'Skills used in paid work (from work-history bullets and titles), with years.', format: 'json',
    how: 'node scripts/setup_profile.js skill-years "<skill>" <job indexes, e.g. 0,2> --write' },
  { path: 'search.titles', ask: 'Which job titles should we search for? (suggest some from their history)', format: 'list', validate: isStringList },
  // A.5: the interview.
  { path: 'commute.origin', ask: 'What address does your trip to work start from?', format: 'text' },
  { path: 'commute.mode', ask: 'How do you get to work: transit, drive, bike or walk? (Stays OFF until a Google Maps key is set up, section D.)',
    format: 'text', values: ['OFF', 'TRANSIT', 'DRIVE', 'BICYCLE', 'WALK'] },
  { path: 'commute.arriveBy', ask: 'What time do you usually need to arrive (e.g. 09:00)?', format: 'HH:MM', validate: isTime },
  { path: 'commute.timeZone', ask: 'Time zone (e.g. America/New_York); null = this computer\'s.', format: 'text' },
  { path: 'commute.maxMinutes', ask: 'Longest acceptable trip in minutes? Different for fully onsite and hybrid jobs?', format: 'json', validate: minutes },
  { path: 'commute.maxTransfers', ask: 'For transit: how many transfers are OK (0 = one vehicle)?', format: 'number', validate: isNumberOrNull },
  { path: 'commute.hasCar', ask: 'Do you have a car?', format: 'yes/no', validate: isBoolOrNull },
  { path: 'commute.driversLicense', ask: 'Do you have a driver\'s license?', format: 'yes/no', validate: isBoolOrNull },
  { path: 'answers.workAuthStatus', ask: 'Work authorization: authorized (no sponsorship now or later), needs-sponsorship (authorized now, sponsorship later), or eligible-not-authorized (not authorized now)?',
    format: 'text', values: ['authorized', 'needs-sponsorship', 'eligible-not-authorized'] },
  { path: 'answers.over18', ask: 'Are you 18 or older?', format: 'yes/no', validate: isBoolOrNull },
  { path: 'answers.over21', ask: 'Are you 21 or older (only matters for alcohol-serving roles)?', format: 'yes/no', validate: isBoolOrNull },
  { path: 'languages', ask: 'Which languages do you use? For each: certified (certificate name and level) or self-assessed (basic, conversational or fluent)?',
    format: 'json', how: `node scripts/setup_profile.js set languages '[{"language":"Spanish","type":"self-assessed","level":"conversational"}]'` },
  { path: 'answers.availability', ask: 'Which days and hours are you available?', format: 'text' },
  { path: 'answers.shiftsUnavailable', ask: 'Any shifts you can\'t work?', format: 'text' },
  { path: 'search.jobType', ask: 'Full time, part time, or either?', format: 'text', values: ['full-time', 'part-time', 'any'] },
  { path: 'answers.startDate', ask: 'Earliest start date?', format: 'text' },
  { path: 'answers.desiredPay', ask: 'Desired pay, or a minimum?', format: 'text' },
  { path: 'search.minPay', ask: 'A minimum pay to filter searches by (e.g. $16/hr)? null = no filter.', format: 'text' },
  { path: 'answers.jobRelatedTexts', ask: 'OK to get texts about your own applications? (Marketing stays No.)', format: 'yes/no', validate: isBoolOrNull },
  { path: 'search.locations', ask: 'Which areas should we search (e.g. Baltimore, MD)?', format: 'list', validate: isStringList },
  { path: 'search.avoid', ask: 'Anything to avoid: employers, roles, industries, shifts?', format: 'list', validate: isStringList },
  { path: 'search.boards', ask: 'Which job boards should we search? Do you have accounts there?', format: 'list', validate: isStringList },
  { path: 'search.workplace', ask: 'Remote, hybrid, onsite?', format: 'list', validate: isStringList },
  { path: 'search.employment', ask: 'Permanent only, or contract and temporary too?', format: 'list', validate: isStringList },
  { path: 'search.filters', ask: 'Any screening filters (scripts/filters/) that fit, e.g. clearance?', format: 'list', validate: isStringList },
  { path: 'search.shortlistTarget', ask: 'How many keepers per shortlist run? null = as many as qualify.', format: 'number', validate: isNumberOrNull },
  { path: 'policies.jobsPerSession', ask: 'How many applications per chat? (1 is the default; resuming is free.)', format: 'number', validate: isNumberOrNull },
  { path: 'policies.submit', ask: 'Approve each Submit yourself, or let the agent submit once every field is sourced?', format: 'text', values: ['approve-each', 'autonomous'] },
  { path: 'policies.eeo', ask: 'EEO questions: decline to self-identify, or answer? (Answers go in private.js with set-private.)', format: 'text', values: ['decline', 'answer'] },
  { path: 'policies.typedSignature', ask: 'E-signature fields: type your full name, or stop so you sign?', format: 'text', values: ['type-full-name', 'ask'] },
  { path: 'policies.applyDespiteFailedScreener', ask: 'When a truthful answer fails a board\'s screener, "Apply anyway": ask each time, yes, or no?', format: 'text', values: ['ask', 'yes', 'no'] },
];

const byPath = p => QUESTIONS.find(q => q.path === p) || null;

module.exports = { QUESTIONS, byPath };
