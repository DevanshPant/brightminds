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
  bylineFor,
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

console.log('\nImporting reviews people have sent');

const { parseCsv, rowToReview, mergeReviews, reviewId, normaliseSource } = await import('../src/lib/reviewImport.js');

const row = (over = {}) => ({
  name: 'Test Person', role: 'Parent', branch: 'Karad', rating: '5',
  review: 'A perfectly ordinary positive review written for the importer tests.',
  consent: 'yes', from: 'test fixture', ...over,
});

await test('a complete row becomes a review that passes every site rule', () => {
  const { review } = rowToReview(row());
  assert.ok(review);
  assert.deepEqual(reviewProblems(review), []);
  assert.equal(review.source, 'karad');
  assert.equal(review.consent, true);
});

await test('rows without consent are left out, with the reason', () => {
  for (const consent of ['', 'no', 'maybe']) {
    const r = rowToReview(row({ consent }));
    assert.equal(r.review, undefined, `consent "${consent}"`);
    assert.match(r.skipped, /consent/);
  }
});

await test('a rating below 4 is left out and says why', () => {
  for (const rating of ['1', '2', '3']) {
    const r = rowToReview(row({ rating }));
    assert.equal(r.review, undefined);
    assert.match(r.skipped, /below 4/);
  }
  assert.ok(rowToReview(row({ rating: '4' })).review);
  assert.ok(rowToReview(row({ rating: '5 stars' })).review, 'a rating written as "5 stars" still reads');
});

await test('a row with nothing saying where it came from is left out', () => {
  const r = rowToReview(row({ from: '' }));
  assert.equal(r.review, undefined);
  assert.match(r.skipped, /collected/);
  assert.ok(rowToReview(row({ from: '' }), { from: 'WhatsApp' }).review, 'a --from default is accepted');
});

await test('missing name, text or an unknown branch are each reported', () => {
  assert.match(rowToReview(row({ name: '' })).skipped, /name/);
  assert.match(rowToReview(row({ review: '' })).skipped, /text/);
  assert.match(rowToReview(row({ branch: 'Mars' })).skipped, /branch or course/);
});

await test('branches and courses are recognised however they are written', () => {
  assert.equal(normaliseSource('Ahilyanagar'), 'ahilyanagar');
  assert.equal(normaliseSource('Branch 1'), 'ahilyanagar');
  assert.equal(normaliseSource('KARAD branch'), 'karad');
  assert.equal(normaliseSource('Branch 2'), 'karad');
  assert.equal(normaliseSource('Online course'), 'online');
  assert.equal(normaliseSource('NDA Mission'), 'online');
  assert.equal(normaliseSource('somewhere else'), null);
});

await test('a long dash is swapped for a hyphen, and nothing else is changed', () => {
  const r = rowToReview(row({ review: `Great teachers ${EM} very supportive, and the notes ${EN} really clear.` }));
  assert.ok(r.review);
  assert.equal(hasLongDash(r.review.text), false);
  assert.match(r.review.text, /Great teachers - very supportive/);
  assert.deepEqual(r.fixed, ['replaced a long dash with a hyphen']);
});

await test('text is not otherwise reworded', () => {
  const original = 'Honestly the best decision we made for Rahul, the doubt sessions were brilliant!';
  assert.equal(rowToReview(row({ review: original })).review.text, original);
});

await test('the same review gets the same id, so importing twice adds nothing', () => {
  const a = rowToReview(row()).review;
  const b = rowToReview(row()).review;
  assert.equal(a.id, b.id);
  assert.equal(a.id, reviewId('Test Person', a.text));
  const first = mergeReviews([], [a]);
  const second = mergeReviews(first.merged, [b]);
  assert.equal(second.added.length, 0);
  assert.equal(second.duplicates.length, 1);
  assert.equal(second.merged.length, 1);
});

await test('different people saying the same words are kept apart', () => {
  assert.notEqual(rowToReview(row({ name: 'Asha' })).review.id, rowToReview(row({ name: 'Ravi' })).review.id);
});

await test('merging keeps what is already there, in order, and appends the new', () => {
  const existing = [rowToReview(row({ name: 'First' })).review];
  const { merged, added } = mergeReviews(existing, [rowToReview(row({ name: 'Second' })).review]);
  assert.deepEqual(merged.map((r) => r.name), ['First', 'Second']);
  assert.equal(added.length, 1);
});

await test('CSV: quoted commas, quotes and new lines inside a review survive', () => {
  const csv = 'name,branch,rating,review,consent,from\n'
    + '"Asha, K",Karad,5,"She said ""wonderful"", and\nmeant it.",yes,form\n';
  const [r] = parseCsv(csv);
  assert.equal(r.name, 'Asha, K');
  assert.equal(r.review, 'She said "wonderful", and\nmeant it.');
});

