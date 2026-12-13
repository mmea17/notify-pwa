import {parseFocus,counts} from './focus';
import { dayNumber, prayers, progress } from './progress';
import { clock, minuteAt, parseTime } from './summaryTime';
import type { DayPrayers, PrayerInfo } from './prayer';

type Progress = Awaited<ReturnType<typeof progress>>;
export function review(state: Progress, daily: DayPrayers, zone: string, now: number) {
  const day = dayNumber(daily.dateStr);
  const items = prayers.map((id) => {
    const p = daily[id as keyof DayPrayers] as PrayerInfo;
    const entry = state.items.get(id);
    return {
      id,
      name: p.nameAr,
      kind: 'prayer',
      time: p.timeFormatted,
      upcoming: !entry && now < p.timestamp,
      status: entry?.status || 'pending',
      focus:parseFocus(entry?.focus_json),
      reason: entry?.reason || '',
      streak: state.stats[id].current,
    };
  });
  const minute = minuteAt(now, zone);
  const isToday = daily.dateStr === new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
  for (const w of state.windows) {
    if (!state.active(w, day)) continue;
    const entry = state.items.get(w.id);
    const anchor = w.timing_type === 'prayer_relative' && (daily as any)[w.start_prayer];
    const start = anchor
      ? minuteAt(anchor.timestamp, zone) + Number(w.start_offset_mins || 0)
      : parseTime(w.start_time);
    const overnight = !anchor && start > parseTime(w.end_time) && minute <= parseTime(w.end_time);
    const habit =
      w.routine_type === 'habit' || (w.routine_type === 'trackable' && /رياض|[إا]نجليز/.test(w.name));
    items.push({
      id: w.id,
      name: w.name,
      kind: habit ? 'habit' : 'athkar',
      time: clock(start),
      upcoming: !entry && !overnight && isToday && minute < start,
      status: entry?.status || 'pending',
      focus:null, reason: '',
      streak: state.stats[w.id].current,
    });
  }
  const done = items.filter((i) => i.status !== 'pending').length;
  return {
    items,
    done,
    complete: done === items.length,
    activity: state.general.current,
    best: state.general.best,
    returned: state.returned,
    previousGap: state.previousGap,
    gap: state.general.gap,
  };
}

export function summaryMessage(view: ReturnType<typeof review>) {
  const { items, done, complete, returned, previousGap, gap, activity } = view;
  const later = items.filter((i) => i.upcoming);
  const missing = items.filter((i) => i.status === 'pending' && !i.upcoming);
  const title = returned
    ? 'نورت تاني بعد ' + duration(previousGap) + ' ❤️'
    : complete
      ? 'عاش! خلّصت يومك كله 🏆'
      : !done
        ? 'خد دقيقة وراجع يومك 🌙'
        : 'يلا نراجع يومك سوا 🌙';
  const lines: string[] = [];
  if (complete) lines.push('كل اللي عليك النهارده اتسجّل!');
  if (!done)
    lines.push(
      gap
        ? 'عدّى ' + duration(gap) + ' من غير تسجيل. نبدأ تاني بخطوة؟'
        : 'لسه مفيش تسجيلات. عملت حاجة ونسيت تسجّلها؟',
    );
  if (activity > 1 && done) lines.push('🔥 سجّلت ' + duration(activity) + ' ورا بعض!');
  lines.push(
    ['الصلوات', 'الأوراد', 'العادات']
      .map((name, index) => {
        const group = items.filter((i) => i.kind === ['prayer', 'athkar', 'habit'][index]);
        return group.length
          ? name + ' ' + group.filter((i) => i.status !== 'pending').length + '/' + group.length
          : '';
      })
      .filter(Boolean)
      .join(' · '),
  );
  if (missing.length) lines.push('لسه من غير تسجيل: ' + missing.map((i) => i.name).join('، '));
  if (later.length) lines.push('لسه جاية: ' + later.map((i) => i.name + ' ' + i.time).join('، '));
  const {green,purple,yellow}=counts(items.filter(i=>i.kind==='prayer'));
  if(green+purple+yellow){
    lines.unshift('🟢 بتركيز '+green+' · 🟣 محتاج أحسّن '+purple+' · 🟡 قضاء '+yellow,
      purple?'خد نفس وادّي نفسك وقت تهدى قبل الصلاة الجاية 🤲':'ربنا يتقبّل منك ويثبّتك 🤲');
  }
  const body = lines.join('\n');
  return { title, body: body.length > 400 ? body.slice(0, 395) + '…' : body };
}

function duration(n: number) {
  if (n === 1) return 'يوم';
  if (n === 2) return 'يومين';
  return n + (n <= 10 ? ' أيام' : ' يوم');
}
export function encouragement(state: Progress, id: string) {
  const s = state.stats[id];
  if (!s) return '';
  const prayer = prayers.includes(id);
  if (s.gap)
    return (
      'بقالك ' +
      duration(s.gap) +
      ' من غير تسجيل هنا. ' +
      (prayer ? 'خلّينا نفتكر نسجّل النهارده 🤲' : 'نرجع بخطوة صغيرة؟ ❤️')
    );
  if (s.current === 1)
    return prayer ? 'سجّلت الصلاة دي امبارح، ربنا يثبّتك 🤲' : 'سجّلت امبارح، يلا نكمّل النهارده 🌱';
  if (s.current > 1 && s.current === s.best && s.current % 7 === 0)
    return '🏆 وصلت لأحسن سلسلة ليك! ' + duration(s.current) + ' ورا بعض.';
  if (s.current > 1)
    return (s.current % 7 === 0 ? '🏆 عاش! ' : '🔥 ') + duration(s.current) + ' ورا بعض، نكمّل؟';
  if (s.best) return 'بداية جديدة! أحسن سلسلة ليك كانت ' + duration(s.best) + '.';
  return prayer ? 'ربنا يبارك في يومك ويتقبّل منك 🤲' : 'كل بداية بتفرق، خلّينا نبدأ النهارده 🌱';
}
