/**
 * Live tests for running two courses side by side.
 *
 *   npm run test:launch
 *
 * Runs against the LIVE project with throwaway students, and cleans up after
 * itself. It moves no money and sends no email: Razorpay is never called (the
 * seat-cap refusal happens before it), and the email key is blanked while
 * fulfilment runs.
 *
 * What it proves:
 *   1. the public stats API reveals nothing but whether a batch is full
 *   2. a full batch refuses payment, and creates no order when it does
 *   3. each course's student gets that course's WhatsApp link, never the other's
 *   4. the Excel report gets a tab per course, with each student in the right one
 *   5. the production bundle does not contain a seat cap
 *
 * The receipt counter is restored to exactly what it was. Real receipts are
 * numbered from it, so a test that left it reset would issue a paying student a
 * number that already exists.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = '\x1b[32m', R = '\x1b[31m', D = '\x1b[2m', X = '\x1b[0m';

for (const raw of (await readFile(path.join(root, '.env'), 'utf8')).split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq === -1) continue;
  let v = line.slice(eq + 1).trim();
  if (v.length > 1 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) v = v.slice(1, -1);
  process.env[line.slice(0, eq).trim()] = v;
}

// Known values, so the assertions do not depend on what is in .env.
const OLD_LINK = 'https://chat.whatsapp.com/TEST-OLD-COURSE';
const NEW_LINK = 'https://chat.whatsapp.com/TEST-NEW-COURSE';
process.env.WHATSAPP_COMMUNITY_LINK = OLD_LINK;
process.env.WHATSAPP_COMMUNITY_LINK_NDA_MISSION = NEW_LINK;

const API_KEY = process.env.VITE_FIREBASE_API_KEY;
const NEW_ID = 'nda-mission-4-months';
const OLD_ID = 'nda-1-april-2027';

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed += 1; console.log(`  ${G}PASS${X} ${name}`); }
  else { failed += 1; console.log(`  ${R}FAIL${X} ${name}`); if (detail) console.log(`       ${D}${detail}${X}`); }
};

const { adminAuth, adminDb } = await import('../api/_lib/firebaseAdmin.js');
const { COURSES } = await import('../api/_lib/courses.js');
const statsHandler = (await import('../api/course-stats.js')).default;
const createOrder = (await import('../api/create-order.js')).default;
const { fulfillOrder } = await import('../api/_lib/fulfill.js');
const { buildEnrolmentWorkbook } = await import('../api/_lib/workbook.js');
const auth = adminAuth();
const db = adminDb();

const counterRef = db.collection('counters').doc('receipts');
const counterBefore = await counterRef.get();

const mockRes = () => ({
  statusCode: null, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  end() { return this; },
});

const callAs = async (uid, handler, body) => {
  const token = await auth.createCustomToken(uid);
  const signIn = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${API_KEY}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, returnSecureToken: true }) },
  ).then((r) => r.json());
  const res = mockRes();
  await handler({ method: 'POST', headers: { authorization: `Bearer ${signIn.idToken}` }, body }, res);
  return res;
};

const stamp = Date.now();
const A = `bm-launch-a-${stamp}`; // buys the new course
const B = `bm-launch-b-${stamp}`; // buys the old course
const C = `bm-launch-c-${stamp}`; // tries to buy a full batch
const FILLER = `bm-launch-fill-${stamp}`;
const cleanup = [];
const originalCap = COURSES[NEW_ID].seatCap;

console.log('\nTwo courses, live test\n');

try {
  for (const uid of [A, B, C]) {
    await auth.createUser({ uid, email: `${uid}@example.com`, displayName: `Launch ${uid.slice(10, 11)}` });
    cleanup.push(() => auth.deleteUser(uid).catch(() => {}));
  }

  // ---- 1. public stats reveal nothing but "full" -----------------------------
  console.log('1. Public course numbers');
  const stats = mockRes();
  await statsHandler({ method: 'GET', headers: {}, query: {} }, stats);
  const courses = stats.body?.courses || {};
  const wire = JSON.stringify(stats.body);

  check('the API answers', stats.statusCode === 200);
  check('every course is listed', Object.keys(courses).sort().join() === Object.keys(COURSES).sort().join());
  check('each course carries only a "full" flag',
        Object.values(courses).every((c) => Object.keys(c).join() === 'full'),
        wire);
  check('"full" is a plain boolean', Object.values(courses).every((c) => typeof c.full === 'boolean'));
  check('no enrolment count in the response', !/enrolled|count|recent|joined/i.test(wire), wire);
  check('no seat cap or seats-left in the response', !/seatCap|seatsLeft|seats/i.test(wire), wire);
  check('the cap number itself is not in the response',
        !wire.includes(String(originalCap)) || originalCap < 10, 'the cap value appears in the payload');
  check('a batch with room reads as not full', courses[NEW_ID]?.full === false);

  // ---- 2. a full batch refuses payment ---------------------------------------
  console.log('\n2. A full batch');
  // One real paid enrolment, and the cap lowered to 1 for the length of the
  // test, so the batch is genuinely full without needing 60 students.
  await db.collection('enrollments').doc(FILLER).set({
    enrollmentId: FILLER, uid: FILLER, email: `${FILLER}@example.com`, courseId: NEW_ID,
    courseTitle: COURSES[NEW_ID].title, amount: 499, status: 'paid',
    paidAt: new Date().toISOString(), receiptNo: 'BM-TEST-FILL',
  });
  cleanup.push(() => db.collection('enrollments').doc(FILLER).delete().catch(() => {}));

  COURSES[NEW_ID].seatCap = 1;

  const full = mockRes();
  await statsHandler({ method: 'GET', headers: {}, query: {} }, full);
  check('the stats API now reports the batch as full', full.body?.courses?.[NEW_ID]?.full === true);
  check('and still reveals nothing else', Object.keys(full.body?.courses?.[NEW_ID] || {}).join() === 'full');

  const before = (await db.collection('orders').where('uid', '==', C).get()).size;
  const refused = await callAs(C, createOrder, { courseId: NEW_ID });
  const after = (await db.collection('orders').where('uid', '==', C).get()).size;

  check('checkout is refused with 409', refused.statusCode === 409, `got ${refused.statusCode}`);
  check('the refusal says the batch is full', refused.body?.batchFull === true, JSON.stringify(refused.body));
  check('the message is one a student can act on', /full/i.test(refused.body?.error || ''));
  check('no payment order was created for them', after === before, `${before} -> ${after}`);
  check('the refusal never reaches Razorpay', !refused.body?.orderId && !refused.body?.keyId);

  COURSES[NEW_ID].seatCap = originalCap;
  const open = mockRes();
  await statsHandler({ method: 'GET', headers: {}, query: {} }, open);
  check('with the real cap restored it reads as not full again', open.body?.courses?.[NEW_ID]?.full === false);

  // ---- 3. each course's student gets that course's link ----------------------
  console.log('\n3. The right WhatsApp community for each course');
  const makeOrder = async (uid, course) => {
    const id = `order_launch_${uid}`;
    await db.collection('orders').doc(id).set({
      razorpayOrderId: id, uid, email: `${uid}@example.com`, studentName: `Launch ${uid.slice(10, 11)}`,
      phone: '9999999999', courseId: course.id, courseTitle: course.title,
      amount: course.price, currency: 'INR', status: 'created',
    });
    cleanup.push(() => db.collection('orders').doc(id).delete().catch(() => {}));
    cleanup.push(() => db.collection('enrollments').doc(id).delete().catch(() => {}));
    return id;
  };

  const orderA = await makeOrder(A, COURSES[NEW_ID]);
  const orderB = await makeOrder(B, COURSES[OLD_ID]);

  // No email is sent: the key is blanked for the duration of fulfilment.
  const realKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = '';
  await fulfillOrder({ orderId: orderA, paymentId: 'pay_launch_a', source: 'test' });
  await fulfillOrder({ orderId: orderB, paymentId: 'pay_launch_b', source: 'test' });
  process.env.RESEND_API_KEY = realKey;

  const enrolA = (await db.collection('enrollments').doc(orderA).get()).data();
  const enrolB = (await db.collection('enrollments').doc(orderB).get()).data();

  check('the new course student is enrolled in the new course', enrolA?.courseId === NEW_ID);
  check('the old course student is enrolled in the old course', enrolB?.courseId === OLD_ID);
  check('the new course student gets the NEW community link', enrolA?.whatsappLink === NEW_LINK, enrolA?.whatsappLink);
  check('the old course student gets the OLD community link', enrolB?.whatsappLink === OLD_LINK, enrolB?.whatsappLink);
  check('the new course student is NOT given the old link', enrolA?.whatsappLink !== OLD_LINK);
  check('the old course student is NOT given the new link', enrolB?.whatsappLink !== NEW_LINK);
  check('receipt numbers are unique', enrolA?.receiptNo && enrolB?.receiptNo && enrolA.receiptNo !== enrolB.receiptNo);

  // With the new course's link missing, the student gets none, not the old one.
  const missing = `bm-launch-m-${stamp}`;
  await auth.createUser({ uid: missing, email: `${missing}@example.com` });
  cleanup.push(() => auth.deleteUser(missing).catch(() => {}));
  const orderM = await makeOrder(missing, COURSES[NEW_ID]);
  delete process.env.WHATSAPP_COMMUNITY_LINK_NDA_MISSION;
  process.env.RESEND_API_KEY = '';
  await fulfillOrder({ orderId: orderM, paymentId: 'pay_launch_m', source: 'test' });
  process.env.RESEND_API_KEY = realKey;
  process.env.WHATSAPP_COMMUNITY_LINK_NDA_MISSION = NEW_LINK;
  const enrolM = (await db.collection('enrollments').doc(orderM).get()).data();
  check('with the new link unset the student gets none',
        !enrolM?.whatsappLink, `got ${enrolM?.whatsappLink}`);
  check('and is never put in the old course group instead', enrolM?.whatsappLink !== OLD_LINK,
        'WRONG GROUP: a student would join a community they did not pay for');

  // ---- 4. the spreadsheet ----------------------------------------------------
  console.log('\n4. One workbook, a tab per course');
  const ExcelJS = (await import('exceljs')).default;
  const { buffer, perCourse } = await buildEnrolmentWorkbook();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const names = wb.worksheets.map((s) => s.name);

  check('the first tab is the overview', names[0] === 'All Students', names.join(' | '));
  check('a tab exists for every course',
        Object.values(COURSES).every((c) => names.includes(c.title.slice(0, 31))), names.join(' | '));
  check('every tab name is valid for Excel',
        names.every((n) => n.length <= 31 && !/[:\\/?*[\]]/.test(n)));
  check('the report summary carries a figure for each course',
        Object.keys(COURSES).every((id) => perCourse[id]));

  const emailsIn = (tab) => {
    const sheet = wb.getWorksheet(tab);
    const emails = [];
    sheet.eachRow((row, i) => { if (i > 1) emails.push(String(row.getCell(2).value || '')); });
    return emails;
  };
  const inNew = emailsIn(COURSES[NEW_ID].title.slice(0, 31));
  const inOld = emailsIn(COURSES[OLD_ID].title.slice(0, 31));
  const inAll = emailsIn('All Students');

  check('the new course student is on the new course tab', inNew.includes(`${A}@example.com`));
  check('and NOT on the old course tab', !inOld.includes(`${A}@example.com`));
  check('the old course student is on the old course tab', inOld.includes(`${B}@example.com`));
  check('and NOT on the new course tab', !inNew.includes(`${B}@example.com`));
  check('both appear on the overview tab',
        inAll.includes(`${A}@example.com`) && inAll.includes(`${B}@example.com`));
  check('the old course tab still holds the real students',
        inOld.filter((e) => !e.includes('@example.com') && e && !/registered|enrolled/.test(e)).length >= 20,
        `${inOld.length} rows`);

  // ---- 5. the production bundle ----------------------------------------------
  console.log('\n5. Nothing private in the public bundle');
  const dist = path.join(root, 'dist');
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(js|html)$/.test(entry.name)) files.push(full);
    }
  };
  let haveDist = true;
  try { await walk(dist); } catch { haveDist = false; }

  if (!haveDist) {
    console.log(`  ${D}skipped: no dist/ - run npm run build first${X}`);
  } else {
    const bundle = (await Promise.all(files.map((f) => readFile(f, 'utf8')))).join('\n');
    check('the seat cap is not in the bundle', !new RegExp(`seatCap\\s*:\\s*${originalCap}\\b`).test(bundle));
    check('neither WhatsApp link is in the bundle',
          !/chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/.test(bundle));
    check('the community link variable names are not in the bundle',
          !bundle.includes('WHATSAPP_COMMUNITY_LINK'));
  }
} catch (error) {
  failed += 1;
  console.log(`\n  ${R}ERROR${X} ${error.message}`);
  console.log(error.stack);
} finally {
  COURSES[NEW_ID].seatCap = originalCap;
  for (const fn of cleanup.reverse()) await fn();
  if (counterBefore.exists) await counterRef.set(counterBefore.data());
  else await counterRef.delete().catch(() => {});
  console.log(`\n${D}cleaned up ${cleanup.length} records and restored the receipt counter${X}`);
}

console.log('');
console.log(failed === 0 ? `${G}All ${passed} checks passed.${X}\n` : `${R}${passed} passed, ${failed} failed.${X}\n`);
process.exit(failed === 0 ? 0 : 1);
