const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../scripts/gen_agents_md');
const root = path.join(__dirname, '..');
test('AGENTS.md is current (run: node scripts/gen_agents_md.js)', () => {
  assert.ok(G.isCurrent());
});
test('every inclusion: auto steering file has a table row with an existing path', () => {
  const md = fs.readFileSync(G.OUT, 'utf8');
  const files = G.steeringFiles();
  assert.deepEqual(files.map(f => f.file), [
    'adding-a-job-board.md', 'applicant-setup.md', 'board-employer-feeds.md', 'board-indeed.md',
    'board-mwejobs.md', 'job-application.md', 'job-search.md',
  ]);
  for (const f of files) {
    assert.ok(md.includes(`| \`.kiro/steering/${f.file}\` |`), `missing row for ${f.file}`);
    assert.ok(fs.existsSync(path.join(root, '.kiro/steering', f.file)));
  }
});
test('front-matter parser reads name and description', () => {
  assert.deepEqual(G.parseFrontMatter('---\ninclusion: auto\nname: X\n---\n# t'), { inclusion: 'auto', name: 'X' });
});
test('core rules were reviewed against the current job-hunting.md', () => {
  assert.ok(G.entryReviewed(), `job-hunting.md changed; review CORE_RULES, then set REVIEWED_ENTRY_SHA256 to ${G.entryHash()}`);
});
