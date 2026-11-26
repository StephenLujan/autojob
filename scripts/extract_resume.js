/**
 * extract_resume.js — turn the applicant's resume into resume_raw.txt and
 * resume.md, the ground truth the agent reads for experience, dates and wording.
 *
 *   node scripts/extract_resume.js [--applicant <id>] [file.pdf] [--force]
 *   node scripts/extract_resume.js --check [--applicant <id>]
 *
 * File choice: the argument, else profile.resumeFile, else the only .pdf in the
 * applicant folder. A .txt/.md file is read as-is. For .docx, export to PDF
 * first (Word: File > Save As > PDF).
 *
 * Writes:
 *   resume_raw.txt  the text exactly as extracted (PDF page markers kept)
 *   resume.md       the same text cleaned up mechanically (scripts/lib/resume.js):
 *                   page markers and page numbers dropped, bullets as "- ",
 *                   two-column lines split, wrapped lines rejoined. The agent then
 *                   adds markdown headings (applicant-setup.md, A.3).
 *
 * Re-running on an unchanged resume leaves resume.md alone, since it holds the
 * agent's headings. A changed resume, or --force, rewrites resume.md and keeps
 * the previous one as resume.prev.md.
 *
 * --check compares the words of resume.md with resume_raw.txt and lists any
 * word added or dropped. Exit code 1 when they differ or resume.md has no
 * headings yet.
 */
const fs = require('fs');
const path = require('path');
const { getContext } = require('./lib/context');
const R = require('./lib/resume');
const ctx = getContext();
const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
const P = ctx.paths;
const rel = f => path.relative(process.cwd(), f) || f;
function pickFile() {
  const arg = ctx.argv.find(a => !a.startsWith('--'));
  if (arg) return path.isAbsolute(arg) || fs.existsSync(arg) ? arg : path.join(P.dir, arg);
  if (ctx.resumePath && fs.existsSync(ctx.resumePath)) return ctx.resumePath;
  const pdfs = fs.readdirSync(P.dir).filter(f => /\.pdf$/i.test(f));
  if (pdfs.length === 1) return path.join(P.dir, pdfs[0]);
  if (pdfs.length > 1) throw new Error(`Several PDFs in ${P.dir} (${pdfs.join(', ')}). Pass one as an argument or set profile.resumeFile.`);
  throw new Error(`No resume found. Put the resume PDF in ${P.dir} and run this again.`);
}
async function readResume(file) {
  if (/\.(txt|md)$/i.test(file)) return fs.readFileSync(file, 'utf8');
  if (/\.pdf$/i.test(file)) {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: fs.readFileSync(file) });
    // parseHyperlinks writes links as [text](url). The default page joiner keeps
    // "-- 1 of 2 --" markers, which lib/resume.js uses to find page edges.
    try { return (await parser.getText({ parseHyperlinks: true })).text; } finally { await parser.destroy().catch(() => {}); }
  }
  throw new Error(`Unsupported resume type: ${path.extname(file)}. Export it to PDF first.`);
}
function check() {
  for (const f of [P.resumeRaw, P.resumeMd]) {
    if (!fs.existsSync(f)) throw new Error(`${rel(f)} missing. Run: node scripts/extract_resume.js`);
  }
  const md = fs.readFileSync(P.resumeMd, 'utf8');
  const cmp = R.compareWords(fs.readFileSync(P.resumeRaw, 'utf8'), md);
  const headings = R.countHeadings(md);
  const ok = cmp.ok && headings > 0;
  out({
    ok, applicant: ctx.id, headings, added: cmp.added, removed: cmp.removed, joined: cmp.joined,
    ...(ok ? {} : { hint: [
      ...(cmp.added.length ? ['added: words in resume.md that are not on the resume. Remove them (line = line in resume.md).'] : []),
      ...(cmp.removed.length ? ['removed: resume words missing from resume.md. Put them back (line = line in resume_raw.txt).'] : []),
      ...(headings ? [] : ['resume.md has no headings yet. Structure it as in applicant-setup.md A.3.']),
    ] }),
  });
  if (!ok) process.exitCode = 1;
}
async function extract() {
  const file = pickFile();
  if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
  if ([P.resumeMd, P.resumeRaw, P.resumePrev].includes(path.resolve(file))) {
    throw new Error(`${path.basename(file)} is an output of this script. Pass the resume itself (the PDF).`);
  }
  let raw = await readResume(file);
  raw = raw.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim() + '\n';
  const notes = {};
  if (raw.trim().length < 200) notes.warning = 'Very little text came out. The PDF may be a scanned image; ask for a text-based PDF, or type the resume into resume.md and resume_raw.txt.';
  if (ctx.profile.resumeFile !== path.basename(file)) notes.reminder = `Set resumeFile: '${path.basename(file)}' in profile.js so uploads use this file.`;
  if (fs.existsSync(P.resumeLegacy)) notes.oldFile = 'resume_text.txt is from an older version of autojob and is no longer read. Delete it once resume.md passes --check.';
  const unchanged = fs.existsSync(P.resumeRaw) && fs.existsSync(P.resumeMd) && fs.readFileSync(P.resumeRaw, 'utf8') === raw;
  if (unchanged && !ctx.argv.includes('--force')) {
    out({ ok: true, applicant: ctx.id, source: path.basename(file), unchanged: true,
      message: 'The resume text is the same as last time, so resume.md was left as it is. Use --force to rebuild it from scratch.', ...notes });
    return;
  }
  let previous = null;
  if (fs.existsSync(P.resumeMd)) { fs.copyFileSync(P.resumeMd, P.resumePrev); previous = rel(P.resumePrev); }
  const md = R.cleanText(raw);
  fs.writeFileSync(P.resumeRaw, raw, 'utf8');
  fs.writeFileSync(P.resumeMd, md, 'utf8');
  out({
    ok: true, applicant: ctx.id, source: path.basename(file),
    wrote: [rel(P.resumeRaw), rel(P.resumeMd)], ...(previous ? { previous } : {}),
    chars: md.length, lines: md.split('\n').length,
    next: 'Read resume.md in full, fix leftover garble and add headings (applicant-setup.md A.3), then run: node scripts/extract_resume.js --check',
    ...notes,
  });
}
(ctx.argv.includes('--check') ? Promise.resolve().then(check) : extract())
  .catch(e => { out({ ok: false, error: e.message }); process.exit(1); });
