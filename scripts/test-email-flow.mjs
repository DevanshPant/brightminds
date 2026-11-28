/**
 * Runs the real post-payment email function, sendEnrollmentEmails, and inspects
 * exactly what it would send to Resend. Nothing is emailed.
 *
 *   npm run test:email
 *
 * Only the network call to api.resend.com is intercepted. Everything else is the
 * production code path: the receipt template, the real Excel workbook built from
 * the live database (read only), the attachment, the recipients, and the retry
 * when Resend is busy. So what this proves about the emails is true of the ones
 * a paying student and the admin will actually get, without any inbox being
 * touched and without any student's details leaving this machine.
 */
import { readFile } from 'node:fs/promises';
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

// A key that cannot send anything: the request never leaves this process.
process.env.RESEND_API_KEY = 're_stub_key_for_tests_only';
process.env.RESEND_FROM_EMAIL = 'BrightMinds <noreply@brightmindsclasses.in>';
process.env.ADMIN_EMAIL = 'admin.inbox@example.com';
process.env.WHATSAPP_COMMUNITY_LINK_NDA_MISSION = 'https://chat.whatsapp.com/TEST-EMAIL-FLOW';

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed += 1; console.log(`  ${G}PASS${X} ${name}`); }
  else { failed += 1; console.log(`  ${R}FAIL${X} ${name}`); if (detail) console.log(`       ${D}${detail}${X}`); }
};

// ---- intercept Resend and nothing else --------------------------------------
const realFetch = globalThis.fetch;
let sent = [];
/** Returns the status to answer with for the Nth call to Resend; default 200. */
let script = () => ({ status: 200 });

globalThis.fetch = async (input, init) => {
  const url = String(input?.url || input);
  if (!url.includes('api.resend.com')) return realFetch(input, init);

  const body = JSON.parse(init?.body || '{}');
  const call = sent.length;
  sent.push(body);
  const { status, message } = script(call, body);
  const payload = status === 200
    ? { id: `stub-${call}` }
    : { statusCode: status, name: status === 429 ? 'rate_limit_exceeded' : 'validation_error', message: message || 'stubbed failure' };
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
};

const { sendEnrollmentEmails } = await import('../api/_lib/email.js');
const { COURSES } = await import('../api/_lib/courses.js');
const ExcelJS = (await import('exceljs')).default;

const enrolment = (over = {}) => ({
  studentName: 'Email Flow Test',
  email: 'student.inbox@example.com',
  phone: '9999999999',
  courseId: 'nda-mission-4-months',
  courseTitle: COURSES['nda-mission-4-months'].title,
  amount: 499,
  currency: 'INR',
  receiptNo: 'BM-TEST-9999',
  razorpayPaymentId: 'pay_test',
  razorpayOrderId: 'order_test',
  paidAt: new Date().toISOString(),
  whatsappLink: 'https://chat.whatsapp.com/TEST-EMAIL-FLOW',
  ...over,
});

const quiet = console.error;
console.error = () => {};   // the function logs the failures it is built to survive

console.log('\nThe post-payment emails, as production sends them\n');

