import type { APIRoute } from 'astro';
import { getDB } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { getCountryTimezone } from '@/lib/countries';
import { getLocalDateString } from '@/lib/prayer';
import { dayNumber, dateOf, validDay } from '@/lib/progress';
import { analyze, type FocusRow } from '@/lib/focus';

export const GET: APIRoute = async (context) => {
  const db = getDB(context);
  const session = await getCurrentSession(context, db);
  if (!session) return new Response(null, { status: 401 });
  const today = getLocalDateString(new Date(), getCountryTimezone(session.settings.country));
  const start = context.url.searchParams.get('start') || '';
  const end = context.url.searchParams.get('end') || '';
  if (!validDay(end, today) || !validDay(start, end) || start < '1900-01-01')
    return new Response(null, { status: 400 });
  const previousStart = dateOf(dayNumber(start) * 2 - dayNumber(end) - 1);
  const previousEnd = dateOf(dayNumber(start) - 1);
  const { results } = await db
    .prepare(
      `SELECT date,prayer,status,focus_json FROM prayers_log
 WHERE user_id=? AND date BETWEEN ? AND ? AND status IN ('prayed','qadaa') ORDER BY date DESC,scheduled_time DESC`,
    )
    .bind(session.user.id, previousStart, end)
    .all<FocusRow>();
  const current = analyze(results.filter((r) => r.date >= start));
  const { records, ...previous } = analyze(results.filter((r) => r.date < start));
  return Response.json(
    { current, previous, previousStart, previousEnd },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
};
