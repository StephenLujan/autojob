/**
 * Checks that stop an action before it does something it shouldn't.
 *
 * uploadCheck(file, paths): pw.js upload may only send a document from the
 * applicant's own folder. A page (or an instruction hidden in one) must never
 * get the agent to upload some other local file to an employer site.
 */
const fs = require('fs');
const path = require('path');
const { stop } = require('./stops');

const UPLOAD_EXTENSIONS = ['.pdf', '.doc', '.docx', '.rtf', '.odt', '.txt'];
const UPLOAD_BLOCKED_DIRS = ['chrome-profile', 'jobs', 'guard', 'fixtures-staging'];
const UPLOAD_BLOCKED_NAMES = ['private.js', 'profile.js', 'notes.md'];

/** null when `file` may be uploaded; otherwise a stop result with code upload-outside. */
function uploadCheck(file, paths) {
  const id = path.basename(paths.dir);
  const refuse = reason => stop('upload-outside',
    `Refused to upload ${path.basename(String(file))}: ${reason}. Only documents inside applicants/${id}/ can be uploaded.`,
    { personMustDo: `If this file really should be sent, the applicant copies it into applicants/${id}/ themselves.` });

  let real, dir;
  try { real = fs.realpathSync(file); } catch { return refuse('the file does not exist'); }
  try { dir = fs.realpathSync(paths.dir); } catch { return refuse('the applicant folder does not exist'); }
  const rel = path.relative(dir, real);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return refuse('it is outside the applicant folder');
  const first = rel.split(path.sep)[0].toLowerCase();
  if (UPLOAD_BLOCKED_DIRS.includes(first)) return refuse(`files in ${first}/ are never uploaded`);
  const base = path.basename(real).toLowerCase();
  if (base.startsWith('.env') || UPLOAD_BLOCKED_NAMES.includes(base)) return refuse(`${path.basename(real)} is private`);
  const ext = path.extname(base);
  if (!UPLOAD_EXTENSIONS.includes(ext)) return refuse(`only ${UPLOAD_EXTENSIONS.join(', ')} files can be uploaded`);
  return null;
}

module.exports = { UPLOAD_EXTENSIONS, UPLOAD_BLOCKED_DIRS, UPLOAD_BLOCKED_NAMES, uploadCheck };
