import React, { useEffect, useRef, useState } from 'react';
import { Check, X, CalendarCheck, RotateCcw } from 'lucide-react';
import { PrayerActionModal } from './PrayerActionModal';
import type { review } from '@/lib/review';

type Snapshot = ReturnType<typeof review> & { days: string[]; date: string; expired: boolean };
type Item = Snapshot['items'][number];
const groups = [
  ['prayer', 'صلواتك'],
  ['athkar', 'أورادك'],
  ['habit', 'عاداتك'],
];
const formatDay = (day: string) =>
  new Date(day + 'T12:00Z').toLocaleDateString('ar-EG', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

export function DailyReview({ onSaved }: { onSaved: () => void }) {
  const [target, setTarget] = useState<string | null>(null);
  const [view, setView] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Item | null>(null);
  const [version, refresh] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    function open(value = '') {
      setSelected(null);
      setTarget(value);
      refresh((v) => v + 1);
    }
    function hash() {
      const match = location.hash.match(/^#review\/(\d{4}-\d\d-\d\d)$/);
      if (!match) return;
      open(match[1]);
    }
    function message(e: MessageEvent) {
      if (e.data?.type === 'daily-review') open(e.data.date);
    }
    const manual = () => open();
    hash();
    navigator.serviceWorker?.addEventListener('message', message);
    window.addEventListener('daily-review', manual);
    window.addEventListener('hashchange', hash);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', message);
      window.removeEventListener('daily-review', manual);
      window.removeEventListener('hashchange', hash);
    };
  }, []);

  useEffect(() => {
    setView(null);
    setError('');
    if (target === null) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    const controller = new AbortController();
    fetch('/api/review?date=' + encodeURIComponent(target), { signal: controller.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!controller.signal.aborted) setView(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('مقدرناش نحمّل يومك. راجع اتصالك وجرّب تاني.');
      });
    return () => controller.abort();
  }, [target, version]);

  async function save(item: Item, status: string, delay_reason?: string, focus?:import('@/lib/focus').Focus) {
    if (!view || saving) return;
    setSaving(true);
    setError('');
    const prayer = item.kind === 'prayer';
    try {
      const res = await fetch(prayer ? '/api/prayers/today' : '/api/routines/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: view.date,
          status,
          delay_reason, focus,
          ...(prayer ? { prayer: item.id } : { routine_id: item.id }),
        }),
      });
      if (!res.ok || !(await res.json()).success) throw Error();
      setView(null);
      onSaved();
      refresh((v) => v + 1);
    } catch {
      setError('مقدرناش نحفظ التعديل. راجع الاتصال وجرّب تاني.');
    } finally {
      setSaving(false);
      setSelected(null);
    }
  }
  if (target === null) return null;
  return (
    <dialog
      ref={dialog}
      dir="rtl"
      aria-label="راجع يومك"
      onCancel={(e) => {
        if (selected || saving) {
          e.preventDefault();
          if (!saving) setSelected(null);
        }
      }}
      onClose={() => {
        if (location.hash.startsWith('#review/'))
          history.replaceState(null, '', location.pathname + location.search);
        setTarget(null);
      }}
      className="m-auto w-[94vw] max-w-lg max-h-[90dvh] rounded-3xl border border-slate-700 bg-slate-900 p-0 text-white shadow-2xl backdrop:bg-slate-950/85"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between bg-slate-900 border-b border-slate-800 px-5 py-4">
        <h2 className="flex items-center gap-2 font-bold text-lg">
          <CalendarCheck className="text-teal-300" size={21} />
          راجع يومك
        </h2>
        <button
          disabled={saving}
          aria-label="إغلاق"
          onClick={() => dialog.current?.close()}
          className="p-1 text-slate-300"
        >
          <X size={20} />
        </button>
      </div>
      <div className="space-y-4 p-4 text-sm">
        {error && (
          <div role="alert" className="text-rose-200">
            {error}{' '}
            <button className="underline" onClick={() => refresh((v) => v + 1)}>
              إعادة المحاولة
            </button>
          </div>
        )}
        {!view && !error && <p role="status">بنراجع تسجيلاتك…</p>}
        {view && (
          <>
            {view.expired && (
              <p className="text-amber-200">عدّى أكتر من ٣ أيام على الملخص ده. فتحنا لك النهارده.</p>
            )}
            <div className="grid grid-cols-4 gap-1">
              {view.days.map((d, i) => (
                <button
                  key={d}
                  disabled={saving}
                  aria-pressed={d === view.date}
                  className={
                    'rounded-xl py-2 text-xs ' +
                    (d === view.date ? 'bg-teal-300 text-slate-950 font-bold' : 'bg-slate-800 text-slate-200')
                  }
                  onClick={() => setTarget(d)}
                >
                  {i === 0 ? 'النهارده' : i === 1 ? 'امبارح' : formatDay(d).split(' ')[0].replace('،', '')}
                </button>
              ))}
            </div>
            <section
              className="rounded-2xl bg-teal-950/60 p-4 border border-teal-800/60 space-y-2"
              aria-live="polite"
            >
              <div className="flex justify-between font-bold">
                <span>{formatDay(view.date)}</span>
                <span>
                  {view.done} من {view.items.length}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-700">
                <div
                  className="h-full bg-teal-300 rounded-full"
                  style={{ width: (view.done / view.items.length) * 100 + '%' }}
                />
              </div>
              <p className="text-teal-100">
                {view.complete
                  ? '🏆 يوم كامل! عاش، وربنا يتقبّل منك.'
                  : view.returned
                    ? 'نورت تاني! خطوة حلوة إنك رجعت ❤️'
                    : view.done
                      ? 'كل خطوة بتفرق، كمّل على مهلك.'
                      : 'ابدأ بحاجة واحدة، وسجّلها هنا.'}
              </p>
              <p className="text-xs text-teal-300">
                نشاطك لحد اليوم ده · {view.activity} يوم · أفضل سلسلة {view.best} يوم
              </p>
            </section>
            {groups.map(([kind, name]) => {
              const rows = view.items.filter((i) => i.kind === kind);
              return (
                rows.length > 0 && (
                  <section key={kind}>
                    <h3 className="mb-1 flex justify-between text-slate-300 font-bold">
                      {name}
                      <span>
                        {rows.filter((i) => i.status !== 'pending').length} / {rows.length}
                      </span>
                    </h3>
                    {rows.map((item) => {
                      const done = item.status !== 'pending';
                      return (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 justify-between py-2 border-b border-slate-800"
                        >
                          <div className="min-w-0 break-words">
                            {item.name}
                            <span className="block text-xs text-slate-400">
                              {item.time}
                              {item.streak > 0 ? ' · 🔥 ' + item.streak + ' يوم' : ''}
                            </span>
                          </div>
                          {item.upcoming ? (
                            <span className="text-xs text-amber-200">لسه جاية</span>
                          ) : (
                            <button
                              disabled={saving}
                              onClick={() =>
                                kind === 'prayer'
                                  ? setSelected(item)
                                  : save(item, done ? 'pending' : 'completed')
                              }
                              aria-label={item.name + (done ? ' · تعديل التسجيل' : ' · تسجيل')}
                              className={
                                'shrink-0 flex gap-1 items-center px-3 py-2 rounded-xl text-xs font-bold ' +
                                (item.focus?'bg-violet-500/20 text-violet-200':item.status==='qadaa'?'bg-amber-500/20 text-amber-200':done ? 'bg-teal-500/10 text-teal-300' : 'bg-slate-700 text-white')
                              }
                            >
                              {done ? (
                                <>
                                  <Check size={14} />
                                  {item.focus?'محتاج أحسّن':item.status === 'qadaa' ? 'قضاء' : 'اتسجّلت'}
                                  {kind !== 'prayer' && <RotateCcw size={12} />}
                                </>
                              ) : kind === 'prayer' ? (
                                'سجّل الصلاة'
                              ) : kind === 'habit' ? (
                                'أنجزت'
                              ) : (
                                'قرأت'
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </section>
                )
              );
            })}
          </>
        )}
      </div>
      {selected && (
        <PrayerActionModal
          isOpen
          onClose={() => setSelected(null)}
          prayerName={selected.name}
          prayerTime={selected.time}
          currentStatus={selected.status as 'pending' | 'prayed' | 'qadaa'}
          focus={selected.focus}
          currentDelayReason={selected.reason}
          loading={saving}
          onSave={(status, reason, focus) => save(selected, status, reason,focus)}
        />
      )}
    </dialog>
  );
}
