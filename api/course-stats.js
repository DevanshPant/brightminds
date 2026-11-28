import { applyCors, fail, methodGuard } from './_lib/http.js';
import { adminDb } from './_lib/firebaseAdmin.js';
import { COURSES } from './_lib/courses.js';

/**
 * GET /api/course-stats
 * No auth: these are the numbers shown on the public course cards.
 *
 * Returns how many people have ACTUALLY paid for each course, counted from the
 * enrolments collection, plus the real seat cap where there is one. Nothing
 * here is invented, and nothing identifies a student: counts only, never names,
 * emails or "someone in Pune just bought this".
 *
 * Firestore's count() aggregation is used rather than reading the documents, so
 * this stays cheap enough to serve on every page load.
 */
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!methodGuard(req, res, 'GET')) return;

  try {
    const db = adminDb();

    const RECENT_DAYS = 30;
    const since = Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000;

    const entries = await Promise.all(
      Object.values(COURSES).map(async (course) => {
        // select('paidAt') asks Firestore for that one field per document, so
        // this stays cheap while letting both numbers come from one query.
        // Counting the recent ones with a range filter instead would need a
        // composite index, which is not worth owning for a figure this small.
        const snap = await db
          .collection('enrollments')
          .where('courseId', '==', course.id)
          .where('status', '==', 'paid')
          .select('paidAt')
          .limit(5000)
          .get();

        const enrolled = snap.size;

        // How many joined recently. A count, deliberately: naming students on a
        // public page would publish their data without asking, and inventing
        // names would be worse again.
        const recent = snap.docs.filter((d) => {
          const at = new Date(d.get('paidAt')).getTime();
          return !Number.isNaN(at) && at >= since;
        }).length;

        const seatCap = course.seatCap || null;

        return [course.id, {
          enrolled,
          recent,
          recentDays: RECENT_DAYS,
          seatCap,
          seatsLeft: seatCap ? Math.max(0, seatCap - enrolled) : null,
          full: seatCap ? enrolled >= seatCap : false,
        }];
      }),
    );

    // A short cache: the number moves slowly and this is on the landing page.
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ courses: Object.fromEntries(entries) });
  } catch (error) {
    return fail(res, 500, 'Could not load course numbers.', error);
  }
}
