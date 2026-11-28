/**
 * Regression tests: has adding the second course changed anything that already
 * worked for the first?
 *
 *   npm run test:regression
 *
 * Three techniques, because no single one is enough:
 *
 *   BASELINES   What the original course looked like at launch is written down
 *               here as constants: id, price, title, the community variable.
 *               If a change moves any of them the test names the field, so the
 *               change has to be deliberate rather than a side effect.
 *
 *   INVARIANTS  Facts that must hold for ANY state of your real data, and so
 *               never go stale as students join: receipts are unique, the
 *               counter is not behind the receipts, nobody holds another
 *               course's link, nobody has lost their enrolment. Read only.
 *
 *   BOUNDARY    The seam between the two courses is where a second course
 *               breaks the first: a student of one must not be blocked from the
 *               other, and must not be treated as enrolled in it.
 *
 * Reads real data but never writes to it, and never signs in as a real student.
 * Anything that calls an API uses throwaway accounts that are deleted after.
 */
import { createHash } from 'node:crypto';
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

// ---- baselines: the original course as it was when it launched -----------------
const ORIGINAL = {
  id: 'nda-1-april-2027',
  title: 'NDA (I) April 2027',
  price: 499,
  currency: 'INR',
  whatsappEnv: 'WHATSAPP_COMMUNITY_LINK',
  // client-side presentation
  originalPrice: 1500,
  duration: '6 months',
  mode: 'Live Online Classes',
  startsOn: '27 Sept 2026',
};

/** Real students enrolled before the second course existed. Only ever goes up. */
const FLOOR = { originalCourseStudents: 23, revenue: 11477 };

/** What /api/health reported before this work; every key must still be there. */
const HEALTH_KEYS = [
  'firebaseAdmin', 'razorpayKeys', 'razorpayMode', 'razorpayWebhook', 'resendApiKey',
  'resendFromConfigured', 'resendFromResolved', 'canEmailStudents', 'adminEmail',
  'adminAllowlist', 'siteUrl', 'whatsappLink', 'courseDriveFolder', 'courseDemoVideo',
  'courseVideoAccessDays',
];

/** Routes that existed before. A removed route is a broken link somewhere. */
const ROUTES = ['/', '/courses/:slug', '/login', '/dashboard', '/admin', '/privacy-policy', '/terms-of-use', '/delete-account', '*'];

/** The published security rules. If they change on purpose, update this. */
const RULES_SHA256 = '88a0ee729f922c90e57093ee2e8dc7a4008c14fe8838b9ef109522958ae154c3';

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed += 1; console.log(`  ${G}PASS${X} ${name}`); }
  else { failed += 1; console.log(`  ${R}FAIL${X} ${name}`); if (detail) console.log(`       ${D}${detail}${X}`); }
};

const API_KEY = process.env.VITE_FIREBASE_API_KEY;
const NEW_ID = 'nda-mission-4-months';

const { COURSES, whatsappLinkFor } = await import('../api/_lib/courses.js');
const { adminAuth, adminDb } = await import('../api/_lib/firebaseAdmin.js');
const { buildReceiptEmail } = await import('../api/_lib/email.js');
const { buildCourseWorkbook } = await import('../api/_lib/workbook.js');
const healthHandler = (await import('../api/health.js')).default;
const statsHandler = (await import('../api/course-stats.js')).default;
const createOrder = (await import('../api/create-order.js')).default;
const videosHandler = (await import('../api/course-videos.js')).default;
const auth = adminAuth();
const db = adminDb();

const mockRes = () => ({
  statusCode: null, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  end() { return this; },
});

