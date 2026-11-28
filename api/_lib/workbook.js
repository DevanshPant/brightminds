import ExcelJS from 'exceljs';
import { adminDb } from './firebaseAdmin.js';
import { getCourse } from './courses.js';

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

/**
 * One sheet, one row per person, with their payment details on the same row so
 * the admin never has to cross-reference anything.
 */
function writeSheet(wb, name, records) {
  const sheet = wb.addWorksheet(name);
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

const unknownCourse = (courseId) => {
  const error = new Error(`Unknown course "${courseId}".`);
  error.status = 400;
  return error;
};

/** The file name for one course's sheet. */
const filenameFor = (course, suffix = '') =>
  `brightminds-${course.id}-students${suffix}-${new Date().toISOString().slice(0, 10)}.xlsx`;

/**
 * The student sheet for ONE course.
 *
 * Every course has its own workbook, and a workbook knows nothing about any
 * other course: no other course's name, no other course's students, no other
 * course's totals. That keeps each sheet answering one question, "who is in this
 * course", and means launching a course never changes what an earlier course's
 * sheet looks like.
 *
 * Its rows are:
 *   - everyone enrolled in this course, with their payment details, and
 *   - everyone who has signed up or logged in but has not bought anything, so
 *     the admin can still see who is interested and who is logging in.
 *
 * Someone who has bought a different course is deliberately NOT listed here: that
 * would mean this sheet naming them as part of another course's business, and
 * they are already in that course's own sheet.
 *
 * Built on the server so the copy attached to the admin email and the copy
 * downloaded from /admin are always byte-for-byte the same report.
 */
export async function buildCourseWorkbook(courseId) {
  const course = getCourse(courseId);
  if (!course) throw unknownCourse(courseId);

  const db = adminDb();

  const [studentsSnap, enrolmentsSnap] = await Promise.all([
    // No orderBy: Firestore silently DROPS documents that lack the ordered
    // field, which would hide every student created before signupAt existed.
    // Sorted in memory below instead.
    db.collection('users').limit(5000).get(),
    db.collection('enrollments').where('status', '==', 'paid').limit(5000).get(),
  ]);

  const students = studentsSnap.docs.map((d) => d.data());
  const everyPaid = enrolmentsSnap.docs.map((d) => d.data());

  const studentByUid = new Map(students.map((s) => [s.uid, s]));

  // Anyone who has paid for anything, in any course. Used only to decide who is
  // still just a sign-up; nothing about those purchases is written to the sheet.
  const hasBought = new Set(everyPaid.map((e) => e.uid));

  // The latest paid enrolment in THIS course, per student.
  const mine = new Map();
  for (const e of everyPaid) {
    if (e.courseId !== course.id) continue;
    const current = mine.get(e.uid);
    if (!current || new Date(e.paidAt) > new Date(current.paidAt)) mine.set(e.uid, e);
  }

  // A student may have paid before their profile row existed; never drop them.
  const enrolledRows = [...mine.values()].map((e) => ({
    student: studentByUid.get(e.uid) || {
      uid: e.uid,
      displayName: e.studentName,
      email: e.email,
      phone: e.phone,
      signupAt: e.paidAt,
      lastLoginAt: '',
      loginCount: '',
    },
    enrolment: e,
  }));

  const leadRows = students
    .filter((s) => !hasBought.has(s.uid))
    .map((s) => ({ student: s, enrolment: null }));

  // Newest signup first.
  const records = [...enrolledRows, ...leadRows].sort((a, b) =>
    String(b.student.signupAt || '').localeCompare(String(a.student.signupAt || '')));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'BrightMinds';
  wb.created = new Date();

  const { registered, enrolled, revenue } = writeSheet(wb, 'Students', records);

  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    filename: filenameFor(course),
    courseId: course.id,
    courseTitle: course.title,
    registered,
    enrolled,
    signedUp: leadRows.length,
    revenue,
  };
}

/**
 * The same sheet with nobody in it: identical tab, columns, header styling and
 * totals row, zero data rows.
 *
 * For checking that the attachment reaches the admin and opens correctly,
 * without sending anyone's real details anywhere. Built from the same
 * writeSheet as the real one, so what it proves about the format is true of it.
 */
export async function buildBlankWorkbook(courseId) {
  const course = getCourse(courseId);
  if (!course) throw unknownCourse(courseId);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'BrightMinds';
  wb.created = new Date();
  writeSheet(wb, 'Students', []);

  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    filename: filenameFor(course, '-BLANK-TEST'),
    courseId: course.id,
    courseTitle: course.title,
    tabs: wb.worksheets.map((s) => s.name),
  };
}
