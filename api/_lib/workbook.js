import ExcelJS from 'exceljs';
import { adminDb } from './firebaseAdmin.js';
import { COURSES } from './courses.js';

const GOLD = 'FFF5B700';
const INK = 'FF1A1714';

const IST = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};

const COLUMNS = [
  { header: 'Student Name', key: 'name', width: 24 },
  { header: 'Email (Gmail)', key: 'email', width: 30 },
  { header: 'Phone', key: 'phone', width: 16 },
  { header: 'Status', key: 'status', width: 14 },
  { header: 'Course', key: 'course', width: 24 },
  { header: 'Amount (INR)', key: 'amount', width: 13 },
  { header: 'Receipt No', key: 'receipt', width: 15 },
  { header: 'Paid On (IST)', key: 'paidAt', width: 21 },
  { header: 'Payment ID', key: 'paymentId', width: 22 },
  { header: 'Signed Up (IST)', key: 'signupAt', width: 21 },
  { header: 'Last Login (IST)', key: 'lastLoginAt', width: 21 },
  { header: 'Logins', key: 'logins', width: 8 },
];

/** Excel rejects : \ / ? * [ ] in a tab name, and anything past 31 characters. */
const tabName = (name) => name.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31);

/**
 * One sheet, one row per person, with their payment details on the same row so
 * the admin never has to cross-reference two tabs.
 */
function writeSheet(wb, name, records) {
  const sheet = wb.addWorksheet(tabName(name));
  sheet.columns = COLUMNS;

  for (const { student: s, enrolment: e } of records) {
    sheet.addRow({
      name: s?.fullName || s?.displayName || e?.studentName || '',
      email: s?.email || e?.email || '',
      phone: s?.phone || e?.phone || '',
      status: e ? (e.isComplimentary ? 'Complimentary' : 'Enrolled') : 'Signed up',
      course: e?.courseTitle || '',
      amount: e ? Number(e.amount) || 0 : '',
      receipt: e?.receiptNo || '',
      paidAt: IST(e?.paidAt),
      paymentId: e?.razorpayPaymentId || '',
      signupAt: IST(s?.signupAt),
      lastLoginAt: IST(s?.lastLoginAt),
      logins: s?.loginCount ?? '',
    });
  }

  // Header styling, frozen top row, filters.
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: INK } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GOLD } };
  header.height = 22;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  sheet.getColumn('amount').numFmt = '₹#,##0';

  // Green on every enrolled row so paying students stand out.
  sheet.eachRow((row, i) => {
    if (i === 1) return;
    const st = row.getCell('status').value;
    if (st === 'Enrolled' || st === 'Complimentary') {
      row.getCell('status').font = { bold: true, color: { argb: 'FF22803C' } };
    }
  });

  const paying = records.filter((r) => r.enrolment);
  // Complimentary enrolments are zero-amount, so they do not move revenue.
  const revenue = paying.reduce((sum, r) => sum + (Number(r.enrolment.amount) || 0), 0);

  sheet.addRow({});
  const totals = sheet.addRow({
    name: 'TOTAL',
    email: `${records.length} registered`,
    phone: `${paying.length} enrolled`,
    amount: revenue,
  });
  totals.font = { bold: true };

  return { registered: records.length, enrolled: paying.length, revenue };
}

/**
 * The enrolment report: one workbook, one tab for everybody plus a tab per
 * course.
 *
 * Keeping it to a single file matters - two files in an inbox become two
 * versions of the truth within a week - but a shared tab stops being readable
 * once courses run side by side, since a student can hold both and a row can
 * only name one. So the first tab stays the whole picture, and each course gets
 * its own tab listing exactly who paid for that course.
 *
 * Built on the server so the copy attached to the admin email and the copy
 * downloaded from /admin are always byte-for-byte the same report.
 */
export async function buildEnrolmentWorkbook() {
  const db = adminDb();

  const [studentsSnap, enrolmentsSnap] = await Promise.all([
    // No orderBy: Firestore silently DROPS documents that lack the ordered
    // field, which would hide every student created before signupAt existed.
    // Sorted in memory below instead.
    db.collection('users').limit(5000).get(),
    db.collection('enrollments').where('status', '==', 'paid').limit(5000).get(),
  ]);

  const students = studentsSnap.docs
    .map((d) => d.data())
    .sort((a, b) => String(b.signupAt || '').localeCompare(String(a.signupAt || '')));
  const enrolments = enrolmentsSnap.docs.map((d) => d.data());

  const studentByUid = new Map(students.map((s) => [s.uid, s]));

  // Latest paid enrolment per student, for the overview tab.
  const byUid = new Map();
  for (const e of enrolments) {
    const current = byUid.get(e.uid);
    if (!current || new Date(e.paidAt) > new Date(current.paidAt)) byUid.set(e.uid, e);
  }

  // A student may have paid before their profile row existed; never drop them.
  const seen = new Set(students.map((s) => s.uid));
  const orphans = enrolments
    .filter((e) => !seen.has(e.uid))
    .map((e) => ({
      uid: e.uid,
      displayName: e.studentName,
      email: e.email,
      phone: e.phone,
      signupAt: e.paidAt,
      lastLoginAt: '',
      loginCount: '',
    }));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'BrightMinds';
  wb.created = new Date();

  const overview = writeSheet(
    wb,
    'All Students',
    [...students, ...orphans].map((s) => ({ student: s, enrolment: byUid.get(s.uid) || null })),
  );

  // One tab per course, newest payment first. Courses with no enrolments still
  // get a tab, so a launch that is not selling is visible rather than missing.
  const perCourse = {};
  for (const course of Object.values(COURSES)) {
    const forCourse = enrolments
      .filter((e) => e.courseId === course.id)
      .sort((a, b) => String(b.paidAt || '').localeCompare(String(a.paidAt || '')))
      .map((e) => ({ student: studentByUid.get(e.uid) || null, enrolment: e }));

    const { enrolled, revenue } = writeSheet(wb, course.title, forCourse);
    perCourse[course.id] = { title: course.title, enrolled, revenue };
  }

  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    filename: `brightminds-students-${new Date().toISOString().slice(0, 10)}.xlsx`,
    registered: overview.registered,
    enrolled: overview.enrolled,
    revenue: overview.revenue,
    perCourse,
  };
}

/**
 * The same workbook with no students in it: identical tabs, columns, header
 * styling and totals row, zero data rows.
 *
 * For checking that the attachment reaches the admin and opens correctly,
 * without sending anyone's real details anywhere. Built from the same
 * writeSheet and the same course list as buildEnrolmentWorkbook, so what it
 * proves about the format is true of the real thing.
 */
export async function buildBlankWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BrightMinds';
  wb.created = new Date();

  writeSheet(wb, 'All Students', []);
  for (const course of Object.values(COURSES)) writeSheet(wb, course.title, []);

  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    filename: `brightminds-students-BLANK-TEST-${new Date().toISOString().slice(0, 10)}.xlsx`,
    tabs: wb.worksheets.map((s) => s.name),
  };
}
