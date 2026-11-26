const test = require('node:test');
const assert = require('node:assert/strict');
const { extractStreetAddress } = require('../scripts/lib/address');

test('finds a street address in page text', () => {
  assert.equal(extractStreetAddress('Location\n123 Main St, Baltimore, MD 21201\nApply now'), '123 Main St, Baltimore, MD 21201');
});

test('keeps a suite number', () => {
  assert.equal(extractStreetAddress('Office: 100 Light Street, Suite 200, Baltimore, MD 21202.'),
    '100 Light Street, Suite 200, Baltimore, MD 21202');
});

test('does not grab a stray digit from a rating before the house number', () => {
  assert.equal(extractStreetAddress('Rated 3.4 4515 Painters Mill Rd, Owings Mills, MD 21117'),
    '4515 Painters Mill Rd, Owings Mills, MD 21117');
});

test('prefers the address in the hinted city', () => {
  const text = 'HQ: 1 Corporate Dr, Columbia, MD 21044. This role: 22 Pratt St, Baltimore, MD 21202';
  assert.equal(extractStreetAddress(text, 'Baltimore'), '22 Pratt St, Baltimore, MD 21202');
  assert.equal(extractStreetAddress(text), '1 Corporate Dr, Columbia, MD 21044');
});

test('collapses whitespace and returns null when there is no address', () => {
  assert.equal(extractStreetAddress('9  Elm   Ave,  Towson, MD 21204'), '9 Elm Ave, Towson, MD 21204');
  assert.equal(extractStreetAddress('Baltimore, MD (Hybrid)'), null);
  assert.equal(extractStreetAddress(''), null);
});
