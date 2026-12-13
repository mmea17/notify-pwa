import React, { useEffect, useState } from 'react';
import { analyze, prayerNames, type Focus } from '@/lib/focus';
import { PrayerActionModal } from './PrayerActionModal';
type Stats = ReturnType<typeof analyze>;
type Pair = { current: Stats; previous: Omit<Stats, 'records'>; previousStart: string; previousEnd: string };
const back = (day: string, n: number) => new Date(Date.parse(day) - n * 86400000).toISOString().slice(0, 10);
function Metric({
  title,
  value,
  old,
  n,
  total,
}: {
  title: string;
  value: number | null;
  old: number | null;
  n: number;
  total: number;
}) {
  const delta = value !== null && old !== null ? Number((value - old).toFixed(1)) : null;
  return (
    <div className="rounded-2xl bg-slate-950/60 p-4 space-y-2">
      <div className="flex items-center justify-between">
        <b>{title}</b>
        <strong className="text-xl" dir="ltr">
          {value === null ? '—' : Number(value.toFixed(1)) + '%'}
        </strong>
      </div>
      <div className="h-2 rounded-full bg-slate-700 overflow-hidden">
        <div className="h-full bg-violet-400 rounded-full" style={{ width: (value || 0) + '%' }} />
      </div>
      <div className="text-xs text-slate-300">
        {total ? n + ' من ' + total : 'لسه مفيش تسجيلات كفاية'} ·{' '}
        {old === null ? 'مفيش بيانات سابقة' : 'السابق ' + Number(old.toFixed(1)) + '٪'}
      </div>
      {delta !== null && (
        <div className={delta < 0 ? 'text-amber-300' : 'text-teal-300'}>
          {delta === 0 ? 'نفس النسبة' : (delta > 0 ? 'زيادة ' : 'انخفاض ') + Math.abs(delta) + ' نقطة مئوية'}
        </div>
      )}
    </div>
  );
}
export function FocusInsights({
  today,
  revision,
  onChanged,
}: {
  today: string;
  revision: unknown;
  onChanged: () => void;
}) {
  const [days, setDays] = useState(30);
  const [from, setFrom] = useState(''),
    [to, setTo] = useState('');
  const start = days && today ? back(today, days - 1) : from,
    end = days ? today : to;
  const [result, setResult] = useState<Pair | null>(null);
  const [error, setError] = useState(false),
    [reload, retry] = useState(0);
  const [selected, select] = useState<Stats['records'][number] | null>(null);
  const [saving, setSaving] = useState(false);
  const [limit, show] = useState(5);
  const valid = start && end && start <= end && end <= today && start >= '1900-01-01';
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(false);
    show(5);
    if (valid)
      fetch('/api/prayers/focus?start=' + start + '&end=' + end, {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const data = await r.json();
          if (!controller.signal.aborted) setResult(data);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError(true);
        });
    return () => controller.abort();
  }, [start, end, valid, revision, reload]);
  const current = result?.current;
  async function save(status: string, delay_reason?: string, focus?: Focus) {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const r = await fetch('/api/prayers/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: selected.date,
          prayer: selected.prayer,
          status,
          delay_reason,
          focus: focus || null,
        }),
      });
      if (!r.ok) throw Error();
      select(null);
      retry((n) => n + 1);
      onChanged();
    } catch {
      alert('التعديل ما اتحفظش. راجع اتصالك وجرّب تاني.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="rounded-3xl border border-violet-400/20 bg-slate-900 p-4 sm:p-6 space-y-4 text-sm">
      <h2 className="text-lg font-bold text-violet-200">متابعة التركيز في الصلاة</h2>
      <div className="flex flex-wrap gap-2">
        {[7, 30, 90, 365, 0].map((n) => (
          <button
            key={n}
            aria-pressed={days === n}
            onClick={() => {
              if (!n) {
                setFrom(start);
                setTo(end);
              }
              setDays(n);
            }}
            className="text-xs px-3 py-2 rounded-xl bg-slate-800 aria-pressed:bg-violet-600"
          >
            {n ? 'آخر ' + n + ' يوم' : 'فترة مخصصة'}
          </button>
        ))}
      </div>
      {!days && (
        <div className="grid grid-cols-2 gap-3">
          {['من', 'لحد'].map((label, i) => (
            <label key={label} className="min-w-0">
              {label}
              <input
                type="date"
                min="1900-01-01"
                max={today}
                value={i ? to : from}
                onChange={(e) => (i ? setTo : setFrom)(e.target.value)}
                className="block bg-slate-800 rounded-lg p-2 w-full"
              />
            </label>
          ))}
        </div>
      )}
      {!valid ? (
        <p>اختار بداية ونهاية لحد النهارده.</p>
      ) : error ? (
        <button onClick={() => retry((n) => n + 1)}>تعذّر تحميل التحليل. جرّب تاني</button>
      ) : !result || !current ? (
        <p>بنجهّز التحليل…</p>
      ) : (
        <>
          <p className="text-xs text-slate-400 leading-6">
            من {start} لحد {end} · مقارنة بالفترة من {result.previousStart} لحد {result.previousEnd}
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <Metric
              title="الالتزام بالمواعيد"
              value={current.timing}
              old={result.previous.timing}
              n={current.onTime}
              total={current.total}
            />
            <Metric
              title="التركيز في وقتها"
              value={current.concentration}
              old={result.previous.concentration}
              n={current.green}
              total={current.onTime}
            />
          </div>
          <p className="text-xs leading-5 text-slate-400">
            التركيز محسوب من الصلوات المسجّلة في وقتها. التسجيلات القديمة وزر «صلّيت» في الإشعار بيتحسبوا
            بتركيز لحد ما تعدّلهم.
          </p>
          {current.concentration!==null && result.previous.concentration!==null &&
            <p className="rounded-xl bg-violet-500/10 text-violet-100 p-3 leading-6">
             {current.concentration>result.previous.concentration?'نسبة التركيز زادت عن الفترة اللي فاتت. ربنا يثبّتك 🤲':
             current.concentration<result.previous.concentration?'لاحظت إن تركيزك قلّ؟ جرّب تاخد لحظة هدوء قبل الصلاة الجاية.':
             'نسبة التركيز ثابتة في الفترتين. ربنا يتقبّل منك 🤲'}
            </p>}
          <div className="grid sm:grid-cols-2 gap-5">
            {(['causes', 'affected'] as const).map((key) => {
              const rows = current[key],
                prev = result.previous[key];
              const keys = Array.from(new Set([...rows, ...prev].map((x) => x.key)));
              const max = Math.max(1, ...rows.map((x) => x.count), ...prev.map((x) => x.count));
              return (
                <div key={key} className="space-y-3">
                  <h3 className="font-bold">
                    {key === 'causes' ? 'أكتر الأسباب تكرارًا' : 'الصلوات الأكثر تأثرًا'}
                  </h3>
                  {!keys.length && <p className="text-slate-400 text-xs">مفيش تفاصيل مسجّلة للفترتين.</p>}
                  {keys.map((k) => {
                    const count = rows.find((x) => x.key === k)?.count || 0,
                      old = prev.find((x) => x.key === k)?.count || 0;
                    return (
                      <div key={k}>
                        <div className="flex justify-between mb-1 text-xs">
                          <span>{prayerNames[k] || k}</span>
                          <span>
                            {count} · السابق {result.previous.total ? old : '—'}
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-800 rounded">
                          <div
                            className="h-full bg-violet-400 rounded"
                            style={{ width: (100 * count) / max + '%' }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <h3 className="font-bold border-t border-slate-700 pt-4">سجل «محتاج أحسّن» · {current.purple}</h3>
          {!current.purple && <p className="text-slate-400">مفيش صلوات بالعلامة البنفسجية في الفترة دي.</p>}
          {current.records.slice(0, limit).map((r) => (
            <button
              key={r.date + r.prayer}
              onClick={() => select(r)}
              className="block text-right rounded-xl bg-violet-500/10 w-full p-3 hover:bg-violet-500/20"
            >
              <span className="float-left text-xs text-violet-300">تعديل</span>
              <strong>
                {prayerNames[r.prayer]} · {r.date}
              </strong>
              <span className="block text-xs mt-1 text-violet-200">{r.focus.reasons.join('، ')}</span>
              <span className="block whitespace-pre-wrap break-words">{r.focus.note}</span>
            </button>
          ))}
          {limit < current.purple && (
            <button className="text-violet-300" onClick={() => show((n) => n + 10)}>
              عرض المزيد
            </button>
          )}
        </>
      )}
      {selected && (
        <PrayerActionModal
          isOpen
          prayerName={prayerNames[selected.prayer]}
          prayerTime={selected.date}
          currentStatus="prayed"
          focus={selected.focus}
          loading={saving}
          onSave={save}
          onClose={() => select(null)}
        />
      )}
    </section>
  );
}
