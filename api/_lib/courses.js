/**
 * Server-side course catalogue - the ONLY authority on price.
 * The client never sends an amount; it sends a courseId and the server
 * looks the price up here.
 *
 * ⚠ Keep `id`, `title` and `price` in sync with src/config/course.ts.
 *    `npm run check:courses` verifies this.
 */
export const COURSES = {
  'nda-mission-4-months': {
    id: 'nda-mission-4-months',
    title: 'NDA Mission 4 Months',
    price: 499, // ₹ INR
    currency: 'INR',
    /**
     * Real seat cap. The server counts paid enrolments against it and refuses
     * checkout once it is reached. Set above the expected 100 so the cap is
     * not what turns away the hundredth student. It is checked when a payment
     * is started, not when it completes, so a burst right at the limit can
     * overshoot by a few; paid students are never refused afterwards. Server-only: it is not in the frontend
     * bundle, and the public stats API reveals only whether the batch is full.
     */
    seatCap: 150,
    /** Each course has its own WhatsApp community. */
    whatsappEnv: 'WHATSAPP_COMMUNITY_LINK_NDA_MISSION',
  },
  'nda-1-april-2027': {
    id: 'nda-1-april-2027',
    title: 'NDA (I) April 2027',
    price: 499, // ₹ INR
    currency: 'INR',
    whatsappEnv: 'WHATSAPP_COMMUNITY_LINK',
  },
};

export const getCourse = (courseId) => COURSES[courseId] || null;

/** Razorpay works in the smallest currency unit. */
export const toPaise = (rupees) => Math.round(Number(rupees) * 100);

/** Quotes are .env syntax; a dashboard stores them literally. */
const env = (name) => {
  const raw = (process.env[name] || '').trim();
  return (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
    ? raw.slice(1, -1).trim()
    : raw;
};

/**
 * The WhatsApp invite for one course's community.
 *
 * There is deliberately no fallback to another course's link. Sending a
 * student into the wrong group is worse than sending none: the missing link
 * shows up on /api/health and can be sent later with npm run send:whatsapp-link,
 * whereas a wrong one puts a stranger in a group they did not pay for.
 */
export const whatsappLinkFor = (courseId) => {
  const course = getCourse(courseId);
  if (!course?.whatsappEnv) return null;
  return env(course.whatsappEnv) || null;
};
