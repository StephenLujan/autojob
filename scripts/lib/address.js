/**
 * Find a US street address ("123 Main St, City, ST 12345") in page text.
 * Shared by every board; a board can supply its own addressFromText() instead.
 */
function extractStreetAddress(text, cityHint) {
  if (!text) return null;
  // \b before the house number prevents grabbing a stray leading digit from an
  // adjacent token (e.g. a "3.4" rating), which produced "4 4515 Painters Mill Rd".
  const re = /\b\d{1,6}\s+[A-Za-z0-9.\-' ]+?(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Boulevard|Blvd|Lane|Ln|Way|Court|Ct|Circle|Cir|Place|Pl|Parkway|Pkwy|Highway|Hwy|Terrace|Ter|Pike|Square|Sq|Row)\b[A-Za-z0-9.\-',# ]*,\s*[A-Za-z .]+,\s*[A-Z]{2}\s*\d{5}/g;
  let matches = text.match(re);
  // Trim a stray leading digit group that slipped in before the real house number.
  if (matches) matches = matches.map(m => m.replace(/^\d+\s+(?=\d{1,6}\s)/, ''));
  if (!matches || !matches.length) return null;
  if (cityHint) {
    const hit = matches.find(m => m.toLowerCase().includes(cityHint.toLowerCase()));
    if (hit) return hit.replace(/\s+/g, ' ').trim();
  }
  return matches[0].replace(/\s+/g, ' ').trim();
}

module.exports = { extractStreetAddress };
