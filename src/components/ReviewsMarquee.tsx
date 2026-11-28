import { useState, type CSSProperties } from 'react';
import { MapPin, Quote, Star, Video } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { SOURCE_LABELS, marqueeSeconds, type Review } from '@/lib/reviewRules';

const SourceIcon = ({ source }: { source: Review['source'] }) =>
  source === 'online' ? (
    <Video className="w-3.5 h-3.5" aria-hidden="true" />
  ) : (
    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
  );

const Stars = ({ rating }: { rating: number }) => (
  <span className="inline-flex gap-0.5" role="img" aria-label={`${rating} out of 5 stars`}>
    {Array.from({ length: 5 }, (_, i) => (
      <Star
        key={i}
        className={`w-4 h-4 ${i < rating ? 'fill-primary text-primary' : 'text-primary/25'}`}
        aria-hidden="true"
      />
    ))}
  </span>
);

const Initial = ({ name }: { name: string }) => (
  <span
    aria-hidden="true"
    className="w-10 h-10 shrink-0 rounded-full bg-gradient-accent flex items-center justify-center font-display font-bold text-foreground"
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

type CardProps = {
  review: Review;
  clone: boolean;
  onOpen: (review: Review) => void;
};

/** One review in the strip: a button, so it works by keyboard and by touch. */
const ReviewCard = ({ review, clone, onOpen }: CardProps) => (
  <button
    type="button"
    onClick={() => onOpen(review)}
    // The second copy of the strip only exists to make the loop seamless, so
    // it is hidden from screen readers and skipped by the Tab key.
    aria-hidden={clone || undefined}
    tabIndex={clone ? -1 : 0}
    data-clone={clone ? 'true' : undefined}
    data-review-card={review.id}
    className="group text-left shrink-0 w-[280px] sm:w-[340px] mr-4 sm:mr-5 rounded-3xl border border-primary/15 bg-background p-5 sm:p-6 shadow-golden hover:shadow-golden-lg hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-all duration-300 hover:-translate-y-1 flex flex-col"
  >
    <div className="flex items-center justify-between mb-3">
      <Stars rating={review.rating} />
      <Quote className="w-6 h-6 text-primary/25" aria-hidden="true" />
    </div>

    <p className="text-sm sm:text-[15px] leading-relaxed text-foreground/85 line-clamp-4 mb-4">
      {review.text}
    </p>

    <div className="mt-auto">
      <span className="text-xs font-semibold text-primary group-hover:underline">Read full review</span>

      <div className="flex items-center gap-3 mt-4 pt-4 border-t border-primary/10">
        <Initial name={review.name} />
        <div className="min-w-0">
          <p className="font-semibold text-sm text-foreground truncate">{review.name}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
            <SourceIcon source={review.source} />
            <span className="truncate">
              {review.role ? `${review.role} · ` : ''}
              {SOURCE_LABELS[review.source]}
            </span>
          </p>
        </div>
      </div>
    </div>
  </button>
);

type Props = {
  reviews: Review[];
};

/**
 * A strip of reviews that slides on its own, stops the moment a mouse or finger
 * is on it, and opens the complete review in an overlay when one is tapped.
 *
 * Pure: it renders whatever it is given. Deciding which reviews are fit to show
 * is reviewRules.publishable(), applied by ReviewsSection.
 */
const ReviewsMarquee = ({ reviews }: Props) => {
  const [open, setOpen] = useState<Review | null>(null);
  const [touching, setTouching] = useState(false);

  if (reviews.length === 0) return null;

  const style = { '--reviews-duration': `${marqueeSeconds(reviews.length)}s` } as CSSProperties;

  return (
    <>
      <div
        className="reviews-marquee py-4"
        // Holds the strip still while a finger is down or the overlay is open.
        // Hover and keyboard focus are handled in CSS.
        data-paused={touching || open !== null ? 'true' : 'false'}
        data-testid="reviews-marquee"
        onPointerDown={(e) => e.pointerType === 'touch' && setTouching(true)}
        onPointerUp={() => setTouching(false)}
        onPointerCancel={() => setTouching(false)}
        onPointerLeave={() => setTouching(false)}
        style={style}
      >
        <div className="reviews-track" data-testid="reviews-track">
          {[false, true].map((clone) =>
            reviews.map((review) => (
              <ReviewCard
                key={`${clone ? 'b' : 'a'}-${review.id}`}
                review={review}
                clone={clone}
                onOpen={setOpen}
              />
            )),
          )}
        </div>
      </div>

      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg rounded-3xl">
          {open && (
            <>
              <div className="flex items-center gap-1 mb-1">
                <Stars rating={open.rating} />
              </div>
              <DialogTitle className="sr-only">Review by {open.name}</DialogTitle>
              <DialogDescription asChild>
                <p
                  className="text-base sm:text-lg leading-relaxed text-foreground/90 max-h-[55vh] overflow-y-auto pr-1"
                  data-testid="review-full-text"
                >
                  {open.text}
                </p>
              </DialogDescription>

              <div className="flex items-center gap-3 pt-4 mt-2 border-t border-primary/10">
                <Initial name={open.name} />
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{open.name}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <SourceIcon source={open.source} />
                    {open.role ? `${open.role} · ` : ''}
                    {SOURCE_LABELS[open.source]}
                  </p>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ReviewsMarquee;