const callAs = async (uid, handler, body = {}) => {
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
const OLD_STUDENT = `bm-reg-old-${stamp}`;
const FILLER = `bm-reg-fill-${stamp}`;
const cleanup = [];
const originalCap = COURSES[NEW_ID].seatCap;

console.log('\nRegression: the original course after adding the second\n');

try {
  // ============================================================ BASELINES =====
  console.log('Baselines: the original course is unchanged');
  const server = COURSES[ORIGINAL.id];
  check('it still exists, under the same id', Boolean(server), 'CHANGING THE ID ORPHANS EVERY EXISTING ENROLMENT');
  check('same title on the server', server?.title === ORIGINAL.title, server?.title);
  check('same price on the server', server?.price === ORIGINAL.price, String(server?.price));
  check('same currency', server?.currency === ORIGINAL.currency);
  check('still uses its original community variable', server?.whatsappEnv === ORIGINAL.whatsappEnv, server?.whatsappEnv);
  check('and that variable is not shared with the new course',
        COURSES[NEW_ID].whatsappEnv !== ORIGINAL.whatsappEnv);
  check('the original course has no seat cap, as before', !server?.seatCap, String(server?.seatCap));

  const clientSource = await readFile(path.join(root, 'src/config/course.ts'), 'utf8');
  const at = clientSource.indexOf(`id: '${ORIGINAL.id}'`);
  const block = clientSource.slice(at, at + 9000);
  const field = (re) => block.match(re)?.[1];
  check('client title matches', field(/title:\s*'([^']+)'/) === ORIGINAL.title, field(/title:\s*'([^']+)'/));
  check('client price matches', Number(field(/price:\s*(\d+)/)) === ORIGINAL.price);
  check('struck-through price is unchanged', Number(field(/originalPrice:\s*(\d+)/)) === ORIGINAL.originalPrice);
  check('duration is unchanged', field(/duration:\s*'([^']+)'/) === ORIGINAL.duration);
  check('delivery mode is unchanged', field(/mode:\s*'([^']+)'/) === ORIGINAL.mode, field(/mode:\s*'([^']+)'/));
  check('start date is unchanged', field(/startsOn:\s*'([^']+)'/) === ORIGINAL.startsOn);
  check('it is still on sale', /active:\s*true/.test(block));

  const appSource = await readFile(path.join(root, 'src/App.tsx'), 'utf8');
  const routes = [...appSource.matchAll(/path="([^"]+)"/g)].map((m) => m[1]);
  check('every original route still exists', ROUTES.every((r) => routes.includes(r)),
        `missing: ${ROUTES.filter((r) => !routes.includes(r)).join(', ')}`);

  const rules = createHash('sha256').update(await readFile(path.join(root, 'firestore.rules'))).digest('hex');
  check('the published security rules are untouched', rules === RULES_SHA256,
        'firestore.rules changed: if that was intended, update RULES_SHA256 in this file');

  // ====================================================== PUBLIC SURFACE ======
  console.log('\nPublic surface: nothing a visitor or the admin relied on has gone');
  const health = mockRes();
  await healthHandler({ method: 'GET', headers: {}, query: {} }, health);
  const configured = health.body?.configured || {};
  check('health still reports every field it used to', HEALTH_KEYS.every((k) => k in configured),
        `missing: ${HEALTH_KEYS.filter((k) => !(k in configured)).join(', ')}`);
  check('health still has status, time and problems',
        ['status', 'time', 'problems'].every((k) => k in (health.body || {})));
  // Only problems this work could cause. Local .env deliberately lacks some
  // production secrets (the Razorpay webhook secret lives in Vercel), so a
  // blanket "no problems" would fail for reasons unrelated to the second course.
  const ours = (health.body?.problems || []).filter((p) => /WHATSAPP|COURSE_|Drive|course/i.test(p));
  check('with this machine config, no course or community problem is flagged', ours.length === 0, ours.join(' | '));
  check('both courses have a community link here', configured.whatsappLinks?.[NEW_ID] && configured.whatsappLinks?.[ORIGINAL.id]);

  const stats = mockRes();
  await statsHandler({ method: 'GET', headers: {}, query: {} }, stats);
  check('the stats endpoint still lists the original course', Boolean(stats.body?.courses?.[ORIGINAL.id]));

  // ===================================================== REAL DATA (reads) ====
  console.log('\nInvariants: your real students, read only');
  const paidSnap = await db.collection('enrollments').where('status', '==', 'paid').get();
  const paid = paidSnap.docs.map((d) => d.data());
  const real = paid.filter((e) => !e.isComplimentary);
  const originals = real.filter((e) => e.courseId === ORIGINAL.id);

  check(`no real student has been lost (at least ${FLOOR.originalCourseStudents})`,
        originals.length >= FLOOR.originalCourseStudents, `${originals.length} found`);
  check('every enrolment belongs to a course that still exists', paid.every((e) => COURSES[e.courseId]),
        [...new Set(paid.filter((e) => !COURSES[e.courseId]).map((e) => e.courseId))].join(', '));

  const revenue = originals.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  check(`original course revenue has not fallen (at least Rs ${FLOOR.revenue})`, revenue >= FLOOR.revenue, `Rs ${revenue}`);

  const receipts = real.map((e) => e.receiptNo).filter(Boolean);
  check('every real enrolment has a receipt number', receipts.length === real.length);
  check('no two real enrolments share a receipt number', new Set(receipts).size === receipts.length,
        `${receipts.length - new Set(receipts).size} duplicate(s)`);

  const year = new Date().getFullYear();
  const highest = Math.max(0, ...receipts.map((r) => r.match(new RegExp(`^BM-${year}-(\\d+)$`))).filter(Boolean).map((m) => Number(m[1])));
  const counter = (await db.collection('counters').doc('receipts').get()).data();
  check('the receipt counter is not behind the receipts already issued',
        counter && counter.year === year && Number(counter.seq) >= highest,
        `counter ${counter?.seq}, highest issued ${highest}: THE NEXT STUDENT WOULD GET A REPEATED NUMBER`);

  const newLink = whatsappLinkFor(NEW_ID);
  const oldLink = whatsappLinkFor(ORIGINAL.id);
  check('every original course student still has a community link', originals.every((e) => e.whatsappLink),
        `${originals.filter((e) => !e.whatsappLink).length} without`);
  check('nobody in the original course holds the new course link',
        !originals.some((e) => e.whatsappLink && e.whatsappLink === newLink), 'WRONG GROUP');
  check('nobody in the new course holds the original link',
        !real.filter((e) => e.courseId === NEW_ID).some((e) => e.whatsappLink && e.whatsappLink === oldLink), 'WRONG GROUP');
  check('the two community links are different', newLink && oldLink && newLink !== oldLink);

  // A paying student without a profile row would vanish from the sheet's
  // sign-up columns. The complimentary admin account has none by design.
  const profiles = new Set((await db.collection('users').get()).docs.map((d) => d.data().uid || d.id));
  const withoutProfile = real.filter((e) => !profiles.has(e.uid));
  check('every paying student still has a profile', withoutProfile.length === 0,
        `${withoutProfile.length} paying student(s) without one`);

  // ========================================================== EMAIL / SHEET ===
  console.log('\nWhat students and the admin receive');
  const sample = (course, link) => buildReceiptEmail({
    studentName: 'Regression Test', courseTitle: course.title, amount: course.price, receiptNo: 'BM-TEST-0001',
    razorpayPaymentId: 'pay_x', razorpayOrderId: 'order_x', paidAt: new Date().toISOString(), whatsappLink: link,
  });
  const oldMail = sample(COURSES[ORIGINAL.id], 'https://chat.whatsapp.com/OLDGROUP');
  const newMail = sample(COURSES[NEW_ID], 'https://chat.whatsapp.com/NEWGROUP');
  check('the original receipt still names the course and receipt', oldMail.html.includes(ORIGINAL.title) && oldMail.html.includes('BM-TEST-0001'));
  check('the original receipt still carries its join button', /Join the WhatsApp community/.test(oldMail.html) && oldMail.html.includes('OLDGROUP'));
  check('the original receipt does not mention the new group', !oldMail.html.includes('NEWGROUP'));
  check('the new receipt carries the new group only', newMail.html.includes('NEWGROUP') && !newMail.html.includes('OLDGROUP'));
  check('the subject line still names the course and receipt', oldMail.subject.includes(ORIGINAL.title) && oldMail.subject.includes('BM-TEST-0001'), oldMail.subject);

  const ExcelJS = (await import('exceljs')).default;
  const readSheet = async (courseId) => {
    const out = await buildCourseWorkbook(courseId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out.buffer);
    const cells = [];
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? '')))));
    const emails = [];
    wb.worksheets[0].eachRow((row, i) => { if (i > 1) emails.push(String(row.getCell(2).value || '')); });
    return { out, wb, emails, text: cells.join('\n') };
  };

  const oldSheet = await readSheet(ORIGINAL.id);
  const newSheet = await readSheet(NEW_ID);

  // The original course's sheet is the one the admin already knows. It must
  // still be that, and it must not have turned into something shared.
  check('the original course still has its own sheet, one tab, as before',
        oldSheet.wb.worksheets.length === 1 && oldSheet.wb.worksheets[0].name === 'Students',
        oldSheet.wb.worksheets.map((w) => w.name).join(' | '));
  check('every original course student is in it',
        originals.every((e) => oldSheet.emails.includes(e.email)),
        `${originals.filter((e) => !oldSheet.emails.includes(e.email)).length} missing`);
  check('its revenue has not fallen', oldSheet.out.revenue >= FLOOR.revenue, `Rs ${oldSheet.out.revenue}`);
  check('it still has the same columns',
        ['Student Name', 'Email (Gmail)', 'Phone', 'Status', 'Course', 'Amount (INR)', 'Receipt No', 'Paid On (IST)', 'Payment ID', 'Signed Up (IST)', 'Last Login (IST)', 'Logins']
          .every((h, i) => oldSheet.wb.getWorksheet('Students').getRow(1).getCell(i + 1).value === h));
  check('it still counts everyone enrolled in the original course',
        oldSheet.out.enrolled >= FLOOR.originalCourseStudents, String(oldSheet.out.enrolled));
  check('it still shows people who signed up but have not paid', oldSheet.out.signedUp > 0, String(oldSheet.out.signedUp));

  // The two sheets must stay apart.
  check('the original sheet never mentions the new course', !oldSheet.text.includes(COURSES[NEW_ID].title));
  check('the new sheet never mentions the original course', !newSheet.text.includes(ORIGINAL.title),
        'THE NEW COURSE SHEET NAMES THE OLD COURSE');
  check('no original course student appears in the new sheet',
        !originals.some((e) => newSheet.emails.includes(e.email)),
        'AN OLD COURSE STUDENT IS LISTED IN THE NEW COURSE SHEET');
  check('the two sheets are different files', oldSheet.out.filename !== newSheet.out.filename);
  check('the admin email would carry only the sheet for the course bought',
        oldSheet.out.filename.includes(ORIGINAL.id) && !oldSheet.out.filename.includes(NEW_ID));

  // ============================================================ BOUNDARY ======
  console.log('\nBoundary: a student of one course, meeting the other');
  await auth.createUser({ uid: OLD_STUDENT, email: `${OLD_STUDENT}@example.com`, displayName: 'Regression Old' });
  cleanup.push(() => auth.deleteUser(OLD_STUDENT).catch(() => {}));
  await db.collection('enrollments').doc(`${OLD_STUDENT}-e`).set({
    enrollmentId: `${OLD_STUDENT}-e`, uid: OLD_STUDENT, email: `${OLD_STUDENT}@example.com`, studentName: 'Regression Old',
    courseId: ORIGINAL.id, courseTitle: ORIGINAL.title, amount: ORIGINAL.price, status: 'paid',
    paidAt: new Date().toISOString(), receiptNo: 'BM-TEST-OLD', whatsappLink: oldLink,
  });
  cleanup.push(() => db.collection('enrollments').doc(`${OLD_STUDENT}-e`).delete().catch(() => {}));

  const again = await callAs(OLD_STUDENT, createOrder, { courseId: ORIGINAL.id });
  check('buying the original course twice is still refused', again.statusCode === 409 && again.body?.alreadyEnrolled === true,
        JSON.stringify(again.body));

  // Make the new course full so the call stops before Razorpay is ever reached.
  // What matters is WHICH refusal comes back: "full" proves they passed the
  // already-enrolled check, "already enrolled" would mean the courses collide.
  await db.collection('enrollments').doc(FILLER).set({
    enrollmentId: FILLER, uid: FILLER, email: `${FILLER}@example.com`, courseId: NEW_ID,
    courseTitle: COURSES[NEW_ID].title, amount: 499, status: 'paid', paidAt: new Date().toISOString(), receiptNo: 'BM-TEST-FILL',
  });
  cleanup.push(() => db.collection('enrollments').doc(FILLER).delete().catch(() => {}));
  COURSES[NEW_ID].seatCap = 1;
  const cross = await callAs(OLD_STUDENT, createOrder, { courseId: NEW_ID });
  COURSES[NEW_ID].seatCap = originalCap;

  check('an original course student is NOT treated as enrolled in the new course', cross.body?.alreadyEnrolled !== true,
        'THE TWO COURSES COLLIDE: a student of one cannot buy the other');
  check('they reach the new course checkout (and meet its own, separate rule)', cross.body?.batchFull === true, JSON.stringify(cross.body));

  const videos = await callAs(OLD_STUDENT, videosHandler);
  check('their recorded lessons are unaffected by the new course', videos.body?.hasAccess === true);
  check('they still get lessons, or a polite message if Drive is slow',
        Array.isArray(videos.body?.subjects) || Boolean(videos.body?.libraryError));
  check('and still no Drive link reaches them', !JSON.stringify(videos.body).includes('drive.google.com'));
  check('buying the new course elsewhere does not change what they already own',
        (await db.collection('enrollments').where('uid', '==', OLD_STUDENT).where('status', '==', 'paid').get()).size === 1);

  // ====================================================== SOURCE GUARDS =======
  console.log('\nSource guards: things that must not creep back');
  const walk = async (dir, exts) => {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') out.push(...(await walk(full, exts))); }
      else if (exts.test(entry.name)) out.push(full);
    }
    return out;
  };
  const em = String.fromCharCode(0x2014);
  const srcFiles = [...(await walk(path.join(root, 'src'), /\.(tsx?|jsx?|css|json)$/)), ...(await walk(path.join(root, 'api'), /\.js$/))];
  const withEm = [];
  for (const f of srcFiles) if ((await readFile(f, 'utf8')).includes(em)) withEm.push(path.relative(root, f));
  check('no em dash anywhere in the site or the API', withEm.length === 0, withEm.join(', '));

  const apiFiles = await walk(path.join(root, 'api'), /\.js$/);
  const globalLink = [];
  for (const f of apiFiles) {
    if (f.endsWith(path.join('_lib', 'courses.js')) || f.endsWith('health.js')) continue;
    if (/process\.env\.WHATSAPP_COMMUNITY_LINK\b/.test(await readFile(f, 'utf8'))) globalLink.push(path.relative(root, f));
  }
  check('nothing reads one global WhatsApp link any more', globalLink.length === 0, globalLink.join(', '));

  const clientOnly = await walk(path.join(root, 'src'), /\.(tsx?|jsx?)$/);
  const leaks = [];
  for (const f of clientOnly) {
    const text = await readFile(f, 'utf8');
    if (/seatCap\s*:\s*\d/.test(text) || /WHATSAPP_COMMUNITY_LINK/.test(text) || /chat\.whatsapp\.com\//.test(text)) leaks.push(path.relative(root, f));
  }
  check('no seat cap or WhatsApp link in any frontend source file', leaks.length === 0, leaks.join(', '));
} catch (error) {
  failed += 1;
  console.log(`\n  ${R}ERROR${X} ${error.message}`);
  console.log(error.stack);
} finally {
  COURSES[NEW_ID].seatCap = originalCap;
  for (const fn of cleanup.reverse()) await fn();
  console.log(`\n${D}cleaned up ${cleanup.length} throwaway records; nothing real was written${X}`);
}

console.log('');
console.log(failed === 0 ? `${G}All ${passed} checks passed.${X}\n` : `${R}${passed} passed, ${failed} failed.${X}\n`);
process.exit(failed === 0 ? 0 : 1);
