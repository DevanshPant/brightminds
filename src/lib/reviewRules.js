/**
 * What a review must satisfy before it may appear on the site.
 *
 * Plain JavaScript on purpose, so the same rules run in three places: the page
 * (which silently drops anything that fails), the build check
 * (npm run check:reviews, which fails loudly instead), and the tests. One copy
 * means they cannot disagree about what is publishable.
 *
 * Reviews are written by real students and parents, collected with their
 * permission, and added to src/data/reviews.json. Nothing here generates text.
 */

export const SOURCES = ['ahilyanagar', 'karad', 'online'];

export const SOURCE_LABELS = {
  ahilyanagar: 'Ahilyanagar Branch',
  karad: 'Karad Branch',
  online: 'Online Course',
};

/**
 * The line shown under a reviewer's name: who they are, and for an online review
 * that it was an online course. A review from one of the branches never says
 * which branch, so this is the only place the page gets its label from.
 */
export const bylineFor = (review) =>
  [review.role, review.source === 'online' ? SOURCE_LABELS.online : null]
    .filter(Boolean)
    .join(' · ');

export const MIN_TEXT = 20;
export const MAX_TEXT = 600;

/** Fewer than this and a sliding strip looks sparse, so the section stays hidden. */
export const MIN_REVIEWS_TO_SHOW = 6;

// Built from char codes so this file itself contains neither dash character.
const EM_DASH = String.fromCharCode(0x2014);
const EN_DASH = String.fromCharCode(0x2013);

export const hasLongDash = (text) => text.includes(EM_DASH) || text.includes(EN_DASH);

/** Every reason a review may not be published. Empty means it is fine. */
export function reviewProblems(review) {
  const problems = [];
  if (!review || typeof review !== 'object') return ['not an object'];

  const str = (v) => typeof v === 'string' && v.trim().length > 0;

  if (!str(review.id)) problems.push('missing id');
  if (!str(review.name)) problems.push('missing name');
  if (!SOURCES.includes(review.source)) {
    problems.push(`source must be one of ${SOURCES.join(', ')}`);
  }

  // Only positive reviews are shown on this strip. The site never shows an
  // average rating computed from it, because an average of a curated set would
  // overstate what the full set of reviews says.
  if (!Number.isInteger(review.rating) || review.rating < 4 || review.rating > 5) {
    problems.push('rating must be 4 or 5');
  }

  if (!str(review.text)) {
    problems.push('missing text');
  } else {
    const text = review.text.trim();
    if (text.length < MIN_TEXT) problems.push(`text is shorter than ${MIN_TEXT} characters`);
    if (text.length > MAX_TEXT) problems.push(`text is longer than ${MAX_TEXT} characters`);
    if (hasLongDash(text)) problems.push('text contains a long dash');
    if (/https?:\/\/|www\./i.test(text)) problems.push('text contains a link');
  }
  if (str(review.name) && hasLongDash(review.name)) problems.push('name contains a long dash');
  if (str(review.role) && hasLongDash(review.role)) problems.push('role contains a long dash');

  // Provenance. A review with nothing recording where it came from and that the
  // person agreed to it being shown is not one to publish.
  if (review.consent !== true) problems.push('consent must be true');
  if (!str(review.from)) problems.push('missing "from" (where this review was collected)');

  return problems;
}

export const isPublishable = (review) => reviewProblems(review).length === 0;

/** Publishable reviews only, with duplicate ids dropped. */
export function publishable(reviews) {
  const seen = new Set();
  const out = [];
  for (const review of reviews || []) {
    if (!isPublishable(review) || seen.has(review.id)) continue;
    seen.add(review.id);
    out.push(review);
  }
  return out;
}

/** Problems across a whole list, including duplicate ids, keyed by review id. */
export function listProblems(reviews) {
  const found = [];
  const ids = new Map();
  (reviews || []).forEach((review, index) => {
    const label = review?.id || `#${index + 1}`;
    for (const problem of reviewProblems(review)) found.push({ id: label, problem });
    if (review?.id) ids.set(review.id, (ids.get(review.id) || 0) + 1);
  });
  for (const [id, count] of ids) {
    if (count > 1) found.push({ id, problem: `id appears ${count} times` });
  }
  return found;
}

/**
 * Seconds for one full pass of the strip. Proportional to the number of cards,
 * so the speed stays readable whether there are 8 reviews or 80.
 */
export const marqueeSeconds = (count, secondsPerCard = 7) =>
  Math.max(30, Math.round(count * secondsPerCard));
