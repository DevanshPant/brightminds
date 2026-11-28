/**
 * Tests for the rules that decide which reviews the site may show.
 *
 *   npm run test:reviews
 *
 * The behaviour of the strip itself (sliding, pausing on hover and touch,
 * opening the full text) is checked in a real browser against /dev/reviews;
 * these cover the logic underneath it, which has no browser to lean on.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_TEXT,
  MIN_REVIEWS_TO_SHOW,
  MIN_TEXT,
  SOURCES,
  SOURCE_LABELS,
  hasLongDash,
  isPublishable,
  listProblems,
  marqueeSeconds,
  publishable,
  reviewProblems,
} from '../src/lib/reviewRules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Built from char codes: this file must not contain a long dash either.
const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}\n      ${error.message.split('\n')[0]}`);
  }
};

const good = (over = {}) => ({
  id: 'r1',
  name: 'Test Person',
  role: 'Parent',
  source: 'ahilyanagar',
  rating: 5,
  text: 'This is a perfectly ordinary positive review written for the tests.',
  consent: true,
  from: 'test fixture',
  ...over,
});

console.log('\nWhat may be published');

await test('a complete positive review passes', () => {
  assert.deepEqual(reviewProblems(good()), []);
  assert.equal(isPublishable(good()), true);
});

await test('all three sources are accepted, and nothing else', () => {
  for (const source of SOURCES) assert.equal(isPublishable(good({ source })), true, source);
  assert.equal(isPublishable(good({ source: 'pune' })), false);
  assert.equal(isPublishable(good({ source: undefined })), false);
  assert.deepEqual([...SOURCES].sort(), ['ahilyanagar', 'karad', 'online']);
});

await test('every source has a label for the page', () => {
  for (const source of SOURCES) assert.ok(SOURCE_LABELS[source], source);
});

console.log('\nNo negative reviews');

await test('ratings of 1, 2 and 3 are rejected', () => {
  for (const rating of [1, 2, 3, 0, -1]) {
    assert.equal(isPublishable(good({ rating })), false, `rating ${rating}`);
  }
});

await test('ratings of 4 and 5 are accepted', () => {
  assert.equal(isPublishable(good({ rating: 4 })), true);
  assert.equal(isPublishable(good({ rating: 5 })), true);
});

await test('a rating that is not a whole number in range is rejected', () => {
  for (const rating of [4.5, 6, '5', null, undefined, NaN]) {
    assert.equal(isPublishable(good({ rating })), false, String(rating));
  }
});

console.log('\nNo long dashes anywhere');

await test('hasLongDash finds both the em dash and the en dash', () => {
  assert.equal(hasLongDash(`wait${EM}what`), true);
  assert.equal(hasLongDash(`2019${EN}2020`), true);
  assert.equal(hasLongDash('a plain - hyphen is fine'), false);
  assert.equal(hasLongDash('well-taught and well-paced'), false);
});

await test('a long dash in the text is rejected', () => {
  assert.equal(isPublishable(good({ text: `Great teachers ${EM} very supportive and kind to us.` })), false);
  assert.equal(isPublishable(good({ text: `Great teachers ${EN} very supportive and kind to us.` })), false);
});

await test('a long dash in the name or role is rejected', () => {
  assert.equal(isPublishable(good({ name: `Anita ${EM} Karad` })), false);
  assert.equal(isPublishable(good({ role: `Parent ${EN} Class 10` })), false);
});

await test('an ordinary hyphen in the text is fine', () => {
  assert.equal(isPublishable(good({ text: 'The one-to-one doubt sessions were really helpful for me.' })), true);
});

console.log('\nProvenance and consent');

await test('a review without recorded consent is rejected', () => {
  assert.equal(isPublishable(good({ consent: false })), false);
  assert.equal(isPublishable(good({ consent: undefined })), false);
  assert.equal(isPublishable(good({ consent: 'yes' })), false, 'must be exactly true');
});

await test('a review that does not say where it came from is rejected', () => {
  assert.equal(isPublishable(good({ from: '' })), false);
  assert.equal(isPublishable(good({ from: '   ' })), false);
  assert.equal(isPublishable(good({ from: undefined })), false);
});

await test('a review without a name or id is rejected', () => {
  assert.equal(isPublishable(good({ name: '' })), false);
  assert.equal(isPublishable(good({ id: '' })), false);
});

console.log('\nText length and content');

await test('text shorter than the minimum is rejected', () => {
  assert.equal(isPublishable(good({ text: 'x'.repeat(MIN_TEXT - 1) })), false);
  assert.equal(isPublishable(good({ text: 'x'.repeat(MIN_TEXT) })), true);
});

await test('text longer than the maximum is rejected', () => {
  assert.equal(isPublishable(good({ text: 'x'.repeat(MAX_TEXT + 1) })), false);
  assert.equal(isPublishable(good({ text: 'x'.repeat(MAX_TEXT) })), true);
});

await test('a review containing a link is rejected', () => {
  assert.equal(isPublishable(good({ text: 'Great classes, see https://spam.example for more info.' })), false);
  assert.equal(isPublishable(good({ text: 'Great classes, visit www.example.com for more info.' })), false);
});

await test('markup is not interpreted: it is kept as plain text', () => {
  // React renders strings as text, so this cannot inject anything; the rules
  // do not need to reject it, but it must survive untouched.
  const text = 'I loved the <b>maths</b> classes and the way they are taught here.';
  assert.deepEqual(reviewProblems(good({ text })), []);
});

await test('garbage input never throws', () => {
  for (const bad of [null, undefined, 42, 'text', [], {}]) {
    assert.ok(reviewProblems(bad).length > 0);
  }
});

console.log('\nChoosing what to show');

await test('publishable() keeps good reviews and drops bad ones, in order', () => {
  const list = [good({ id: 'a' }), good({ id: 'b', rating: 2 }), good({ id: 'c' }), good({ id: 'd', consent: false })];
  assert.deepEqual(publishable(list).map((r) => r.id), ['a', 'c']);
});

await test('duplicate ids are dropped, so a card cannot appear twice', () => {
  const list = [good({ id: 'a' }), good({ id: 'a', name: 'Someone Else' }), good({ id: 'b' })];
  assert.deepEqual(publishable(list).map((r) => r.id), ['a', 'b']);
});

await test('listProblems reports duplicates and bad entries by id', () => {
  const found = listProblems([good({ id: 'a' }), good({ id: 'a' }), good({ id: 'b', rating: 1 })]);
  assert.ok(found.some((f) => f.id === 'a' && /2 times/.test(f.problem)));
  assert.ok(found.some((f) => f.id === 'b' && /rating/.test(f.problem)));
});

await test('an empty or missing list is fine', () => {
  assert.deepEqual(publishable([]), []);
  assert.deepEqual(publishable(undefined), []);
  assert.deepEqual(listProblems([]), []);
});

await test('the section needs enough reviews to look right', () => {
  assert.ok(MIN_REVIEWS_TO_SHOW >= 6, 'a sparse strip looks worse than none');
});

console.log('\nSliding speed');

await test('a pass takes at least 30 seconds, so it is never frantic', () => {
  assert.ok(marqueeSeconds(1) >= 30);
  assert.ok(marqueeSeconds(6) >= 30);
});

await test('more reviews take longer, so the speed stays readable', () => {
  assert.ok(marqueeSeconds(50) > marqueeSeconds(10));
  assert.ok(marqueeSeconds(10) >= marqueeSeconds(6));
});

await test('50 reviews do not crawl at an unreasonable pace', () => {
  const seconds = marqueeSeconds(50);
  assert.ok(seconds >= 300 && seconds <= 600, `${seconds}s for 50 cards`);
});

console.log('\nThe data that will actually ship');

await test('src/data/reviews.json parses and every entry passes every rule', async () => {
  const data = JSON.parse(await readFile(path.join(root, 'src/data/reviews.json'), 'utf8'));
  assert.ok(Array.isArray(data));
  assert.deepEqual(listProblems(data), []);
});

await test('the shipped data contains no long dash even outside the checked fields', async () => {
  const raw = await readFile(path.join(root, 'src/data/reviews.json'), 'utf8');
  assert.equal(hasLongDash(raw), false);
});

await test('the review components and rules contain no long dash', async () => {
  for (const file of [
    'src/lib/reviewRules.js',
    'src/lib/reviewRules.d.ts',
    'src/components/ReviewsMarquee.tsx',
    'src/components/ReviewsSection.tsx',
    'src/dev/sampleReviews.ts',
    'src/dev/ReviewsPreview.tsx',
  ]) {
    const text = await readFile(path.join(root, file), 'utf8');
    assert.equal(hasLongDash(text), false, file);
  }
});

console.log(`\n${failed === 0 ? '✓' : '✗'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