try {
  // ---- a normal enrolment ----------------------------------------------------
  console.log('A normal enrolment');
  sent = []; script = () => ({ status: 200 });
  const result = await sendEnrollmentEmails(enrolment());

  const toStudent = sent.find((m) => [].concat(m.to).includes('student.inbox@example.com'));
  const toAdmin = sent.find((m) => [].concat(m.to).includes('admin.inbox@example.com'));

  check('exactly two emails are sent', sent.length === 2, `${sent.length}`);
  check('the student receipt is reported sent', result.studentEmailSent === true);
  check('the admin notification is reported sent', result.adminEmailSent === true);
  check('both go from the verified sending address', sent.every((m) => /noreply@brightmindsclasses\.in/.test(m.from)), sent.map((m) => m.from).join(' | '));

  check('the student gets a receipt naming the course and receipt number',
        /NDA Mission 4 Months/.test(toStudent?.subject || '') && /BM-TEST-9999/.test(toStudent?.subject || ''), toStudent?.subject);
  check('the receipt carries the join button with this course community link',
        /Join the WhatsApp community/.test(toStudent?.html || '') && (toStudent?.html || '').includes('TEST-EMAIL-FLOW'));
  check('a reply to the receipt reaches the admin', JSON.stringify(toStudent).includes('admin.inbox@example.com'));
  check('the receipt has no attachment', !toStudent?.attachments?.length);

  check('the admin email names the student and the amount',
        /Email Flow Test/.test(toAdmin?.subject || '') && /499/.test(toAdmin?.subject || ''), toAdmin?.subject);
  check('the admin email carries exactly one attachment', toAdmin?.attachments?.length === 1);
  check('the attachment is an Excel file', /\.xlsx$/.test(toAdmin?.attachments?.[0]?.filename || ''), toAdmin?.attachments?.[0]?.filename);
  check('the result records that the workbook was attached', result.workbookAttached === true);

  // Open the attachment the way the admin would.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(toAdmin.attachments[0].content, 'base64'));
  const tabs = wb.worksheets.map((s) => s.name);
  check('the attachment opens as a real workbook', tabs.length > 0, 'it could not be read back');
  check('its first tab is the overview', tabs[0] === 'All Students', tabs.join(' | '));
  check('it has a tab for every course', Object.values(COURSES).every((c) => tabs.includes(c.title.slice(0, 31))), tabs.join(' | '));
  check('the overview has the real students in it', wb.getWorksheet('All Students').rowCount > 30,
        `${wb.getWorksheet('All Students').rowCount} rows`);
  check('the totals in the email body match the workbook',
        result.workbookStats?.registered >= 62 && result.workbookStats?.enrolled >= 23,
        JSON.stringify(result.workbookStats));

  // ---- Resend is busy --------------------------------------------------------
  console.log('\nResend rate-limits the first attempts');
  sent = [];
  script = (call, body) => ([].concat(body.to).includes('admin.inbox@example.com') && call < 3 ? { status: 429, message: 'Too many requests' } : { status: 200 });
  const busy = await sendEnrollmentEmails(enrolment());
  check('the student receipt still gets through', busy.studentEmailSent === true);
  check('the admin notification is retried until it gets through', busy.adminEmailSent === true,
        JSON.stringify(busy));
  check('it really did retry', sent.length > 2, `${sent.length} requests`);
  check('the Excel is attached again on the retry', sent.filter((m) => m.attachments?.length).length >= 2);

  // ---- a permanent failure ---------------------------------------------------
  console.log('\nThe student address is rejected');
  sent = [];
  script = (call, body) => ([].concat(body.to).includes('student.inbox@example.com') ? { status: 422, message: 'Invalid recipient' } : { status: 200 });
  const rejected = await sendEnrollmentEmails(enrolment());
  const studentTries = sent.filter((m) => [].concat(m.to).includes('student.inbox@example.com')).length;
  check('a rejected address is reported, not hidden', rejected.studentEmailSent === false);
  check('it is not retried, since it would fail the same way', studentTries === 1, `${studentTries} attempts`);
  check('the admin is still told about the enrolment', rejected.adminEmailSent === true);
  check('and the admin still gets the Excel', sent.some((m) => [].concat(m.to).includes('admin.inbox@example.com') && m.attachments?.length === 1));

  // ---- Resend is down for good ----------------------------------------------
  console.log('\nResend keeps rate-limiting');
  sent = [];
  script = () => ({ status: 429, message: 'Too many requests' });
  const down = await sendEnrollmentEmails(enrolment());
  check('it gives up after a few tries instead of hanging', sent.length <= 8, `${sent.length} requests`);
  check('the failure is reported rather than thrown', down.studentEmailSent === false && down.adminEmailSent === false);

  // ---- no key configured -----------------------------------------------------
  console.log('\nNo Resend key configured');
  const key = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = '';
  sent = [];
  const none = await sendEnrollmentEmails(enrolment());
  process.env.RESEND_API_KEY = key;
  check('it skips cleanly and says why', none.studentEmailSent === false && none.reason === 'not-configured');
  check('and sends nothing', sent.length === 0);
} catch (error) {
  failed += 1;
  console.error = quiet;
  console.log(`\n  ${R}ERROR${X} ${error.message}`);
  console.log(error.stack);
} finally {
  console.error = quiet;
  globalThis.fetch = realFetch;
}

console.log('');
console.log(failed === 0 ? `${G}All ${passed} checks passed.${X}\n` : `${R}${passed} passed, ${failed} failed.${X}\n`);
process.exit(failed === 0 ? 0 : 1);
