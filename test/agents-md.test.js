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
// Every steering file is either auto (listed in AGENTS.md) or manual. Nothing is "always":
// the core rules load once, from AGENTS.md (recommendation 3.1).
const STEERING = path.join(root, '.kiro/steering');
const steeringText = f => fs.readFileSync(path.join(STEERING, f), 'utf8');
const allSteering = () => fs.readdirSync(STEERING).filter(f => f.endsWith('.md')).sort();
test('every steering file is inclusion: auto or manual', () => {
  for (const f of allSteering()) {
    assert.ok(['auto', 'manual'].includes(G.parseFrontMatter(steeringText(f)).inclusion), `${f}: inclusion must be auto or manual`);
  }
});
test('every inclusion: manual steering file is reachable from AGENTS.md', () => {
  const md = fs.readFileSync(G.OUT, 'utf8');
  const files = allSteering();
  const manual = files.filter(f => G.parseFrontMatter(steeringText(f)).inclusion === 'manual');
  assert.ok(manual.includes('job-hunting.md'));
  // Directly: its own path in AGENTS.md (the job-hunting line), or a generic ats-/filter-/board- row.
  const direct = f => {
    if (md.includes(`\`.kiro/steering/${f}\``)) return true;
    const g = /^(ats|filter|board)-[a-z0-9-]+\.md$/.exec(f);
    return Boolean(g) && md.includes(`| \`.kiro/steering/${g[1]}-<id>.md\` |`);
  };
  const reached = new Set(files.filter(f => !manual.includes(f) || direct(f)));
  // Then: named by a steering file that is itself reachable.
  for (let grew = true; grew;) {
    grew = false;
    for (const f of manual) {
      if (!reached.has(f) && [...reached].some(r => steeringText(r).includes(f))) { reached.add(f); grew = true; }
    }
  }
  for (const f of manual) assert.ok(reached.has(f), `${f} is inclusion: manual but nothing in AGENTS.md or a reachable steering file points to it`);
});
