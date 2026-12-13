import {counts,type Focus} from './focus';
import { getLocalDateString } from './prayer';

export const prayers = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const dayNumber = (date: string) => Date.parse(date + 'T00:00:00Z') / 86400000;
export const dateOf = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);
export function validDay(date: string, today: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(dayNumber(date)) &&
    dateOf(dayNumber(date)) === date &&
    date <= today
  );
}
export function reviewTarget(date: string, today: string) {
  const expired = validDay(date, today) && dayNumber(today) - dayNumber(date) > 3;
  return { date: !expired && validDay(date, today) ? date : today, expired };
}

// Calendar days, not elapsed hours: a DST transition must not change eligibility.
export function saveRoutine(
  db: D1Database,
  user: string,
  id: string,
  date: string,
  today: string,
  done: boolean,
) {
  const status = done ? 'completed' : 'pending';
  return db
    .prepare(
      `
    INSERT INTO routines_log(id,user_id,routine_id,date,status,completed_at,eligible)
    SELECT ?,?,?,?, ?,CASE WHEN ? THEN CURRENT_TIMESTAMP END,?
    WHERE EXISTS (SELECT 1 FROM time_windows WHERE id=? AND user_id=?)
    ON CONFLICT(user_id,routine_id,date) DO UPDATE SET
      status=excluded.status, completed_at=excluded.completed_at,
      eligible=excluded.eligible, next_reminder_at=NULL
    WHERE routines_log.status != excluded.status
  `,
    )
    .bind(
      'rotlog-' + user + '-' + date + '-' + id,
      user,
      id,
      date,
      status,
      +done,
      +(dayNumber(today) - dayNumber(date) <= 3),
      id,
      user,
    )
    .run();
}

export function savePrayer(
  db: D1Database,
  user: string,
  key: string,
  date: string,
  today: string,
  status: string,
  reason: string | null,
  fromPush = false,
  focus?: Focus | null,
) {
  return db
    .prepare(
      `
    INSERT INTO prayers_log(id,user_id,date,prayer,status,scheduled_time,responded_at,delay_reason,eligible,focus_json)
    VALUES(?,?,?,?,?,CURRENT_TIMESTAMP,CASE WHEN ? != 'pending' THEN CURRENT_TIMESTAMP END,?,?,?)
    ON CONFLICT(user_id,date,prayer) DO UPDATE SET
      status=excluded.status, focus_json=excluded.focus_json, delay_reason=excluded.delay_reason, next_reminder_at=NULL,
      responded_at=CASE WHEN prayers_log.status IN ('prayed','qadaa') AND excluded.status!='pending'
        THEN prayers_log.responded_at ELSE excluded.responded_at END,
      eligible=CASE WHEN prayers_log.status IN ('prayed','qadaa') THEN prayers_log.eligible ELSE excluded.eligible END
    WHERE ?=0 OR prayers_log.status NOT IN ('prayed','qadaa')
  `,
    )
    .bind(
      'prayer-' + user + '-' + date + '-' + key,
      user,
      date,
      key,
      status,
      status,
      reason,
      +(dayNumber(today) - dayNumber(date) <= 3),
      status==='prayed' && focus ? JSON.stringify(focus) : null,
      +fromPush,
    )
    .run();
}

export function series(days: number[], today: number) {
  let last = -Infinity,
    current = 0,
    best = 0;
  for (const n of [...new Set(days)].sort((a, b) => a - b)) {
    if (n > today) break;
    current = n === last + 1 ? current + 1 : 1;
    best = Math.max(best, current);
    last = n;
  }
  return {
    current: last < today - 1 ? 0 : current,
    best,
    gap: Number.isFinite(last) ? Math.max(0, today - last - 1) : 0,
    last,
  };
}

