/**
 * Checks the reviews that will be shown on the site.
 *
 *   npm run check:reviews              checks src/data/reviews.json
 *   node scripts/check-reviews.mjs --bundle   also checks the production build
 *
 * Fails on anything the site would otherwise have to quietly drop: a missing
 * name, a rating below 4, no recorded consent, a long dash, a duplicate id. It
 * is part of npm run verify, so a bad entry is caught before it can ship.
 *
 * With --bundle it also confirms the layout-test placeholder text from the dev
 * preview did not end up in dist/. Run it after npm run build.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MIN_REVIEWS_TO_SHOW,
  SOURCE_LABELS,
  SOURCES,
  listProblems,
  publishable,
} from '../src/lib/reviewRules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = '\x1b[32m', R = '\x1b[31m', Y = '\x1b[33m', D = '\x1b[2m', X = '\x1b[0m';

let failed = false;

const reviews = JSON.parse(await readFile(path.join(root, 'src/data/reviews.json'), 'utf8'));

if (!Array.isArray(reviews)) {
  console.log(`${R}src/data/reviews.json must be a list.${X}`);
  process.exit(1);
}

const problems = listProblems(reviews);
const shown = publishable(reviews);

if (problems.length > 0) {
  failed = true;
  console.log(`${R}${problems.length} problem(s) in src/data/reviews.json:${X}`);
  for (const { id, problem } of problems) console.log(`  ${id}: ${problem}`);
} else if (reviews.length === 0) {
  console.log(`${Y}No reviews yet.${X} ${D}The reviews section stays hidden until there are ${MIN_REVIEWS_TO_SHOW}.${X}`);
} else {
  console.log(`${G}${reviews.length} review(s) pass every rule.${X}`);
  for (const source of SOURCES) {
    const n = shown.filter((r) => r.source === source).length;
    console.log(`  ${SOURCE_LABELS[source].padEnd(20)} ${n}`);
  }
  if (shown.length < MIN_REVIEWS_TO_SHOW) {
    console.log(`${Y}Hidden on the site:${X} ${D}needs ${MIN_REVIEWS_TO_SHOW}, has ${shown.length}.${X}`);
  } else {
    console.log(`${D}Section is live with ${shown.length} reviews.${X}`);
  }
}

// ---- production bundle -------------------------------------------------------
if (process.argv.includes('--bundle')) {
  const marker = 'LAYOUT-SAMPLE-NOT-A-REVIEW';
  const dist = path.join(root, 'dist');

  const walk = async (dir) => {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walk(full)));
      else if (/\.(js|css|html)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  let leaked = [];
  try {
    for (const file of await walk(dist)) {
      const text = await readFile(file, 'utf8');
      if (text.includes(marker) || text.includes('/dev/reviews')) leaked.push(path.relative(root, file));
    }
    if (leaked.length > 0) {
      failed = true;
      console.log(`${R}Layout-test placeholder text is in the production build:${X} ${leaked.join(', ')}`);
    } else {
      console.log(`${G}Production build is free of the dev preview and its placeholder text.${X}`);
    }
  } catch (error) {
    failed = true;
    console.log(`${R}Could not read dist/ - run npm run build first.${X} ${D}${error.message}${X}`);
  }
}

process.exit(failed ? 1 : 0);
