/**
 * What happens when a lot of people pay at once. Live project, throwaway data.
 *
 *   npm run test:scale
 *   npm run test:scale -- --n 60      more simultaneous buyers (default 30)
 *
 * Every purchase writes to one shared receipt counter, so a launch is exactly
 * the situation most likely to produce a duplicate or a failed receipt. This
 * fulfils N orders at the same instant, the way N webhooks arriving together
 * would, and checks:
 *
 *   1. every purchase succeeds
 *   2. every receipt number is different
 *   3. the counter moved by exactly N, with nothing skipped or repeated
 *   4. paying twice for one order (webhook and browser both arriving) still
 *      yields one enrolment and one receipt
 *   5. replaying the whole batch changes nothing
 *   6. all N students can then open their dashboard video list at once
 *
 * Moves no money and sends no email. The counter is put back only if it holds
 * exactly the value this test left it at; if a real purchase landed meanwhile
 * it is left alone and the test says so, because rewinding it then would issue
 * that student's receipt number a second time.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = '\x1b[32m', R = '\x1b[31m', Y = '\x1b[33m', D = '\x1b[2m', X = '\x1b[0m';

for (const raw of (await readFile(path.join(root, '.env'), 'utf8')).split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq === -1) continue;
  let v = line.slice(eq + 1).trim();
  if (v.length > 1 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) v = v.slice(1, -1);
  process.env[line.slice(0, eq).trim()] = v;
}

const N = Number(process.argv[process.argv.indexOf('--n') + 1]) || 30;
const NEW_LINK = 'https://chat.whatsapp.com/TEST-SCALE';
process.env.WHATSAPP_COMMUNITY_LINK_NDA_MISSION = NEW_LINK;

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed += 1; console.log(`  ${G}PASS${X} ${name}`); }
  else { failed += 1; console.log(`  ${R}FAIL${X} ${name}`); if (detail) console.log(`       ${D}${detail}${X}`); }
};

const { adminAuth, adminDb } = await import('../api/_lib/firebaseAdmin.js');
const { fulfillOrder } = await import('../api/_lib/fulfill.js');
const { COURSES } = await import('../api/_lib/courses.js');
const videosHandler = (await import('../api/course-videos.js')).default;
const auth = adminAuth();
const db = adminDb();
const COURSE = COURSES['nda-mission-4-months'];

const counterRef = db.collection('counters').doc('receipts');
const stamp = Date.now();
const ids = Array.from({ length: N }, (_, i) => `bm-scale-${stamp}-${i}`);
const orderOf = (uid) => `order_scale_${uid}`;
const cleanup = [];

const mockRes = () => ({
  statusCode: null, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  end() { return this; },
});

const ms = (n) => `${(n / 1000).toFixed(1)}s`;
let counterAfter = null;
let counterBeforeData = null;

console.log(`\nA launch rush: ${N} purchases at once\n`);

try {
  const counterBefore = await counterRef.get();
  counterBeforeData = counterBefore.exists ? counterBefore.data() : null;
  const seqBefore = Number(counterBeforeData?.seq || 0);
  const year = new Date().getFullYear();

  // ---- setup -----------------------------------------------------------------
  await Promise.all(ids.map((uid) => auth.createUser({ uid, email: `${uid}@example.com`, displayName: 'Scale Test' })));
  cleanup.push(() => auth.deleteUsers(ids).catch(() => {}));

  await Promise.all(ids.map((uid) =>
    db.collection('orders').doc(orderOf(uid)).set({
      razorpayOrderId: orderOf(uid), uid, email: `${uid}@example.com`, studentName: 'Scale Test',
      phone: '9999999999', courseId: COURSE.id, courseTitle: COURSE.title,
      amount: COURSE.price, currency: 'INR', status: 'created',
    })));
  cleanup.push(() => Promise.all(ids.flatMap((uid) => [
    db.collection('orders').doc(orderOf(uid)).delete().catch(() => {}),
    db.collection('enrollments').doc(orderOf(uid)).delete().catch(() => {}),
  ])));
  check(`${N} orders created`, true);

  // ---- 1-3. everyone pays at the same instant --------------------------------
  console.log('\nAll at once');
  const realKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = '';

  const started = Date.now();
  const settled = await Promise.allSettled(ids.map(async (uid) => {
    const t = Date.now();
    const out = await fulfillOrder({ orderId: orderOf(uid), paymentId: `pay_${uid}`, source: 'test' });
    return { uid, ms: Date.now() - t, enrollment: out.enrollment };
  }));
  const wallMs = Date.now() - started;
  process.env.RESEND_API_KEY = realKey;

  const ok = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const bad = settled.filter((r) => r.status === 'rejected');

  check(`all ${N} purchases succeed`, bad.length === 0,
        bad.slice(0, 3).map((b) => String(b.reason?.message || b.reason).slice(0, 140)).join(' | '));

  const receipts = ok.map((r) => r.enrollment.receiptNo);
  const unique = new Set(receipts);
  check('every receipt number is different', unique.size === receipts.length,
        `${receipts.length - unique.size} duplicate(s)`);
  check('every receipt number has the right shape',
        receipts.every((r) => new RegExp(`^BM-${year}-\\d{4}$`).test(r)), receipts.slice(0, 3).join(', '));

  const numbers = receipts.map((r) => Number(r.split('-')[2])).sort((a, b) => a - b);
  const contiguous = numbers.length > 0 && numbers.every((n, i) => n === numbers[0] + i);
  check('no receipt number is skipped', contiguous, `${numbers.join(',')}`);
  check('they follow on from the real ones', numbers[0] === seqBefore + 1,
        `first was ${numbers[0]}, expected ${seqBefore + 1}`);

  const counterNow = await counterRef.get();
  counterAfter = counterNow.exists ? counterNow.data() : null;
  check(`the counter moved by exactly ${N}`, Number(counterAfter?.seq) === seqBefore + N,
        `${seqBefore} -> ${counterAfter?.seq}`);

  const slowest = Math.max(0, ...ok.map((r) => r.ms));
  console.log(`  ${D}wall time ${ms(wallMs)}, slowest single purchase ${ms(slowest)}${X}`);
  check('the slowest purchase is well inside the 30 second function limit', slowest < 20000, ms(slowest));

  const stored = await Promise.all(ids.map((uid) => db.collection('enrollments').doc(orderOf(uid)).get()));
  check('every enrolment was written', stored.every((d) => d.exists));
  check('every one is marked paid', stored.every((d) => d.data()?.status === 'paid'));
  check('every one carries the new course community link', stored.every((d) => d.data()?.whatsappLink === NEW_LINK));
  check('every one is in the new course', stored.every((d) => d.data()?.courseId === COURSE.id));

  // ---- 4. webhook and browser both arrive for one order ----------------------
  console.log('\nThe same payment arriving twice');
  const doubles = ids.slice(0, 5);
  const orderForDouble = [];
  for (const uid of doubles) {
    const id = `order_scale_dbl_${uid}`;
    await db.collection('orders').doc(id).set({
      razorpayOrderId: id, uid, email: `${uid}@example.com`, studentName: 'Scale Test', phone: '9999999999',
      courseId: COURSE.id, courseTitle: COURSE.title, amount: COURSE.price, currency: 'INR', status: 'created',
    });
    cleanup.push(() => db.collection('orders').doc(id).delete().catch(() => {}));
    cleanup.push(() => db.collection('enrollments').doc(id).delete().catch(() => {}));
    orderForDouble.push(id);
  }
  const before4 = Number((await counterRef.get()).data().seq);
  process.env.RESEND_API_KEY = '';
  const racing = await Promise.allSettled(orderForDouble.flatMap((id, i) => [
    fulfillOrder({ orderId: id, paymentId: `pay_dbl_${i}`, source: 'checkout' }),
    fulfillOrder({ orderId: id, paymentId: `pay_dbl_${i}`, source: 'webhook' }),
  ]));
  process.env.RESEND_API_KEY = realKey;
  const after4 = Number((await counterRef.get()).data().seq);

  check('both arrivals complete without an error', racing.every((r) => r.status === 'fulfilled'),
        racing.filter((r) => r.status === 'rejected').map((r) => r.reason?.message).join(' | '));
  const dblDocs = await Promise.all(orderForDouble.map((id) => db.collection('enrollments').doc(id).get()));
  check('each order produced exactly one enrolment', dblDocs.every((d) => d.exists));
  check('and consumed exactly one receipt number', after4 - before4 === doubles.length,
        `counter moved ${after4 - before4}, expected ${doubles.length}`);
  const dblNumbers = racing.map((r) => r.value?.enrollment?.receiptNo).filter(Boolean);
  const perOrder = orderForDouble.map((_, i) => new Set([dblNumbers[i * 2], dblNumbers[i * 2 + 1]]).size);
  check('both arrivals report the same receipt number', perOrder.every((n) => n === 1), perOrder.join(','));

  // ---- 5. replaying everything ----------------------------------------------
  console.log('\nReplaying the whole batch');
  const before5 = Number((await counterRef.get()).data().seq);
  process.env.RESEND_API_KEY = '';
  const replay = await Promise.allSettled(ids.map((uid) =>
    fulfillOrder({ orderId: orderOf(uid), paymentId: `pay_${uid}`, source: 'webhook' })));
  process.env.RESEND_API_KEY = realKey;
  const after5 = Number((await counterRef.get()).data().seq);
  check('a replay raises no errors', replay.every((r) => r.status === 'fulfilled'));
  check('a replay consumes no receipt numbers', after5 === before5, `${before5} -> ${after5}`);
  const sameReceipts = replay.every((r, i) => r.value?.enrollment?.receiptNo === ok.find((o) => o.uid === ids[i])?.enrollment.receiptNo);
  check('every replay returns the original receipt number', sameReceipts);

  // ---- 6. all of them open their dashboard together --------------------------
  console.log('\nEveryone opens their videos at once');
  const callAs = async (uid) => {
    const token = await auth.createCustomToken(uid);
    const signIn = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, returnSecureToken: true }) },
    ).then((r) => r.json());
    const res = mockRes();
    const t = Date.now();
    await videosHandler({ method: 'POST', headers: { authorization: `Bearer ${signIn.idToken}` }, body: {} }, res);
    return { res, ms: Date.now() - t };
  };
  const t0 = Date.now();
  const dashboards = await Promise.all(ids.map(callAs));
  console.log(`  ${D}${N} dashboards in ${ms(Date.now() - t0)}, slowest ${ms(Math.max(...dashboards.map((d) => d.ms)))}${X}`);

  check('every student is recognised as enrolled', dashboards.every((d) => d.res.body?.hasAccess === true),
        `${dashboards.filter((d) => d.res.body?.hasAccess !== true).length} were not`);
  check('every response carries the library or a polite message',
        dashboards.every((d) => Array.isArray(d.res.body?.subjects) || d.res.body?.libraryError));
  const libs = new Set(dashboards.map((d) => (d.res.body?.subjects || []).map((s) => s.videos.length).join('/')));
  check('they all see the same library', libs.size === 1, [...libs].join(' | '));
  check('none of them were handed a Drive link',
        dashboards.every((d) => !JSON.stringify(d.res.body).includes('drive.google.com')));
} catch (error) {
  failed += 1;
  console.log(`\n  ${R}ERROR${X} ${error.message}`);
  console.log(error.stack);
} finally {
  for (const fn of cleanup.reverse()) await fn();

  // Rewind the counter ONLY if nobody else has used it since this test did.
  // A real purchase in the gap would otherwise be issued a repeated number.
  const now = await counterRef.get();
  const expected = (counterBeforeData ? Number(counterBeforeData.seq) : 0) + N + 5;
  if (counterBeforeData && now.exists && Number(now.data().seq) === expected) {
    await counterRef.set(counterBeforeData);
    console.log(`\n${D}cleaned up and restored the receipt counter to ${counterBeforeData.seq}${X}`);
  } else if (counterBeforeData && now.exists) {
    console.log(`\n${Y}Counter NOT rewound:${X} it reads ${now.data().seq}, not the ${expected} this test left, so a real`);
    console.log(`${Y}purchase probably landed during the run. Left alone on purpose.${X}`);
    console.log(`${D}The throwaway receipt numbers up to ${expected} are simply unused.${X}`);
  } else {
    console.log(`\n${D}cleaned up${X}`);
  }
}

console.log('');
console.log(failed === 0 ? `${G}All ${passed} checks passed.${X}\n` : `${R}${passed} passed, ${failed} failed.${X}\n`);
process.exit(failed === 0 ? 0 : 1);
