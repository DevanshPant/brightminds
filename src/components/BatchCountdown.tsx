import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';

/**
 * Days left until a batch starts.
 *
 * This is the one piece of urgency on the site that needs no qualification:
 * the date is real, it is the same date printed on the course page, and it
 * arrives whether or not anybody is watching. It counts down because it is
 * genuinely running out, not because a timer makes people click.
 *
 * It disappears once the batch has started rather than resetting itself, which
 * is the difference between a deadline and a trick.
 */
const daysUntil = (iso: string) => {
  const start = new Date(`${iso}T00:00:00+05:30`).getTime();
  if (Number.isNaN(start)) return null;
  return Math.ceil((start - Date.now()) / 86400000);
};

type Props = {
  startsOnISO: string;
  startsOn?: string;
  /** `bar` for the thin strip at the top, `card` for the course card. */
  variant?: 'bar' | 'card';
};

const BatchCountdown = ({ startsOnISO, startsOn, variant = 'card' }: Props) => {
  const [days, setDays] = useState<number | null>(() => daysUntil(startsOnISO));

  // Re-check hourly so a tab left open overnight does not show yesterday.
  useEffect(() => {
    const id = window.setInterval(() => setDays(daysUntil(startsOnISO)), 3600_000);
    return () => window.clearInterval(id);
  }, [startsOnISO]);

  if (days === null || days <= 0) return null;

  const label =
    days === 1 ? 'Starts tomorrow' : `Starts in ${days} day${days === 1 ? '' : 's'}`;

  if (variant === 'bar') {
    return <span>{label}</span>;
  }

  const closing = days <= 14;

  return (
    <div
      className={`flex items-center gap-2.5 rounded-2xl px-4 py-3 mb-5 ${
        closing ? 'bg-amber-50 border border-amber-200' : 'bg-secondary/50'
      }`}
    >
      <CalendarClock
        className={`w-4 h-4 shrink-0 ${closing ? 'text-amber-600' : 'text-primary'}`}
      />
      <p className="text-sm">
        <strong className={`font-bold ${closing ? 'text-amber-900' : 'text-foreground'}`}>
          {label}
        </strong>
        {startsOn && <span className="text-muted-foreground"> · Batch begins {startsOn}</span>}
      </p>
    </div>
  );
};

export default BatchCountdown;
