import ReviewsSection from '@/components/ReviewsSection';
import { SOURCES, type Review } from '@/lib/reviewRules';

/**
 * LAYOUT CHECK ONLY. Reachable at /dev/reviews while running `npm run dev`.
 *
 * Every entry below is placeholder text for testing how the strip slides,
 * pauses, truncates and opens, not a review by anybody. They exist so the
 * behaviour can be checked before real reviews have been collected, and they
 * never reach the site: App.tsx only imports this file when import.meta.env.DEV
 * is true, and npm run check:reviews fails if the marker below is found in the
 * production bundle.
 */
export const SAMPLE_MARKER = 'LAYOUT-SAMPLE-NOT-A-REVIEW';

const FILLER =
  'This line only fills the card so the clamp and the full text overlay can be checked. ';

const sample = (n: number): Review => ({
  id: `sample-${n}`,
  name: `Sample Name ${n}`,
  role: n % 2 ? 'Sample role' : undefined,
  source: SOURCES[n % SOURCES.length],
  rating: n % 5 === 0 ? 4 : 5,
  // Varying lengths, so short, clamped and very long cards all appear.
  text: `${SAMPLE_MARKER} ${n}. ${FILLER.repeat(1 + (n % 6) * 2)}END-${n}`.trim(),
  consent: true,
  from: 'layout test',
});

const SAMPLES = Array.from({ length: 12 }, (_, i) => sample(i + 1));

const ReviewsPreview = () => (
  <div className="min-h-screen bg-background py-10">
    <p className="mx-4 mb-8 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive text-center">
      Layout test with placeholder text. None of these are real reviews.
    </p>
    <ReviewsSection reviews={SAMPLES} />
  </div>
);

export default ReviewsPreview;
