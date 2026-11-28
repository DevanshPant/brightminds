export type ReviewSource = 'ahilyanagar' | 'karad' | 'online';

export type Review = {
  id: string;
  name: string;
  /** e.g. "Parent" or "Class 12 student". Optional. */
  role?: string;
  source: ReviewSource;
  /** 4 or 5. Lower ratings are not shown on the strip. */
  rating: number;
  text: string;
  /** The person agreed to this being shown. */
  consent: boolean;
  /** Where it was collected, e.g. "Google review" or "WhatsApp message". */
  from: string;
};

export const SOURCES: ReviewSource[];
export const SOURCE_LABELS: Record<ReviewSource, string>;
export function bylineFor(review: Pick<Review, 'role' | 'source'>): string;
export const MIN_TEXT: number;
export const MAX_TEXT: number;
export const MIN_REVIEWS_TO_SHOW: number;
export function hasLongDash(text: string): boolean;
export function reviewProblems(review: unknown): string[];
export function isPublishable(review: unknown): boolean;
export function publishable(reviews: unknown[]): Review[];
export function listProblems(reviews: unknown[]): { id: string; problem: string }[];
export function marqueeSeconds(count: number, secondsPerCard?: number): number;
