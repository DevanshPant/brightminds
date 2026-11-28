import { createHash } from 'node:crypto';
import { SOURCES, hasLongDash } from './reviewRules.js';

/**
 * Turns a spreadsheet of reviews that real people have sent you into entries
 * for src/data/reviews.json.
 *
 * Nothing here writes a review. It reads rows somebody typed or pasted, drops
 * the ones that cannot be shown, tidies the punctuation, and reports exactly
 * what it did, so nothing is added or left out without you being told.
 *
 * Node only (it uses node:crypto), and not part of the website bundle.
 */

const BOM = String.fromCharCode(0xfeff);
const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);

/** Reads CSV text, including quoted fields that hold commas, quotes and new lines. */
export function parseCsv(input) {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }

    if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);

  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cells) =>
    Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? '').trim()])));
}

/** Column names people actually use, mapped to the one this code reads. */
const ALIASES = {
  name: ['name', 'full name', 'student name', 'reviewer'],
  role: ['role', 'who', 'relation', 'class', 'designation'],
  branch: ['branch', 'source', 'centre', 'center', 'course', 'where'],
  rating: ['rating', 'stars', 'score'],
  text: ['review', 'text', 'feedback', 'comment', 'message', 'testimonial'],
  consent: ['consent', 'permission', 'ok to publish', 'allowed'],
  from: ['from', 'collected from', 'via', 'origin'],
};

const pick = (row, key) => {
  for (const alias of ALIASES[key]) if (row[alias] !== undefined && row[alias] !== '') return row[alias];
  return '';
};

export function normaliseSource(value) {
  const v = String(value || '').toLowerCase();
  if (/ahilya|ahmednagar|nagar|branch\s*1|\b1\b/.test(v)) return 'ahilyanagar';
  if (/karad|branch\s*2|\b2\b/.test(v)) return 'karad';
  if (/online|course|nda|live/.test(v)) return 'online';
  return SOURCES.includes(v) ? v : null;
}

const yes = (value) => /^(y|yes|true|1|ok|okay|agreed|allowed|haan|ha)$/i.test(String(value || '').trim());

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reviewer';

/** Stable from the person and the words, so importing the same file twice adds nothing new. */
export const reviewId = (name, text) =>
  `${slug(name)}-${createHash('sha256').update(`${name}|${text}`).digest('hex').slice(0, 8)}`;

/**
 * One row to one review, or the reason it was left out.
 * @returns {{ review?: object, skipped?: string, fixed?: string[] }}
 */
export function rowToReview(row, defaults = {}) {
  const name = pick(row, 'name');
  const rawText = pick(row, 'text').replace(/\s+/g, ' ').trim();
  const branchCell = pick(row, 'branch');
  const source = normaliseSource(branchCell) || defaults.source || null;
  const ratingMatch = String(pick(row, 'rating')).match(/\d/);
  const rating = ratingMatch ? Number(ratingMatch[0]) : NaN;
  const from = pick(row, 'from') || defaults.from || '';

  if (!name) return { skipped: 'no name' };
  if (!rawText) return { skipped: 'no review text' };
  if (!source) return { skipped: `could not tell the branch or course from "${branchCell}"` };
  if (!Number.isInteger(rating)) return { skipped: 'no rating' };
  if (rating < 4) return { skipped: 'rating is below 4, which this strip does not show' };
  if (!yes(pick(row, 'consent'))) return { skipped: 'no consent recorded (the person has not said it may be shown)' };
  if (!from) return { skipped: 'nothing says where this was collected: add a "from" column or pass --from' };

  // Real people type long dashes. Swapping them for a plain hyphen changes the
  // punctuation and nothing else, and it is reported rather than done quietly.
  const fixed = [];
  let text = rawText;
  if (hasLongDash(text)) {
    text = text.split(EM).join(' - ').split(EN).join('-').replace(/\s+-\s+/g, ' - ').replace(/\s{2,}/g, ' ');
    fixed.push('replaced a long dash with a hyphen');
  }

  return {
    review: {
      id: reviewId(name, text),
      name,
      ...(pick(row, 'role') ? { role: pick(row, 'role') } : {}),
      source,
      rating,
      text,
      consent: true,
      from,
    },
    fixed,
  };
}

/** Adds the reviews that are not already there, in the order they arrived. */
export function mergeReviews(existing, incoming) {
  const have = new Set(existing.map((r) => r.id));
  const added = [];
  const duplicates = [];
  for (const review of incoming) {
    if (have.has(review.id)) { duplicates.push(review); continue; }
    have.add(review.id);
    added.push(review);
  }
  return { merged: [...existing, ...added], added, duplicates };
}