type Change = { day: number; active: boolean; instant: string };
export type Routine = {
  id: string;
  icon: string;
  name: string;
  routine_type: string;
  is_active: number;
  created_at: string;
  start_time: string;
  end_time: string;
  timing_type: string;
  start_prayer: string;
  start_offset_mins: number;
};
type Entry = {
  date: string;
  item: string;
  status: string;
  eligible: number;
  at_time: string | null;
  reason: string | null;
  focus_json:string|null;
};
export function buildProgress(
  entries: Entry[],
  windows: Routine[],
  changes: Map<string, Change[]>,
  date: string,
  zone: string,
) {
  const today = dayNumber(date);
  const items = new Map<string, Entry>();
  const times = new Map<string, string | null>();
  const byItem = new Map<string, number[]>();
  const activity: number[] = [],
    sequence: number[] = [];
  const fromUTC = (s: string) =>
    dayNumber(getLocalDateString(new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'), zone));
  const starts = new Map(windows.map((w) => [w.id, fromUTC(w.created_at)]));
  function active(w: Routine, n: number) {
    if (n < starts.get(w.id)!) return false;
    const history = changes.get(w.id);
    if (!history?.length) return !!w.is_active;
    return history.find((c) => c.day <= n)?.active ?? !history[history.length - 1].active;
  }
  for (const row of entries) {
    const n = dayNumber(row.date);
    if (n > today) continue;
    if (n === today) items.set(row.item, row);
    if (!row.eligible) continue;
    times.set(row.item + ':' + n, row.at_time);
    activity.push(n);
    const index = prayers.indexOf(row.item);
    if (index >= 0) sequence.push(n * 5 + index);
    const days = byItem.get(row.item) || [];
    days.push(n);
    byItem.set(row.item, days);
  }
  const stats: Record<string, ReturnType<typeof series>> = {};
  for (const key of prayers) stats[key] = series(byItem.get(key) || [], today);
  for (const w of windows) {
    const history = changes.get(w.id) || [];
    const resets = history.filter((c) => c.active && c.day <= today);
    const days = byItem.get(w.id) || [];
    // Each activation starts a separate run. Preserve records from earlier runs.
    const groups = new Map<number, number[]>();
    for (const n of days) {
      const recorded = times.get(w.id + ':' + n);
      const start = resets.find((c) => c.day < n || (c.day === n && recorded && recorded >= c.instant));
      const bucket = start?.day ?? -Infinity;
      const group = groups.get(bucket) || [];
      group.push(n);
      groups.set(bucket, group);
    }
    const start = resets[0];
    const currentDays = groups.get(start?.day ?? -Infinity) || [];
    const stat = series(currentDays, today);
    for (const group of groups.values()) stat.best = Math.max(stat.best, series(group, today).best);
    if (!active(w, today)) stat.current = 0;
    const created = starts.get(w.id) ?? today;
    if (!currentDays.length && !groups.size && !resets.length && created < today) stat.gap = today - created;
    if (!currentDays.length && start) stat.gap = today - start.day;
    stats[w.id] = stat;
  }
  const general = series(activity, today);
  const previous = series(
    activity.filter((n) => n < today),
    today,
  );
  // A pending prayer today only creates a gap when a later one is recorded or the day closes.
  const prayerRun = series(sequence, Math.max(today * 5 - 1, ...sequence.filter((n) => n >= today * 5)));
  if (prayerRun.last < today * 5 - 1) prayerRun.current = 0;
  const runColors=counts(entries.filter(row=>{
    const i=prayers.indexOf(row.item);
    const position=dayNumber(row.date)*5+i;
    return row.eligible && i>=0 && position<=prayerRun.last && position>prayerRun.last-prayerRun.current;
  }).map(row=>({status:row.status,focus:row.focus_json})));
  return {
    runColors,
    items,
    stats,
    active,
    general,
    prayerRun,
    returned: general.last === today && previous.gap > 0,
    previousGap: previous.gap,
    windows,
  };
}

export async function progress(db: D1Database, user: string, date: string, zone: string) {
  const [logs, windows, events] = await db.batch([
    db
      .prepare(
        `SELECT date,prayer item,status,eligible,responded_at at_time,delay_reason reason,focus_json
      FROM prayers_log WHERE user_id=? AND date<=? AND status IN ('prayed','qadaa')
      UNION ALL SELECT date,routine_id,status,eligible,completed_at,NULL,NULL FROM routines_log
      WHERE user_id=? AND date<=? AND status='completed'`,
      )
      .bind(user, date, user, date),
    db
      .prepare(
        "SELECT * FROM time_windows WHERE user_id=? AND routine_type!='continuous' ORDER BY created_at",
      )
      .bind(user),
    db
      .prepare(
        `SELECT c.* FROM routine_changes c JOIN time_windows w ON c.routine_id=w.id
      WHERE w.user_id=? ORDER BY c.id DESC`,
      )
      .bind(user),
  ]);
  const changes = new Map<string, Change[]>();
  for (const ev of events.results as any[]) {
    const list = changes.get(ev.routine_id) || [];
    list.push({
      active: !!ev.active,
      instant: ev.changed_at,
      day: dayNumber(getLocalDateString(new Date(ev.changed_at.replace(' ', 'T') + 'Z'), zone)),
    });
    changes.set(ev.routine_id, list);
  }
  return buildProgress(
    logs.results as unknown as Entry[],
    windows.results as unknown as Routine[],
    changes,
    date,
    zone,
  );
}
