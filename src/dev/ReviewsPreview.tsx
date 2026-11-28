import ReviewsSection from '@/components/ReviewsSection';
import { SAMPLES } from '@/dev/sampleReviews';

/**
 * LAYOUT CHECK ONLY. Reachable at /dev/reviews while running `npm run dev`.
 * See sampleReviews.ts: everything shown here is placeholder text, and none of
 * it ships, because App.tsx only imports this file when import.meta.env.DEV.
 */
const ReviewsPreview = () => (
  <div className="min-h-screen bg-background py-10">
    <ReviewsSection reviews={SAMPLES} />
  </div>
);

export default ReviewsPreview;
