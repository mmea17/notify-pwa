import type { Env } from './db';
import { sendPushToUser } from './push';
import { progress } from './progress';
import { encouragement, review, summaryMessage } from './review';
import type { DayPrayers } from './prayer';

type Payload = Parameters<typeof sendPushToUser>[3];

// A unique insert claims the logical delivery before sending to all subscribed devices.
export async function claim(db: D1Database, user: string, date: string, item: string, slot: string) {
  const result = await db
    .prepare('INSERT OR IGNORE INTO reminder_delivery(user_id,day,item,slot) VALUES(?,?,?,?)')
    .bind(user, date, item, slot)
    .run();
  return result.meta.changes === 1;
}
// A definite failure on every device is safe to retry. Keep successful claims,
// including partial successes, so a working device never gets a second copy.
async function release(
  db: D1Database,
  user: string,
  date: string,
  item: string,
  slot: string,
  first = false,
) {
  await db
    .prepare(
      "DELETE FROM reminder_delivery WHERE user_id=? AND day=? AND item=? AND (slot=? OR (slot='first' AND ?=1))",
    )
    .bind(user, date, item, slot, +first)
    .run();
}

export async function sendDaily(
  db: D1Database,
  env: Env,
  user: string,
  date: string,
  zone: string,
  daily: DayPrayers,
  now: number,
) {
  if (!(await claim(db, user, date, 'summary', 'daily'))) return false;
  let state;
  try {
    state = await progress(db, user, date, zone);
  } catch (error) {
    await release(db, user, date, 'summary', 'daily');
    throw error;
  }
  const message = summaryMessage(review(state, daily, zone, now));
  const result = await sendPushToUser(db, env, user, {
    ...message,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: 'summary-' + date,
    data: { type: 'daily_summary', date, url: '/#review/' + date },
  });
  if (!result.sent) await release(db, user, date, 'summary', 'daily');
  return result.sent > 0;
}

export async function sendReminder(
  db: D1Database,
  env: Env,
  user: string,
  day: string,
  zone: string,
  slot: string,
  payload: Payload,
) {
  const data = payload.data!;
  const prayer = !!data.prayer;
  const id = data.prayer || data.routineId;
  const key = (prayer ? 'p:' : 'r:') + id;
  if (!(await claim(db, user, day, key, slot))) return false;
  data.date = day;
  data.userId = user;
  let first = false;
  if (data.type !== 'window_message') {
    first = await claim(db, user, day, key, 'first');
    if (first && data.type !== 'prayer_snooze') {
      const state = await progress(db, user, day, zone);
      const intro = encouragement(state, id);
      if (intro) payload.body = intro + '\n' + payload.body;
    }
    const completed = prayer
      ? await db
          .prepare(
            "SELECT 1 FROM prayers_log WHERE user_id=? AND date=? AND prayer=? AND status IN ('prayed','qadaa')",
          )
          .bind(user, day, id)
          .first()
      : await db
          .prepare(
            "SELECT 1 FROM routines_log WHERE user_id=? AND date=? AND routine_id=? AND status='completed'",
          )
          .bind(user, day, id)
          .first();
    if (completed) return false;
  }
  const result = await sendPushToUser(db, env, user, payload);
  if (!result.sent) await release(db, user, day, key, slot, first);
  return result.sent > 0;
}
