import { saveRoutine, validDay } from '@/lib/progress';
import type { APIRoute } from 'astro';
import { getDB } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { getLocalDateString } from '@/lib/prayer';
import { getCountryTimezone } from '@/lib/countries';

export const POST: APIRoute = async (context) => {
  try {
    const db = getDB(context);
    const session = await getCurrentSession(context, db);
    if (!session) {
      return new Response(JSON.stringify({ error: 'غير مصرح' }), { status: 401 });
    }

    const body = await context.request.json();
    const { routine_id, status, date: bodyDate } = body;

    if (!routine_id) {
      return new Response(JSON.stringify({ error: 'معرف الروتين مطلوب' }), { status: 400 });
    }

    const userSettings = await db.prepare('SELECT country FROM user_settings WHERE user_id = ?').bind(session.user.id).first();
    const userTz = getCountryTimezone((userSettings?.country as string) || 'مصر');
    const todayStr = getLocalDateString(new Date(), userTz);

    const targetDateStr = (bodyDate && /^\d{4}-\d{2}-\d{2}$/.test(bodyDate)) ? bodyDate : todayStr;
    if (!validDay(targetDateStr,todayStr)) return new Response(null,{status:400});
    await saveRoutine(db,session.user.id,routine_id,targetDateStr,todayStr,status==='completed');
    return Response.json({success:true,date:targetDateStr,status});
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error?.message }), { status: 500 });
  }
};
