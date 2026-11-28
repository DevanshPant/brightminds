import { applyCors, methodGuard } from './_lib/http.js';

/**
 * GET /api/time
 *
 * The server's clock, so a countdown on the page runs against real time rather
 * than whatever the visitor's phone believes. Devices drift, and some are set
 * wrong by hours, which would make a countdown disagree with the batch date
 * printed beside it.
 *
 * Never cached: a stale copy of the time is the one thing this must not serve.
 */
export default function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!methodGuard(req, res, 'GET')) return;

  res.setHeader('Cache-Control', 'no-store, max-age=0');
  return res.status(200).json({ now: Date.now() });
}
