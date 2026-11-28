import { useEffect, useState } from 'react';

/**
 * All the page is told about a course: whether its batch has filled.
 *
 * Enrolment numbers are not public, so they are not here. If the request fails
 * the page behaves as though no batch is full, which is the safe direction:
 * checkout itself still refuses a full batch.
 */
export type CourseStat = {
  full: boolean;
};

export const useCourseStats = () => {
  const [stats, setStats] = useState<Record<string, CourseStat> | null>(null);

  useEffect(() => {
    let cancelled = false;

    fetch('/api/course-stats')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        if (!cancelled) setStats(data.courses || null);
      })
      .catch((err) => {
        console.warn('Could not load course status:', err);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return stats;
};
