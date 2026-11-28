import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { COURSES, formatINR } from '@/config/course';
import { useCourseStats } from '@/hooks/useCourseStats';
import BatchCountdown from '@/components/BatchCountdown';

/**
 * The strip across the very top of the site, announcing the newest course.
 *
 * It names the first active course in the catalogue, so launching the next one
 * is a matter of putting it at the top of src/config/course.ts rather than
 * editing this file.
 *
 * Where it mentions seats, the number is the real one, counted from paid
 * enrolments. It appears only once the count has loaded and only while the
 * batch is genuinely close to full, so it cannot sit there as permanent
 * pressure that nobody checks.
 */
const AnnouncementBar = () => {
  const course = COURSES.find((c) => c.active);
  const stats = useCourseStats();

  if (!course) return null;

  const stat = stats?.[course.id];
  const nearlyFull =
    stat?.seatsLeft != null && stat.seatsLeft > 0 && stat.seatsLeft <= Math.ceil((stat.seatCap || 0) * 0.25);

  return (
    <div className="bg-gradient-accent text-foreground">
      <Link
        to={`/courses/${course.slug}`}
        className="block max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 group"
      >
        <p className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center text-xs sm:text-sm font-bold">
          <span className="uppercase tracking-wide">{course.title}</span>
          <span aria-hidden="true" className="opacity-50">
            ·
          </span>
          <span>{formatINR(course.price)}</span>
          {course.startsOnISO ? (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <BatchCountdown
                startsOnISO={course.startsOnISO}
                startsOn={course.startsOn}
                variant="bar"
              />
            </>
          ) : course.startsOn ? (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <span>Starts {course.startsOn}</span>
            </>
          ) : null}
          {stat?.full ? (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <span>Batch full</span>
            </>
          ) : nearlyFull ? (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <span>
                {stat.seatsLeft} seat{stat.seatsLeft === 1 ? '' : 's'} left
              </span>
            </>
          ) : null}
          <span className="inline-flex items-center gap-1 underline underline-offset-2 group-hover:gap-2 transition-all">
            Start your mission
            <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </p>
      </Link>
    </div>
  );
};

export default AnnouncementBar;
