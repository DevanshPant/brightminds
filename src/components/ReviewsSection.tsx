import { useMemo } from 'react';
import { Star } from 'lucide-react';
import { useScrollAnimation } from '@/hooks/useScrollAnimation';
import ReviewsMarquee from '@/components/ReviewsMarquee';
import { MIN_REVIEWS_TO_SHOW, publishable, type Review } from '@/lib/reviewRules';
import reviewData from '@/data/reviews.json';

/**
 * What students and parents say, across both branches and the online course.
 *
 * Every review comes from src/data/reviews.json and has to pass
 * reviewRules.publishable(): a real name, a positive rating, consent recorded,
 * where it was collected, and no long dashes. Anything that fails is dropped
 * here, and npm run check:reviews fails the build for it, so a bad entry is
 * caught before it can reach the page.
 *
 * The whole section stays hidden until there are enough reviews for the strip
 * to look right. An empty or half-empty "reviews" band would say more against
 * the school than no band at all.
 */
const ReviewsSection = ({ reviews = reviewData as unknown[] }: { reviews?: unknown[] }) => {
  const { ref: sectionRef, isVisible } = useScrollAnimation<HTMLElement>();
  const shown: Review[] = useMemo(() => publishable(reviews), [reviews]);

  if (shown.length < MIN_REVIEWS_TO_SHOW) return null;

  return (
    <section
      id="reviews"
      ref={sectionRef}
      className="py-20 sm:py-24 lg:py-28 bg-background relative overflow-hidden"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div
          className={`text-center max-w-3xl mx-auto mb-8 sm:mb-10 transition-all duration-700 ${
            isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10'
          }`}
        >
          <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/15 text-sm font-medium text-foreground mb-4">
            <Star className="w-4 h-4" aria-hidden="true" />
            Reviews
          </span>
          <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold text-foreground mb-4 uppercase">
            In Their Own Words
          </h2>
          <p className="text-base sm:text-lg text-muted-foreground leading-relaxed">
            From students and parents at our Ahilyanagar and Karad branches, and from the online
            course. Tap any review to read it in full.
          </p>
        </div>
      </div>

      <ReviewsMarquee reviews={shown} />
    </section>
  );
};

export default ReviewsSection;