await test('CSV: Windows line endings, a byte order mark and blank lines are handled', () => {
  const csv = `${String.fromCharCode(0xfeff)}Name,Branch,Rating,Review,Consent,From\r\nAsha,Karad,5,Lovely classes for us all,yes,form\r\n\r\n`;
  const rows = parseCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Asha', 'headers are matched ignoring case');
});

await test('CSV: friendly column names are understood', () => {
  const [r] = parseCsv('Full Name,Centre,Stars,Feedback,Permission,Collected From\nAsha,Karad,5,A lovely place to learn and grow,yes,Google\n');
  const out = rowToReview(r);
  assert.ok(out.review, out.skipped);
  assert.equal(out.review.from, 'Google');
});

await test('an empty file or a header with no rows gives no rows', () => {
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('name,branch,rating,review,consent,from\n'), []);
});

await test('the shipped template has the columns and no invented rows', async () => {
  const text = await readFile(path.join(root, 'scripts/reviews-template.csv'), 'utf8');
  assert.deepEqual(parseCsv(text), [], 'the template must not contain example reviews');
  assert.match(text, /^name,role,branch,rating,review,consent,from/);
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

console.log('\nOnline reviews on the course pages');

await test('there are enough online reviews for the course page strip to appear', async () => {
  const data = JSON.parse(await readFile(path.join(root, 'src/data/reviews.json'), 'utf8'));
  const online = publishable(data).filter((review) => review.source === 'online');
  // Below this the strip hides itself, and a shared course link would show no reviews at all.
  assert.ok(online.length >= MIN_REVIEWS_TO_SHOW, `only ${online.length} online reviews`);
});

await test('the course page shows the online reviews only, not the branch ones', async () => {
  const page = await readFile(path.join(root, 'src/pages/CoursePage.tsx'), 'utf8');
  assert.match(page, /<ReviewsSection[^>]*only="online"/);
  assert.equal((page.match(/<ReviewsSection/g) || []).length, 1);
});

await test('the homepage still shows every review', async () => {
  const home = await readFile(path.join(root, 'src/pages/Index.tsx'), 'utf8');
  assert.match(home, /<ReviewsSection\s*\/>/);
});

await test('the section filters by source after the publishable rules, never instead of them', async () => {
  const section = await readFile(path.join(root, 'src/components/ReviewsSection.tsx'), 'utf8');
  assert.match(section, /publishable\(source\)\.filter\(/);
});

await test('the new block on the course page contains no long dash', async () => {
  const page = await readFile(path.join(root, 'src/pages/CoursePage.tsx'), 'utf8');
  // The page predates the reviews work; only the block added for it is held to this.
  const added = page.slice(page.indexOf('What online students say'), page.indexOf('{/* Outcomes */}'));
  assert.ok(added.length > 0);
  assert.equal(hasLongDash(added), false);
});

console.log('\nNo branch names on the page');

await test('a branch review shows who wrote it and nothing else', () => {
  assert.equal(bylineFor(good({ source: 'karad', role: 'Parent' })), 'Parent');
  assert.equal(bylineFor(good({ source: 'ahilyanagar', role: 'Student' })), 'Student');
  assert.equal(bylineFor(good({ source: 'karad', role: undefined })), '');
});

await test('an online review is still marked as an online course', () => {
  assert.equal(bylineFor(good({ source: 'online', role: 'Student' })), 'Student · Online Course');
  assert.match(bylineFor(good({ source: 'online', role: undefined })), /Online Course/);
});

await test('no line under any shipped review names a branch or a town', async () => {
  const data = JSON.parse(await readFile(path.join(root, 'src/data/reviews.json'), 'utf8'));
  const shown = publishable(data);
  assert.ok(shown.length >= 49, `only ${shown.length} reviews`);
  for (const review of shown) {
    assert.doesNotMatch(bylineFor(review), /ahilyanagar|karad|ahmednagar|branch/i, review.id);
  }
});

await test('the cards, the overlay and the section text never print a branch', async () => {
  for (const file of ['src/components/ReviewsMarquee.tsx', 'src/components/ReviewsSection.tsx']) {
    const text = await readFile(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /ahilyanagar|karad/i, file);
    // The old label lookup by source is the thing that printed the branch name.
    assert.doesNotMatch(text, /SOURCE_LABELS\[/, file);
    assert.doesNotMatch(text, /MapPin/, file);
  }
  const marquee = await readFile(path.join(root, 'src/components/ReviewsMarquee.tsx'), 'utf8');
  assert.equal((marquee.match(/bylineFor\(/g) || []).length, 2, 'card and overlay both use it');
});

await test('no published review text names a branch', async () => {
  const data = JSON.parse(await readFile(path.join(root, 'src/data/reviews.json'), 'utf8'));
  for (const review of data) {
    assert.doesNotMatch(review.text, /ahilyanagar|karad|ahmednagar|branch/i, review.id);
  }
});

console.log(`\n${failed === 0 ? '✓' : '✗'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
