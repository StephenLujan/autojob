/**
 * AI-training gig screening filter: flags AI-training / data-annotation
 * contractor mills. Salaried ML engineering roles match nothing.
 * Denylist and strong mill phrases live in data/gig-companies.json (read on
 * first classify, not at require time). Only `options` (allowCompanies,
 * denyCompanies) is consulted; the profile is never read.
 *
 * Returns a Verdict { verdict: 'clear'|'flagged'|'unverified', evidence }.
 */
const GigData = require('../lib/gig-data');

const ID = 'ai-training-gig';

// Gig wording: AI training / annotation / evaluation work paid per task, project or item.
// compilePhrase only builds RegExps, so this does not read the data file.
const GIG_WORDING = [
  GigData.compilePhrase(
    '(ai training|data annotation|model evaluation|prompt writing)[\\s\\S]{0,60}per (task|project|item)', ID),
];

module.exports = {
  id: ID,
  name: 'AI-training gig screen',
  description: 'Flags AI-training/data-annotation contractor mills; leaves real ML engineering roles alone.',
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'ai-training-gig-wording'),
};
