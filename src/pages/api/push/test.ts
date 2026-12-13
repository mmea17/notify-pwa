import type { APIRoute } from 'astro';
import { getDB, getEnv } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { sendPushToUser } from '@/lib/push';

export const POST: APIRoute = async (context) => {
  try {
    const db = getDB(context);
    const env = getEnv(context);
    const session = await getCurrentSession(context, db);
    if (!session) {
      return new Response(JSON.stringify({ error: 'غير مصرح' }), { status: 401 });
    }

    const body = await context.request.json().catch(() => ({}));
    const testType = body.type || 'prayer'; // 'prayer' or 'focus'

    let payload;
    if (testType === 'prayer') {
      payload = {
        title: '🕌 تجربة تذكير العصر',
        body: 'كده التذكير وصلك! وقت الصلاة هتقدر تسجّلها أو تأجّل التذكير من هنا.',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: {
          type: 'prayer_post',
          prayer: 'asr',
          prayerId: 'asr-' + new Date().toISOString().split('T')[0],
          url: '/'
        },
        actions: [
          { action: 'prayed', title: 'صليت ✅' },
          { action: 'snooze_15', title: 'فكّرني بعد ١٥ د ⏰' }
        ]
      };
    } else {
      payload = {
        title: '🎯 جرّب تذكير التركيز',
        body: 'خد نفس، واشرب شوية ميّه. جاهز تكمّل الخطوة اللي بدأت فيها؟',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: {
          type: 'window_message',
          url: '/'
        },
        actions: [
          { action: 'focused', title: 'مركّز 💪' },
          { action: 'done', title: 'أنجزت 🎉' }
        ]
      };
    }

    const result = await sendPushToUser(db, env, session.user.id, payload);

    if (result.total === 0) {
      return new Response(JSON.stringify({
        error: 'فعّل الإشعارات على جهازك الأول، وبعدها جرّب تبعت لنفسك تذكير.'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({
      success: true,
      message: `بعتنا الإشعار التجريبي لـ ${result.sent} من ${result.total} جهاز.`
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error?.message || 'فشل إرسال الإشعار التجريبي' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};
