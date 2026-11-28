import { useEffect, useState } from 'react';

/**
 * The page's idea of "now", corrected to the server's clock.
 *
 * One request to /api/time works out how far the visitor's device is off and
 * every countdown on the page then applies that correction, so they all agree
 * with each other and with the real date. Half the round trip is added back,
 * which is close enough for a clock that shows seconds.
 *
 * If the request fails the device clock is used as is: a countdown that is a
 * little off beats one that does not appear.
 */
let offsetMs = 0;
let syncing: Promise<void> | null = null;

export const serverNow = () => Date.now() + offsetMs;

const syncServerClock = () => {
  if (!syncing) {
    syncing = (async () => {
      try {
        const sentAt = Date.now();
        const res = await fetch('/api/time', { cache: 'no-store' });
        const receivedAt = Date.now();
        if (!res.ok) return;
        const { now } = await res.json();
        if (typeof now === 'number' && Number.isFinite(now)) {
          offsetMs = now + (receivedAt - sentAt) / 2 - receivedAt;
        }
      } catch {
        // Fall back to the device clock.
      }
    })();
  }
  return syncing;
};

/**
 * Re-renders every second, lined up with the start of each second so the
 * digits change together rather than drifting through the second.
 */
export const useServerNow = () => {
  const [now, setNow] = useState(serverNow);

  useEffect(() => {
    let interval: number | undefined;
    let cancelled = false;

    void syncServerClock().then(() => {
      if (!cancelled) setNow(serverNow());
    });

    const timeout = window.setTimeout(() => {
      setNow(serverNow());
      interval = window.setInterval(() => setNow(serverNow()), 1000);
    }, 1000 - (serverNow() % 1000));

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      if (interval) window.clearInterval(interval);
    };
  }, []);

  return now;
};
