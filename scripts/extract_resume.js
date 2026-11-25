/**
 * extract_resume.js — turn the applicant's resume PDF into resume_text.txt,
 * the plain-text ground truth the agent reads for experience, dates and wording.
 *
 *   node scripts/extract_resume.js [--applicant <id>] [file.pdf]
 *
 * File choice: the argument, else profile.resumeFile, else the only .pdf in the
 * applicant folder. A .txt/.md file is copied as-is. For .docx, export to PDF
 * first (Word: File > Save As > PDF).
 *
 * Always re-read the output: PDF text extraction can split words ("ef fi cient"),
 * merge columns, or drop bullets. Fix obvious extraction garble in the text file,
 * but never add facts that are not on the resume.
 */
const fs = require('fs');
const path = require('path');
const { getContext } = require('./lib/context');

const ctx = getContext();
const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');

function pickFile() {
  const arg = ctx.argv.find(a => !a.startsWith('--'));
  if (arg) return path.isAbsolute(arg) || fs.existsSync(arg) ? arg : path.join(ctx.paths.dir, arg);
  if (ctx.resumePath && fs.existsSync(ctx.resumePath)) return ctx.resumePath;
  const pdfs = fs.readdirSync(ctx.paths.dir).filter(f => /\.pdf$/i.test(f));
  if (pdfs.length === 1) return path.join(ctx.paths.dir, pdfs[0]);
  if (pdfs.length > 1) throw new Error(`Several PDFs in ${ctx.paths.dir} (${pdfs.join(', ')}). Pass one as an argument or set profile.resumeFile.`);
  throw new Error(`No resume found. Put the resume PDF in ${ctx.paths.dir} and run this again.`);
}

async function main() {
  const file = pickFile();
  if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
  let text;
  if (/\.(txt|md)$/i.test(file)) {
    text = fs.readFileSync(file, 'utf8');
  } else if (/\.pdf$/i.test(file)) {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: fs.readFileSync(file) });
    try { text = (await parser.getText()).text; } finally { await parser.destroy().catch(() => {}); }
  } else {
    throw new Error(`Unsupported resume type: ${path.extname(file)}. Export it to PDF first.`);
  }
  text = text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  fs.writeFileSync(ctx.paths.resumeText, text, 'utf8');
  out({
    ok: true, applicant: ctx.id, source: path.basename(file), wrote: ctx.paths.resumeText,
    chars: text.length, lines: text.split('\n').length,
    ...(text.trim().length < 200 ? { warning: 'Very little text came out. The PDF may be a scanned image; ask for a text-based PDF or type the resume into resume_text.txt.' } : {}),
    ...(ctx.profile.resumeFile !== path.basename(file) ? { reminder: `Set resumeFile: '${path.basename(file)}' in profile.js so uploads use this file.` } : {}),
  });
}

main().catch(e => { out({ ok: false, error: e.message }); process.exit(1); });
