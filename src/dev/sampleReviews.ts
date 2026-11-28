import { SOURCES, type Review } from '@/lib/reviewRules';

/**
 * PLACEHOLDER TEXT FOR LAYOUT CHECKS. Not reviews, not by anybody.
 *
 * Lets the reviews strip be seen in place before real ones have been collected:
 * add ?sample-reviews to the homepage while running `npm run dev`, or open
 * /dev/reviews. Both routes only exist when import.meta.env.DEV is true, so this
 * file is dropped from a production build, and npm run check:reviews fails if
 * the marker below turns up in dist/.
 *
 * The lengths are deliberately mixed, from a few words to near the 600
 * character limit, because the strip has to cope with both: a card clamps at
 * four lines and the overlay shows the whole text.
 */
export const SAMPLE_MARKER = 'LAYOUT-SAMPLE-NOT-A-REVIEW';

const FILLER = 'This line only fills the card so the clamp and the full text overlay can be checked. ';

/** Characters of filler per sample, cycling short, medium and long. */
const LENGTHS = [0, 90, 260, 0, 520, 160, 40, 590, 120, 0, 380, 70];

const build = (n: number): Review => {
  const target = LENGTHS[(n - 1) % LENGTHS.length];
  const head = `${SAMPLE_MARKER} ${n}.`;
  let body = '';
  while (body.length < target) body += FILLER;
  // Trim to the target, always leaving a visible end marker for the overlay test.
  const text = `${head} ${body.slice(0, Math.max(0, target - head.length))}`.trim();
  const full = `${text} END-${n}`.slice(0, 600);
  return {
    id: `sample-${n}`,
    name: `Sample Name ${n}`,
    role: n % 2 ? 'Sample role' : undefined,
    source: SOURCES[n % SOURCES.length],
    rating: n % 5 === 0 ? 4 : 5,
    text: full.length < 20 ? `${full} (short sample)` : full,
    consent: true,
    from: 'layout test',
  };
};

export const SAMPLES: Review[] = Array.from({ length: 12 }, (_, i) => build(i + 1));
