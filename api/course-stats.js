import { applyCors, fail, methodGuard } from './_lib/http.js';
import { adminDb } from './_lib/firebaseAdmin.js';
import { COURSES } from './_lib/courses.js';

/**
 * GET /api/course-stats
 * No auth: the course cards read this to know whether a batch has filled.
 *
 * Returns ONE thing per course, whether it is full. Enrolment numbers, seat
 * caps and seats remaining are deliberately not part of the response: they are
 * not for the public, and anything this endpoint returns is visible to anyone
 * who opens the network tab. The cap is enforced where it matters, in
 * create-order, which refuses payment once a batch is full.
 */
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!methodGuard(req, res, 'GET')) return;

  try {
    const db = adminDb();

    const entries = await Promise.all(
      Object.values(COURSES).map(async (course) => {
        // A course with no cap cannot fill, so there is nothing to count.
        if (!course.seatCap) return [course.id, { full: false }];

        const snap = await db
          .collection('enrollments')
          .where('courseId', '==', course.id)
          .where('status', '==', 'paid')
          .count()
          .get();

        return [course.id, { full: snap.data().count >= course.seatCap }];
      }),
    );

    // A short cache: whether a batch is full changes rarely.
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ courses: Object.fromEntries(entries) });
  } catch (error) {
    return fail(res, 500, 'Could not load course numbers.', error);
  }
}
