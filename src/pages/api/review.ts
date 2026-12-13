import type { APIRoute } from 'astro';
import { getDB } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { getCountryTimezone } from '@/lib/countries';
import { calculateDailyPrayers, getLocalDateString } from '@/lib/prayer';
import { progress, reviewTarget, dayNumber, dateOf } from '@/lib/progress';
import { review } from '@/lib/review';

export const GET: APIRoute = async (context) => {
  const db = getDB(context);
  const session = await getCurrentSession(context, db);
  if (!session) return new Response(null, { status: 401 });
  const s = session.settings;
  const zone = getCountryTimezone(s.country);
  const now = new Date();
  const today = getLocalDateString(now, zone);
  const target = reviewTarget(context.url.searchParams.get('date') || today, today);
  const daily = calculateDailyPrayers(
    s.latitude,
    s.longitude,
    s.calculation_method,
    s.madhab,
    new Date(target.date + 'T10:00:00Z'),
    s.pre_prayer_mins,
    s.post_prayer_mins,
    zone,
  );
  const state = await progress(db, session.user.id, target.date, zone);
  return Response.json(
    {
      ...target,
      days: [0, 1, 2, 3].map((i) => dateOf(dayNumber(today) - i)),
      ...review(state, daily, zone, now.getTime()),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
};
