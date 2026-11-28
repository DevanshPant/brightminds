/**
 * Adds real reviews, sent to you by real people, to the site.
 *
 *   npm run import:reviews -- reviews.csv --from "WhatsApp messages"          check only
 *   npm run import:reviews -- reviews.csv --from "WhatsApp messages" --write  add them
 *
 * The file is a spreadsheet saved as CSV; scripts/reviews-template.csv shows the
 * columns. Every row needs a name, a rating of 4 or 5, a branch or course, the
 * review, and a yes in the consent column: the person agreeing to it being shown.
 *
 * A row that does not meet that is left out and the reason is printed, so you
 * always know what was added and what was not. Nothing is invented or reworded
 * apart from swapping long dashes for hyphens, which is also reported.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, rowToReview, mergeReviews } from '../src/lib/reviewImport.js';
import { MIN_REVIEWS_TO_SHOW, SOURCE_LABELS, SOURCES, listProblems, publishable } from '../src/lib/reviewRules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = '\x1b[32m', R = '\x1b[31m', Y = '\x1b[33m', D = '\x1b[2m', X = '\x1b[0m';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? null : process.argv[i + 1]; };
const file = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const WRITE = process.argv.includes('--write');
const from = arg('from') || '';

console.log('\nImport reviews\n');

if (!file) {
  console.log(`${R}Give the CSV file:${X}  npm run import:reviews -- reviews.csv --from "WhatsApp messages"`);
  console.log(`${D}The columns are in scripts/reviews-template.csv${X}\n`);
  process.exit(1);
}

const rows = parseCsv(await readFile(path.resolve(file), 'utf8'));
if (rows.length === 0) {
  console.log(`${R}No rows found in ${file}.${X} ${D}It needs a header row and at least one review.${X}\n`);
  process.exit(1);
}

const incoming = [];
const skipped = [];
let tidied = 0;

rows.forEach((row, i) => {
  const result = rowToReview(row, { from });
  const label = row.name || row['full name'] || `row ${i + 2}`;
  if (result.review) {
    incoming.push(result.review);
    if (result.fixed?.length) tidied += 1;
  } else {
    skipped.push({ label, reason: result.skipped });
  }
});

const dataPath = path.join(root, 'src/data/reviews.json');
const existing = JSON.parse(await readFile(dataPath, 'utf8'));
const { merged, added, duplicates } = mergeReviews(existing, incoming);

console.log(`${rows.length} row(s) read`);
console.log(`  ${G}${added.length} ready to add${X}`);
if (duplicates.length) console.log(`  ${D}${duplicates.length} already on the site, ignored${X}`);
if (tidied) console.log(`  ${D}${tidied} had a long dash swapped for a hyphen${X}`);
if (skipped.length) {
  console.log(`  ${Y}${skipped.length} left out:${X}`);
  for (const s of skipped) console.log(`    ${s.label}: ${s.reason}`);
}

const problems = listProblems(merged);
if (problems.length) {
  console.log(`\n${R}These would not pass the site rules, so nothing was written:${X}`);
  for (const p of problems) console.log(`  ${p.id}: ${p.problem}`);
  process.exit(1);
}

const live = publishable(merged);
console.log('\nAfter this, the site would show:');
for (const source of SOURCES) console.log(`  ${SOURCE_LABELS[source].padEnd(20)} ${live.filter((r) => r.source === source).length}`);
console.log(live.length >= MIN_REVIEWS_TO_SHOW
  ? `${G}The reviews section goes live with ${live.length} reviews.${X}`
  : `${Y}The section stays hidden until there are ${MIN_REVIEWS_TO_SHOW}; this gives ${live.length}.${X}`);

if (!WRITE) {
  console.log(`\n${Y}Check only, nothing written.${X} ${D}Add them with --write${X}\n`);
  process.exit(0);
}

await writeFile(dataPath, `${JSON.stringify(merged, null, 2)}\n`);
console.log(`\n${G}Added ${added.length} to src/data/reviews.json.${X} ${D}Run npm run check:reviews, then deploy.${X}\n`);
