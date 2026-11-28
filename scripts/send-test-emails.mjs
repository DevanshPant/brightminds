/**
 * Sends test emails through the real templates and the real send path, then
 * asks Resend whether each one was actually delivered.
 *
 *   npm run send:test-emails -- --receipt-to you@example.com            dry run
 *   npm run send:test-emails -- --receipt-to you@example.com --send     sends
 *
 * Two emails go out:
 *
 *   1. A sample student RECEIPT, to the address given with --receipt-to. It uses
 *      the real receipt template, the real community link and the real course,
 *      so it shows exactly what a student gets.
 *
 *   2. The ADMIN enrolment notification, to ADMIN_EMAIL (or --admin), with a
 *      BLANK Excel workbook attached: the same tabs and columns as the real
 *      one, no students in it. It checks the attachment arrives and opens
 *      without sending anybody's details anywhere.
 *
 * Both carry a banner and a subject prefix saying they are tests, so neither
 * can be mistaken for a real payment. Nothing is written to the database and
 * no money moves.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resend } from 'resend';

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

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? null : process.argv[i + 1]; };
const SEND = process.argv.includes('--send');
const receiptTo = arg('receipt-to');
const adminTo = arg('admin') || process.env.ADMIN_EMAIL;
const courseId = arg('course') || 'nda-mission-4-months';

console.log('\nTest emails\n');

if (!receiptTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptTo)) {
  console.log(`${R}Give the address for the sample receipt:${X}  --receipt-to you@example.com\n`);
  process.exit(1);
}
if (!adminTo) { console.log(`${R}ADMIN_EMAIL is not set.${X}\n`); process.exit(1); }
if (!process.env.RESEND_API_KEY) { console.log(`${R}RESEND_API_KEY is not set.${X}\n`); process.exit(1); }

const { getCourse, whatsappLinkFor } = await import('../api/_lib/courses.js');
const { buildReceiptEmail, buildAdminEmail, sendWithRetry, senderAddress } = await import('../api/_lib/email.js');
const { buildBlankWorkbook } = await import('../api/_lib/workbook.js');

const course = getCourse(courseId);
if (!course) { console.log(`${R}Unknown course "${courseId}".${X}\n`); process.exit(1); }

const from = senderAddress();
const link = whatsappLinkFor(courseId);
const now = new Date().toISOString();

// Everything below is obviously a sample: names, numbers and IDs say so.
const sample = {
  studentName: 'Sample Student (test)',
  email: 'sample.student@example.com',
  phone: '0000000000',
  courseId: course.id,
  courseTitle: course.title,
  amount: course.price,
  currency: 'INR',
  receiptNo: 'BM-SAMPLE-0000',
  razorpayPaymentId: 'pay_SAMPLE_TEST',
  razorpayOrderId: 'order_SAMPLE_TEST',
  paidAt: now,
  source: 'test',
  whatsappLink: link,
};

/** A banner as the first thing in the email body, so a test can never pass for a real one. */
const banner = (text) =>
  `<tr><td style="padding:14px 24px;background:#FEF3C7;border-bottom:2px solid #F59E0B;color:#78350F;font-size:13px;font-weight:700;text-align:center;line-height:1.5;">${text}</td></tr>`;
const MARK = '<tr><td style="padding:28px 24px;">';
const withBanner = (html, text) => {
  if (!html.includes(MARK)) throw new Error('The email template changed: cannot place the test banner.');
  return html.replace(MARK, `${banner(text)}${MARK}`);
};

// ---- 1. the sample receipt ----------------------------------------------------
const receipt = buildReceiptEmail(sample);
const receiptMail = {
  from,
  to: receiptTo,
  subject: `[SAMPLE RECEIPT] ${receipt.subject}`,
  html: withBanner(receipt.html,
    'SAMPLE RECEIPT. This is a test of what a student receives after paying. No payment was made and nothing was charged.'),
};

// ---- 2. the admin notification with a blank workbook --------------------------
const blank = await buildBlankWorkbook(courseId);
const admin = buildAdminEmail({ ...sample, studentName: 'Sample Student (test)' }, { enrolled: 0, registered: 0 });
const adminMail = {
  from,
  to: adminTo,
  subject: `[TEST] Enrolment email check, blank Excel attached`,
  html: withBanner(admin.html,
    'TEST EMAIL after deployment. Nobody enrolled. The attached Excel file is intentionally BLANK '
    + `(the ${course.title} sheet, tab: ${blank.tabs.join(', ')}). It is here to confirm the attachment arrives and opens.`),
  attachments: [{ filename: blank.filename, content: blank.buffer.toString('base64') }],
};

console.log(`  from        ${from}`);
console.log(`  receipt to  ${receiptTo}   ${D}[SAMPLE RECEIPT] ${course.title}, community link ${link ? 'included' : 'MISSING'}${X}`);
console.log(`  admin to    ${adminTo}   ${D}[TEST] with ${blank.filename} (${blank.buffer.length} bytes, no rows)${X}`);
if (!link) console.log(`  ${Y}No community link is configured for ${course.title}: the receipt will have no join button.${X}`);

if (!SEND) {
  console.log(`\n${Y}Dry run, nothing sent.${X} ${D}Send for real with --send${X}\n`);
  process.exit(0);
}

const resend = new Resend(process.env.RESEND_API_KEY);
const results = [];

for (const [label, mail] of [['sample receipt', receiptMail], ['admin + blank Excel', adminMail]]) {
  // The same retry the live site uses when Resend is busy.
  const response = await sendWithRetry(() => resend.emails.send(mail));
  if (response?.error) {
    console.log(`\n  ${R}FAILED${X} ${label}: ${response.error.message || JSON.stringify(response.error)}`);
    results.push({ label, ok: false });
    continue;
  }
  console.log(`\n  ${G}accepted by Resend${X} ${label}  ${D}${response.data.id}${X}`);
  results.push({ label, id: response.data.id, to: mail.to });
}

// ---- did it actually arrive? --------------------------------------------------
console.log('\nChecking delivery with Resend (up to 90 seconds each)...');
const final = new Set(['delivered', 'bounced', 'complained', 'failed', 'suppressed']);
let allDelivered = true;

for (const r of results) {
  if (!r.id) { allDelivered = false; continue; }
  let event = 'sent';
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const { data } = await resend.emails.get(r.id);
    event = data?.last_event || event;
    if (final.has(event)) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  const good = event === 'delivered';
  if (!good) allDelivered = false;
  console.log(`  ${good ? G : R}${event.toUpperCase().padEnd(10)}${X} ${r.label} -> ${r.to}`);
}

console.log(allDelivered
  ? `\n${G}Both emails were delivered.${X} ${D}Check the two inboxes, and the spam folder if one is missing.${X}\n`
  : `\n${R}Not everything was delivered.${X} ${D}See the status above and the Resend dashboard for the reason.${X}\n`);
process.exit(allDelivered ? 0 : 1);
