import { useEffect, useState } from 'react';

export type CourseStat = {
  enrolled: number;
  recent?: number;
  recentDays?: number;
  seatCap: number | null;
  seatsLeft: number | null;
  full: boolean;
};

/**
 * Real enrolment numbers for the public course cards.
 *
 * These come from paid enrolments in the database, so a card never claims a
 * student who does not exist. If the request fails the card simply shows no
 * numbers, which is the right failure: silence rather than a made-up figure.
 */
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
        console.warn('Could not load course numbers:', err);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return stats;
};
