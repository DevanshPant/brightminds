import { applyCors, fail } from './_lib/http.js';
import { requireUser } from './_lib/firebaseAdmin.js';
import { buildCourseWorkbook } from './_lib/workbook.js';
import { getCourse } from './_lib/courses.js';

const adminEmails = () =>
  String(process.env.VITE_ADMIN_EMAILS || process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/**
 * GET /api/admin-export?course=<course id>
 * Auth: Firebase ID token belonging to an allowlisted admin.
 *
 * Returns that course's student spreadsheet - the same file the admin receives
 * attached to an enrolment email for that course, built by the same function.
 * Every course has its own sheet, so the course has to be named: guessing one
 * would hand over the wrong course's students.
 */
export default async function handler(req, res) {
  if (applyCors(req, res)) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: `Method ${req.method} not allowed` });
  }

  let user;
  try {
    user = await requireUser(req);
  } catch (error) {
    return fail(res, error.status || 401, error.message, error.cause);
  }

  const email = String(user.email || '').toLowerCase();
  const allowed = adminEmails();

  // Verified email only - an unverified account claiming an admin address
  // must not be able to download every student's contact details.
  if (!email || !user.email_verified || !allowed.includes(email)) {
    return fail(res, 403, 'This export is restricted to administrators.');
  }

  const courseId = String(req.query?.course || '').trim();
  if (!courseId) return fail(res, 400, 'Say which course: /api/admin-export?course=<course id>.');
  if (!getCourse(courseId)) return fail(res, 400, `Unknown course "${courseId}".`);

  try {
    const { buffer, filename } = await buildCourseWorkbook(courseId);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (error) {
    return fail(res, 500, 'Could not build the spreadsheet.', error);
  }
}
