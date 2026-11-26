const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../scripts/lib/resume');

// A long line, so the wrap heuristics treat the lines around it as full width.
const WIDE = 'Managed daily front of house operations including cash register activities and more';

test('bodyLines drops pdf-parse page markers and lone page numbers at page edges', () => {
  const raw = `Jane Doe\n${WIDE}\n-- 1 of 2 --\n\n2\nSecond page text\n-- 2 of 2 --\n`;
  assert.deepEqual(R.bodyLines(raw), ['Jane Doe', WIDE, 'Second page text']);
});

test('bodyLines keeps a number-only line when the text has no page markers', () => {
  assert.deepEqual(R.bodyLines('Floor\n2\n'), ['Floor', '2']);
});

test('cleanText turns bullet glyphs into markdown bullets', () => {
  assert.equal(R.cleanText('Skills\n● Cash handling\n• POS operation\n▪ Quick service\n'),
    'Skills\n- Cash handling\n- POS operation\n- Quick service\n');
});

test('cleanText handles a bullet glyph alone on its line', () => {
  assert.equal(R.cleanText('Skills\n●\nCash handling\n'), 'Skills\n- Cash handling\n');
});

test('cleanText splits two bullet columns and keeps other cells on one line', () => {
  assert.equal(R.cleanText('● A skill \t● B skill\nStarbucks\tJan 2026 - Mar 2026\n'),
    '- A skill\n- B skill\nStarbucks | Jan 2026 - Mar 2026\n');
});

test('cleanText rejoins lines that wrapped at the page edge', () => {
  const raw = [
    `● ${WIDE} via`,                        // ends with a connector word
    'Serilog.',
    `● ${WIDE},`,                           // ends with a comma
    'Opening procedures.',
    `● ${WIDE} for`,                        // next line starts lowercase
    'customers.',
    `● ${WIDE} multi-`,                     // hyphenated word
    'threaded.',
  ].join('\n');
  assert.equal(R.cleanText(raw), [
    `- ${WIDE} via Serilog.`,
    `- ${WIDE}, Opening procedures.`,
    `- ${WIDE} for customers.`,
    `- ${WIDE} multi-threaded.`,
  ].join('\n') + '\n');
});

test('cleanText rejoins a wrapped line across a page break', () => {
  const raw = `${WIDE}, Spring Security,\n-- 1 of 2 --\n\nSLF4J, AspectJ\n-- 2 of 2 --\n`;
  assert.equal(R.cleanText(raw), `${WIDE}, Spring Security, SLF4J, AspectJ\n`);
});

test('cleanText does not join a new entry onto the line above it', () => {
  const raw = [
    `● ${WIDE} and anonymize PHI`, // ends without punctuation, but the next line starts a new job
    'Inovalon - Medical informatics startup company',
    'Short heading',
    'lowercase line after a short line',
    `${WIDE},`,
    'jane@example.com',
  ].join('\n');
  assert.equal(R.cleanText(raw), [
    `- ${WIDE} and anonymize PHI`,
    'Inovalon - Medical informatics startup company',
    'Short heading',
    'lowercase line after a short line',
    `${WIDE},`,
    'jane@example.com',
  ].join('\n') + '\n');
});

test('cleanText fixes ligatures and keeps markdown input as it is', () => {
  assert.equal(R.cleanText('# Jane\n- e\uFB03cient\n'), '# Jane\n- efficient\n');
});

test('compareWords passes when only layout changed', () => {
  const raw = '● Barista\nJanuary 2026\nStarbucks - Barista\n-- 1 of 1 --\n';
  const md = '### Starbucks - Barista\nJanuary 2026\n- Barista\n';
  const r = R.compareWords(raw, md);
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('compareWords reports added and removed words with line numbers', () => {
  const raw = 'Shift Leader\nTrained new employees\n';
  const md = '# Shift Leader\nTrained twelve new employees\n';
  const r = R.compareWords('Barista\n' + raw, md);
  assert.equal(r.ok, false);
  assert.deepEqual(r.added, [{ word: 'twelve', count: 1, line: 2 }]);
  assert.deepEqual(r.removed, [{ word: 'barista', count: 1, line: 1 }]);
});

test('compareWords counts repeats, so a duplicated line is an addition', () => {
  const r = R.compareWords('- Cash handling\n', '- Cash handling\n- Cash handling\n');
  assert.deepEqual(r.added.map(x => [x.word, x.count]), [['cash', 1], ['handling', 1]]);
});

test('compareWords allows rejoining split words and splitting merged ones', () => {
  const r = R.compareWords('Very ef fi cient\nSoftwareEngineer\n', 'Very efficient\nSoftware Engineer\n');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.joined, ['ef fi cient -> efficient', 'softwareengineer -> software engineer']);
});

test('compareWords ignores page furniture and case', () => {
  const r = R.compareWords('PROFESSIONAL EXPERIENCE\n-- 1 of 2 --\n\n2\nMore\n-- 2 of 2 --\n', '## Professional Experience\nMore\n');
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('countHeadings counts markdown headings only', () => {
  assert.equal(R.countHeadings('# A\n## B\n#hashtag\nC\n'), 2);
});
