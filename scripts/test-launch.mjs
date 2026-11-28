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
 *   4. each course has its own Excel sheet, and neither mentions the other course
 *   5. only an admin can download a course's sheet, and each is its own file
 *   6. the production bundle does not contain a seat cap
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
const { buildCourseWorkbook } = await import('../api/_lib/workbook.js');
const auth = adminAuth();
const db = adminDb();

const counterRef = db.collection('counters').doc('receipts');
const counterBefore = await counterRef.get();

const mockRes = () => ({
  statusCode: null, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  send(b) { this.body = b; return this; },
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

/** Like callAs, for a GET with a query string. */
const getAs = async (uid, handler, query = {}) => {
  const token = await auth.createCustomToken(uid);
  const signIn = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${API_KEY}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, returnSecureToken: true }) },
  ).then((r) => r.json());
  const res = mockRes();
  await handler({ method: 'GET', headers: { authorization: `Bearer ${signIn.idToken}` }, query }, res);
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

  // ---- 4. a separate sheet per course ------------------------------------------
  console.log('\n4. A separate Excel sheet for each course');
  const ExcelJS = (await import('exceljs')).default;

  // Somebody who signed up and has bought nothing, in either course.
  const LEAD = `bm-launch-lead-${stamp}`;
  await db.collection('users').doc(LEAD).set({
    uid: LEAD, email: `${LEAD}@example.com`, displayName: 'Launch Lead', phone: '8888888888',
    signupAt: new Date().toISOString(), lastLoginAt: new Date().toISOString(), loginCount: 1,
  });
  cleanup.push(() => db.collection('users').doc(LEAD).delete().catch(() => {}));

  const readSheet = async (courseId) => {
    const out = await buildCourseWorkbook(courseId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out.buffer);
    const sheet = wb.worksheets[0];
    const rows = [];
    sheet.eachRow((row, i) => {
      if (i > 1) rows.push({ email: String(row.getCell(2).value || ''), status: String(row.getCell(4).value || ''), course: String(row.getCell(5).value || '') });
    });
    const cells = [];
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? '')))));
    return { out, wb, rows, text: cells.join('\n') };
  };

  const sheetNew = await readSheet(NEW_ID);
  const sheetOld = await readSheet(OLD_ID);
  const newTitle = COURSES[NEW_ID].title;
  const oldTitle = COURSES[OLD_ID].title;
  const has = (sheet, email) => sheet.rows.some((r) => r.email === email);

  check('each course gets exactly one tab',
        sheetNew.wb.worksheets.length === 1 && sheetOld.wb.worksheets.length === 1);
  check('each file is named for its own course',
        sheetNew.out.filename.includes(NEW_ID) && sheetOld.out.filename.includes(OLD_ID),
        `${sheetNew.out.filename} | ${sheetOld.out.filename}`);
  check('the two files have different names', sheetNew.out.filename !== sheetOld.out.filename);

  check('the new course sheet holds the new course student', has(sheetNew, `${A}@example.com`));
  check('and does NOT hold the old course student', !has(sheetNew, `${B}@example.com`));
  check('the old course sheet holds the old course student', has(sheetOld, `${B}@example.com`));
  check('and does NOT hold the new course student', !has(sheetOld, `${A}@example.com`));

  check('the new course sheet names its own course', sheetNew.text.includes(newTitle));
  check('the old course sheet names its own course', sheetOld.text.includes(oldTitle));
  check('the new course sheet never mentions the old course', !sheetNew.text.includes(oldTitle),
        'THE NEW COURSE SHEET NAMES THE OLD COURSE');
  check('the old course sheet never mentions the new course', !sheetOld.text.includes(newTitle),
        'THE OLD COURSE SHEET NAMES THE NEW COURSE');

  const enrolledRows = (sheet) => sheet.rows.filter((r) => r.status === 'Enrolled' || r.status === 'Complimentary');
  check('every enrolled row in the new sheet is for the new course',
        enrolledRows(sheetNew).every((r) => r.course === newTitle));
  check('every enrolled row in the old sheet is for the old course',
        enrolledRows(sheetOld).every((r) => r.course === oldTitle));

  check('someone who only signed up is in both sheets, marked as such',
        [sheetNew, sheetOld].every((sh) => sh.rows.some((r) => r.email === `${LEAD}@example.com` && r.status === 'Signed up' && r.course === '')));
  check('nobody is listed as enrolled in the other course',
        !enrolledRows(sheetNew).some((r) => r.email === `${B}@example.com`)
          && !enrolledRows(sheetOld).some((r) => r.email === `${A}@example.com`));

  check('the old course sheet still holds the real students',
        sheetOld.rows.filter((r) => r.status === 'Enrolled' && !r.email.includes('example.com')).length >= 20,
        `${sheetOld.rows.length} rows`);
  check('its totals count only its own course',
        sheetNew.out.enrolled === enrolledRows(sheetNew).length && sheetOld.out.enrolled === enrolledRows(sheetOld).length);
  check('an unknown course is refused rather than guessed',
        await buildCourseWorkbook('not-a-course').then(() => false, (e) => e.status === 400));

  // ---- 5. the admin download ---------------------------------------------------
  console.log('\n5. The admin download, one sheet per course');
  const exportHandler = (await import('../api/admin-export.js')).default;
  const ADMIN = `bm-launch-admin-${stamp}`;
  await auth.createUser({ uid: ADMIN, email: `${ADMIN}@example.com`, emailVerified: true });
  cleanup.push(() => auth.deleteUser(ADMIN).catch(() => {}));
  const realAdmins = process.env.VITE_ADMIN_EMAILS;
  process.env.VITE_ADMIN_EMAILS = `${ADMIN}@example.com`;

  const noCourse = await getAs(ADMIN, exportHandler, {});
  check('asking without naming a course is refused, not guessed', noCourse.statusCode === 400, `got ${noCourse.statusCode}`);
  check('and the message says what to do', /course/i.test(noCourse.body?.error || ''), JSON.stringify(noCourse.body));

  const unknownCourse = await getAs(ADMIN, exportHandler, { course: 'not-a-course' });
  check('an unknown course is refused', unknownCourse.statusCode === 400, `got ${unknownCourse.statusCode}`);

  const asNew = await getAs(ADMIN, exportHandler, { course: NEW_ID });
  const asOld = await getAs(ADMIN, exportHandler, { course: OLD_ID });
  check('the new course download succeeds', asNew.statusCode === 200, `got ${asNew.statusCode}: ${JSON.stringify(asNew.body).slice(0, 120)}`);
  check('the old course download succeeds', asOld.statusCode === 200, `got ${asOld.statusCode}`);
  check('it is an Excel file',
        /spreadsheetml\.sheet/.test(asNew.headers['Content-Type'] || '') && Buffer.isBuffer(asNew.body));
  check('each download is named for its own course',
        (asNew.headers['Content-Disposition'] || '').includes(NEW_ID) && (asOld.headers['Content-Disposition'] || '').includes(OLD_ID),
        `${asNew.headers['Content-Disposition']} | ${asOld.headers['Content-Disposition']}`);
  check('the file is never cached', /no-store/.test(asNew.headers['Cache-Control'] || ''));

  const downloaded = async (res) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const cells = [];
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? '')))));
    return cells.join('\n');
  };
  const newText = await downloaded(asNew);
  const oldText = await downloaded(asOld);
  check('the new course download holds its student and not the old one',
        newText.includes(`${A}@example.com`) && !newText.includes(`${B}@example.com`));
  check('the old course download holds its student and not the new one',
        oldText.includes(`${B}@example.com`) && !oldText.includes(`${A}@example.com`));
  check('the new course download never mentions the old course', !newText.includes(COURSES[OLD_ID].title));
  check('the old course download never mentions the new course', !oldText.includes(COURSES[NEW_ID].title));

  const asStudent = await getAs(A, exportHandler, { course: NEW_ID });
  check('a student cannot download either sheet', asStudent.statusCode === 403, `got ${asStudent.statusCode}`);
  check('and receives no file', !Buffer.isBuffer(asStudent.body));

  if (realAdmins === undefined) delete process.env.VITE_ADMIN_EMAILS;
  else process.env.VITE_ADMIN_EMAILS = realAdmins;

  // ---- 6. the production bundle ----------------------------------------------
  console.log('\n6. Nothing private in the public bundle');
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
