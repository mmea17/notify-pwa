export const reasons = [
  'سرحان وتفكير',
  'قلة خشوع',
  'استعجال',
  'تعب أو نعاس',
  'انشغال بالموبايل',
  'مشتتات حواليّا',
];
export type Focus = { reasons: string[]; note: string };
export type FocusRow = { date: string; prayer: string; status: string; focus_json: string | null };
export const prayerNames: Record<string, string> = {
  fajr: 'الفجر',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
};
export function normalizeFocus(value: unknown): Focus | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Focus;
  return {
    reasons: reasons.filter((r) => Array.isArray(v.reasons) && v.reasons.includes(r)),
    note: typeof v.note === 'string' ? v.note.trim().slice(0, 500) : '',
  };
}
export function parseFocus(raw?: string | null): Focus | null {
  return raw ? normalizeFocus(JSON.parse(raw)) : null;
}
export function counts(rows: { status: string; focus?: unknown }[]) {
  let green = 0,
    purple = 0,
    yellow = 0;
  for (const row of rows) {
    if (row.status === 'qadaa') yellow++;
    if (row.status === 'prayed') row.focus ? purple++ : green++;
  }
  return { green, purple, yellow };
}
export function analyze(rows: FocusRow[]) {
  const entries = rows.map((r) => ({ ...r, focus: parseFocus(r.focus_json) }));
  const colors = counts(entries);
  const onTime = colors.green + colors.purple;
  const total = onTime + colors.yellow;
  const records = entries
    .filter((r) => r.status === 'prayed' && r.focus)
    .map(({ date, prayer, focus }) => ({ date, prayer, focus: focus! }));
  function rank(keys: string[], match: (r: (typeof records)[number], key: string) => boolean) {
    return keys
      .map((key) => ({ key, count: records.filter((r) => match(r, key)).length }))
      .filter((x) => x.count)
      .sort((a, b) => b.count - a.count);
  }
  return {
    ...colors,
    total,
    onTime,
    timing: total ? (100 * onTime) / total : null,
    concentration: onTime ? (100 * colors.green) / onTime : null,
    causes: rank(reasons, (r, key) => r.focus.reasons.includes(key)),
    affected: rank(Object.keys(prayerNames), (r, key) => r.prayer === key),
    records,
  };
}

let syncing: Promise<boolean> | undefined;
export function syncPrayerQueue() {
  if (syncing) return syncing;
  const key = 'offline_prayer_actions';
  const read = () => JSON.parse(localStorage.getItem(key) || '[]');
  syncing = (async () => {
    try {
      while (true) {
        const item = read()[0];
        if (!item) break;
        const res = await fetch('/api/prayers/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...item, delay_reason: item.delayReason }),
        });
        if (!res.ok) return false;
        const left = read().filter(
          (x: any) => x.prayer !== item.prayer || x.date !== item.date || x.timestamp !== item.timestamp,
        );
        if (left.length) localStorage.setItem(key, JSON.stringify(left));
        else localStorage.removeItem(key);
      }
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    syncing = undefined;
  });
  return syncing;
}
