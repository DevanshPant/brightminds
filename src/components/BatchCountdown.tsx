import { CalendarClock } from 'lucide-react';
import { useServerNow } from '@/hooks/useServerClock';

/**
 * A live countdown to the day a batch starts, ticking every second.
 *
 * The urgency here needs no qualification: the date is real, it is the same
 * date printed on the course page, and it runs against the server's clock
 * rather than the visitor's device, so every visitor sees the same moment.
 *
 * It disappears once the batch has started instead of resetting itself, which
 * is the difference between a deadline and a trick.
 */
const parseStart = (iso: string) => {
  // A bare date means midnight in India, not midnight wherever the visitor is.
  const value = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00+05:30` : iso;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

const pad = (n: number) => String(n).padStart(2, '0');

type Props = {
  startsOnISO: string;
  startsOn?: string;
  /** `bar` for the thin strip at the top, `card` for the course card. */
  variant?: 'bar' | 'card';
};

const BatchCountdown = ({ startsOnISO, startsOn, variant = 'card' }: Props) => {
  const now = useServerNow();
  const start = parseStart(startsOnISO);
  if (start === null) return null;

  const left = start - now;
  if (left <= 0) return null;

  const total = Math.floor(left / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (variant === 'bar') {
    return (
      <span className="tabular-nums">
        Starts in {days}d {pad(hours)}h {pad(minutes)}m {pad(seconds)}s
      </span>
    );
  }

  const closing = days < 14;
  const units = [
    { value: days, label: days === 1 ? 'Day' : 'Days' },
    { value: hours, label: 'Hours' },
    { value: minutes, label: 'Mins' },
    { value: seconds, label: 'Secs' },
  ];

  return (
    <div
      className={`rounded-2xl px-4 py-3.5 mb-5 ${
        closing ? 'bg-amber-50 border border-amber-200' : 'bg-secondary/50'
      }`}
      role="timer"
      aria-live="off"
      aria-label={`Batch starts in ${days} days, ${hours} hours and ${minutes} minutes`}
    >
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide mb-2.5">
        <CalendarClock className={`w-4 h-4 shrink-0 ${closing ? 'text-amber-600' : 'text-primary'}`} />
        <span className={closing ? 'text-amber-900' : 'text-foreground'}>Batch starts in</span>
        {startsOn && (
          <span className="font-medium normal-case tracking-normal text-muted-foreground">
            · {startsOn}
          </span>
        )}
      </p>

      <div className="grid grid-cols-4 gap-2">
        {units.map(({ value, label }) => (
          <div key={label} className="rounded-xl bg-background/80 py-2 text-center">
            <span
              className={`block font-display text-2xl sm:text-3xl font-bold leading-none tabular-nums ${
                closing ? 'text-amber-900' : 'text-foreground'
              }`}
            >
              {label === 'Days' || label === 'Day' ? value : pad(value)}
            </span>
            <span className="block text-[10px] sm:text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mt-1">
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default BatchCountdown;
