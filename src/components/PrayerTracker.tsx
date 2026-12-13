import {type Focus,syncPrayerQueue} from '@/lib/focus';
import React, { useState, useEffect } from 'react';
import {
  Clock,
  CheckCircle2,
  AlertCircle,
  Moon,
  Sun,
  Sunrise,
  Sunset,
  ChevronRight,
  ChevronLeft,
  Calendar
} from 'lucide-react';
import { calculateDailyPrayers } from '@/lib/prayer';
import { getCountryTimezone } from '@/lib/countries';
import { PrayerActionModal } from './PrayerActionModal';

interface PrayerTrackerProps {
  initialPrayers?: any;
}

export const PrayerTracker: React.FC<PrayerTrackerProps> = ({ initialPrayers }) => {
  const [data, setData] = useState<any>(initialPrayers || null);
  const [loading, setLoading] = useState(!initialPrayers);
  const [dateLoading, setDateLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(
    initialPrayers?.selectedDateStr || initialPrayers?.todayStr || ''
  );
  const [hasOfflineQueue, setHasOfflineQueue] = useState(false);
  const [modalPrayer, setModalPrayer] = useState<{
    key: string;
    label: string;
    timeFormatted: string;
    status: 'prayed' | 'qadaa' | 'pending' | 'missed';
    focus?:Focus|null;
    delayReason?: string | null;
  } | null>(null);

  const getCachedSettings = () => {
    try {
      const raw = localStorage.getItem('cached_prayer_settings');
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {
      latitude: 30.0444,
      longitude: 31.2357,
      calculationMethod: 'Egyptian',
      madhab: 'Shafi',
      country: 'مصر',
      city: 'الجيزة',
      timeZone: 'Africa/Cairo'
    };
  };

  const saveSettingsFromData = (source: any) => {
    if (!source) return;
    const settings = {
      latitude: source.latitude ?? 30.0444,
      longitude: source.longitude ?? 31.2357,
      calculationMethod: source.method || 'Egyptian',
      madhab: source.madhab || 'Shafi',
      country: source.country || 'مصر',
      city: source.city || 'الجيزة',
      timeZone: source.timezone || getCountryTimezone(source.country || 'مصر')
    };
    try {
      localStorage.setItem('cached_prayer_settings', JSON.stringify(settings));
    } catch (e) {}
  };

  // Queue offline prayer toggle to localStorage
  const queueOfflinePrayerAction = (prayer: string, status: string, date: string, delayReason?: string,focus?:Focus) => {
    try {
      const queue = JSON.parse(localStorage.getItem('offline_prayer_actions') || '[]');
      const filtered = queue.filter((item: any) => !(item.prayer === prayer && item.date === date));
      filtered.push({ prayer, status, date, focus:focus||null, delayReason: delayReason || null, timestamp: Date.now() });
      localStorage.setItem('offline_prayer_actions', JSON.stringify(filtered));
      setHasOfflineQueue(true);
    } catch (e) {}
  };

  // Sync queued offline prayer actions with Cloudflare D1
  const flushOfflineQueue = async () => {
    try {
      if(!localStorage.getItem('offline_prayer_actions') || !await syncPrayerQueue()) return;
      setHasOfflineQueue(false);
      fetchPrayers(selectedDate);
    } catch (e) {
      console.warn('Failed to flush offline queue:', e);
    }
  };

  const fetchPrayers = async (dateStr?: string) => {
    const target = dateStr !== undefined ? dateStr : selectedDate;
    if (dateStr) setDateLoading(true);

    // If online, attempt network fetch
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const url = target ? `/api/prayers/today?date=${target}` : '/api/prayers/today';
        const res = await fetch(url);
        if (res.ok) {
          const json = await res.json();
          if (!json.offline && json.prayers) {
            setData(json);
            saveSettingsFromData(json);
            try {
              localStorage.setItem('cached_prayers_' + (json.selectedDateStr || 'today'), JSON.stringify(json));
              localStorage.setItem('last_active_prayers', JSON.stringify(json));
            } catch (e) {}
            if (!selectedDate && json.selectedDateStr) {
              setSelectedDate(json.selectedDateStr);
            }
            setDateLoading(false);
            setLoading(false);
            return;
          }
        }
      } catch (err) {
        console.warn('Network error fetching prayers, checking offline fallback:', err);
      }
    }

    // OFFLINE ENGINE: Local calculation & cache
    try {
      // 1. Check if we already have this exact day in localStorage
      const cached = localStorage.getItem('cached_prayers_' + (target || 'today'));
      if (cached) {
        const parsed = JSON.parse(cached);
        setData(parsed);
        if (!selectedDate && parsed.selectedDateStr) {
          setSelectedDate(parsed.selectedDateStr);
        }
        setDateLoading(false);
        setLoading(false);
        return;
      }

      // 2. Compute astronomical prayers for this day locally
      const settings = getCachedSettings();
      const baseStr = target || new Date().toISOString().split('T')[0];
      const [y, m, d] = baseStr.split('-').map(Number);
      const targetDateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

      const calculated = calculateDailyPrayers(
        settings.latitude,
        settings.longitude,
        settings.calculationMethod,
        settings.madhab,
        targetDateObj,
        15,
        15,
        settings.timeZone
      );

      // Compute today's next prayer for countdown consistency
      const todayCalculated = calculateDailyPrayers(
        settings.latitude,
        settings.longitude,
        settings.calculationMethod,
        settings.madhab,
        new Date(),
        15,
        15,
        settings.timeZone
      );
      calculated.nextPrayer = todayCalculated.nextPrayer;

      // Apply any offline queued prayer actions for this date
      try {
        const queue = JSON.parse(localStorage.getItem('offline_prayer_actions') || '[]');
        const dateActions = queue.filter((a: any) => a.date === target);
        for (const a of dateActions) {
          if (calculated[a.prayer as 'fajr']) {
            calculated[a.prayer as 'fajr'].status = a.status;
            calculated[a.prayer as 'fajr'].focus=a.focus;
            calculated[a.prayer as 'fajr'].delayReason = a.delayReason || null;
          }
        }
      } catch (e) {}

      const isToday = target === todayCalculated.dateStr;

      const localPayload = {
        todayStr: todayCalculated.dateStr,
        selectedDateStr: target,
        isToday,
        gregorianFormatted: calculated.gregorianFormatted,
        hijriFormatted: calculated.hijriFormatted,
        city: settings.city,
        country: settings.country,
        timezone: settings.timeZone,
        method: settings.calculationMethod,
        prayers: calculated
      };

      setData(localPayload);
      try {
        localStorage.setItem('cached_prayers_' + target, JSON.stringify(localPayload));
      } catch (e) {}
      if (!selectedDate) {
        setSelectedDate(target);
      }
    } catch (e) {
      console.error('Failed to calculate prayers locally:', e);
    } finally {
      setDateLoading(false);
      setLoading(false);
    }
  };

  useEffect(() => {
    // Initial cache save
    if (initialPrayers?.prayers) {
      try {
        localStorage.setItem('cached_prayers_' + (initialPrayers.selectedDateStr || 'today'), JSON.stringify(initialPrayers));
        localStorage.setItem('last_active_prayers', JSON.stringify(initialPrayers));
      } catch (e) {}
    }

    // Check existing offline queue
    try {
      const q = localStorage.getItem('offline_prayer_actions');
      if (q && JSON.parse(q).length > 0) {
        setHasOfflineQueue(true);
      }
    } catch (e) {}

    fetchPrayers();

    // Auto-sync when internet reconnects
    window.addEventListener('online', flushOfflineQueue);
    if (navigator.onLine) {
      flushOfflineQueue();
    }

    const interval = setInterval(() => {
      fetchPrayers(selectedDate);
    }, 60000);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', flushOfflineQueue);
    };
  }, [selectedDate]);

  const changeDateByDays = (delta: number) => {
    const baseStr = selectedDate || data?.todayStr || new Date().toISOString().split('T')[0];
    const [y, m, d] = baseStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
    const nextStr = dateObj.toISOString().split('T')[0];
    setSelectedDate(nextStr);
    fetchPrayers(nextStr);
  };

  const goToToday = () => {
    if (data?.todayStr) {
      setSelectedDate(data.todayStr);
      fetchPrayers(data.todayStr);
    }
  };

  // Open modal for selected prayer
  const handleOpenModal = (prayerKey: string, item: any) => {
    setModalPrayer({
      key: prayerKey,
      label: item.label,
      timeFormatted: item.info?.timeFormatted || '',
      status: item.info?.status || 'pending',
      focus:item.info?.focus, delayReason: item.info?.delayReason || null
    });
  };

  // Save prayer status (prayed, qadaa, pending)
  const handleSavePrayerStatus = async (newStatus: 'prayed' | 'qadaa' | 'pending', delayReason?: string,focus?:Focus) => {
    if (!modalPrayer) return;
    const prayerKey = modalPrayer.key;
    const targetDate = data?.selectedDateStr || selectedDate || data?.todayStr;

    // 1. Optimistic update
    setData((prev: any) => {
      if (!prev || !prev.prayers) return prev;
      return {
        ...prev,
        prayers: {
          ...prev.prayers,
          [prayerKey]: {
            ...prev.prayers[prayerKey],
            status: newStatus,
            focus:focus||null, delayReason: delayReason || null
          }
        }
      };
    });

    // Save updated state to localStorage immediately for offline persistence
    try {
      const updated = {
        ...data,
        prayers: {
          ...data?.prayers,
          [prayerKey]: {
            ...data?.prayers?.[prayerKey],
            status: newStatus,
            focus:focus||null, delayReason: delayReason || null
          }
        }
      };
      localStorage.setItem('cached_prayers_' + (targetDate || 'today'), JSON.stringify(updated));
      localStorage.setItem('last_active_prayers', JSON.stringify(updated));
    } catch (e) {}

    setModalPrayer(null);
    setActionLoading(prayerKey);

    // If device is offline, queue action locally and skip network
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflinePrayerAction(prayerKey, newStatus, targetDate, delayReason,focus);
      setActionLoading(null);
      return;
    }

    try {
      const res = await fetch('/api/prayers/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prayer: prayerKey,
          status: newStatus,
          date: targetDate,
          focus:focus||null, delay_reason: delayReason
        })
      });
      if (!res.ok) {
        queueOfflinePrayerAction(prayerKey, newStatus, targetDate, delayReason,focus);
      }
    } catch (e) {
      console.warn('Network error toggling prayer, queued for sync:', e);
      queueOfflinePrayerAction(prayerKey, newStatus, targetDate, delayReason,focus);
    } finally {
      setActionLoading(null);
    }
  };

  if (loading || !data?.prayers) {
    return (
      <div className="p-8 rounded-2xl bg-slate-900/60 border border-slate-800 animate-pulse text-center text-slate-400">
        بنحسب مواقيت الصلاة في مدينتك…
      </div>
    );
  }

  const { prayers, city, country, todayStr, selectedDateStr, gregorianFormatted, hijriFormatted } = data;
  const isToday = !selectedDateStr || selectedDateStr === todayStr;
  const next = prayers.nextPrayer;

  // Check whether the next upcoming prayer is tomorrow's prayer
  const isNextTomorrow = Boolean(next?.isTomorrow || next?.nameAr?.includes('غداً'));

  // Calculate if the currently selected date is tomorrow
  const isTomorrowView = (() => {
    if (!todayStr || !selectedDateStr) return false;
    try {
      const t = new Date(todayStr + 'T00:00:00');
      t.setDate(t.getDate() + 1);
      const year = t.getFullYear();
      const month = String(t.getMonth() + 1).padStart(2, '0');
      const day = String(t.getDate()).padStart(2, '0');
      return selectedDateStr === `${year}-${month}-${day}`;
    } catch {
      return false;
    }
  })();

  const prayerItems = [
    { key: 'fajr', label: 'صلاة الفجر', icon: Moon, info: prayers.fajr },
    { key: 'sunrise', label: 'الشروق', icon: Sunrise, info: prayers.sunrise, isSunrise: true },
    { key: 'dhuhr', label: 'صلاة الظهر', icon: Sun, info: prayers.dhuhr },
    { key: 'asr', label: 'صلاة العصر', icon: Sunset, info: prayers.asr },
    { key: 'maghrib', label: 'صلاة المغرب', icon: Sunset, info: prayers.maghrib },
    { key: 'isha', label: 'صلاة العشاء', icon: Moon, info: prayers.isha }
  ];

  return (
    <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-3 sm:p-5 mb-0 sm:mb-8 backdrop-blur-sm">
      {/* Header Info */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-2 sm:gap-4 mb-2 sm:mb-4 pb-2 sm:pb-4 border-b border-slate-800/70">
        {/* Right side: Title & City */}
        <div className="flex items-center gap-2">
          <h2 className="text-base sm:text-2xl font-extrabold text-white flex items-center gap-1.5">
            <span>{isToday ? 'صلوات النهارده' : 'مواقيت الصلاة'}</span>
            <span className="text-emerald-400">🕌</span>
          </h2>
          <span className="text-[11px] sm:text-xs px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 font-medium">
            {city}، {country}
          </span>
        </div>

        {/* Left side: Dedicated Countdown Card + Date Navigator */}
        <div className="flex flex-col gap-1.5 sm:gap-2 w-full sm:w-[450px] md:w-[480px] shrink-0">
          {/* Top: Next Prayer Countdown Card (Restored for both mobile & desktop) */}
          {next && (
            <div className="w-full flex items-center justify-between gap-2.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl sm:rounded-2xl bg-gradient-to-r from-emerald-950/70 to-slate-900 border border-emerald-500/30 shadow-inner">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
                  <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin-slow" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-[11px] text-emerald-400 font-semibold truncate">
                    الصلاة الجاية {isToday ? '' : '(اليوم)'}: {next.nameAr}
                  </div>
                  <div className="text-xs sm:text-sm text-slate-200 font-bold truncate">
                    {next.timeFormatted} ({next.remainingFormatted || (next.diffMinutes > 0 ? `باقي ${next.diffMinutes} دقيقة` : 'وقتها دلوقتي')})
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Bottom: Day Navigation Buttons & Gregorian / Hijri Dates */}
          <div className="w-full flex items-center justify-between gap-1 sm:gap-2 bg-slate-950/70 border border-slate-800/90 p-1 sm:p-1.5 rounded-xl sm:rounded-2xl shadow-inner">
            {/* Previous Day Button */}
            <button
              type="button"
              onClick={() => changeDateByDays(-1)}
              title="اليوم السابق"
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg sm:rounded-xl bg-slate-800/80 hover:bg-emerald-500/20 hover:text-emerald-300 text-slate-300 transition-all border border-slate-700/60 flex items-center gap-1 active:scale-95 shrink-0"
            >
              <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="text-xs font-medium hidden sm:inline">السابق</span>
            </button>

            {/* Date Info Display (Gregorian & Hijri) */}
            <div className="text-center px-1 flex-1 min-w-0 overflow-hidden">
              <div className="flex items-center justify-center gap-1 sm:gap-1.5 text-xs sm:text-sm font-bold text-white min-w-0">
                <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate sm:whitespace-nowrap">{gregorianFormatted || selectedDateStr}</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-emerald-400/90 font-medium mt-0.5 truncate sm:whitespace-nowrap">
                {hijriFormatted}
              </div>
            </div>

            {/* Next Day Button */}
            <button
              type="button"
              onClick={() => changeDateByDays(1)}
              title="اليوم التالي"
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg sm:rounded-xl bg-slate-800/80 hover:bg-emerald-500/20 hover:text-emerald-300 text-slate-300 transition-all border border-slate-700/60 flex items-center gap-1 active:scale-95 shrink-0"
            >
              <span className="text-xs font-medium hidden sm:inline">التالي</span>
              <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </button>

            {/* Today Button: Only rendered when viewing a different day, so on current day 'التالي' sits flush at the end */}
            {!isToday && (
              <button
                type="button"
                onClick={goToToday}
                className="text-[10px] sm:text-xs font-bold px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl border bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40 active:scale-95 shadow-sm shadow-emerald-500/20 whitespace-nowrap shrink-0 transition-all"
                title="الرجوع إلى تاريخ اليوم"
              >
                اليوم
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Prayers List: Spacious, Clear, Symmetrical Grid */}
      <div className={`flex flex-col gap-2 sm:gap-2.5 transition-opacity duration-200 ${dateLoading ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}>
        {prayerItems.map((item) => {
          const Icon = item.icon;
          const isSunrise = item.isSunrise;
          const status = item.info?.status;
          const isPurple=!!item.info?.focus;
          const isPrayed = status === 'prayed';
          const isQadaa = status === 'qadaa';
          const isNext = isNextTomorrow
            ? (isTomorrowView && next?.key === item.key)
            : (isToday && next?.key === item.key);

          return (
            <div
              key={item.key}
              className={`w-full rounded-xl sm:rounded-2xl px-3 sm:px-4 py-2.5 sm:py-3 border transition-all grid grid-cols-[1.25fr_75px_0.75fr] items-center ${
                isPurple ? 'bg-violet-500/15 text-violet-200 border-violet-400/50' : isPrayed
                  ? 'bg-emerald-950/20 border-emerald-500/40 shadow-sm'
                  : isQadaa
                  ? 'bg-amber-950/20 border-amber-500/40 shadow-sm shadow-amber-500/5'
                  : isNext
                  ? 'bg-gradient-to-r from-emerald-950/60 to-slate-900 border-emerald-400 shadow-md shadow-emerald-500/10 ring-1 ring-emerald-400/40'
                  : 'bg-slate-900/70 border-slate-800/80 hover:border-slate-700/80'
              }`}
            >
              {/* Right: Icon + Prayer Name (Full width, zero truncation) */}
              <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                <div
                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    isPurple ? 'bg-violet-500/15 text-violet-200 border-violet-400/50' : isPrayed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : isQadaa
                      ? 'bg-amber-500/20 text-amber-300'
                      : isNext
                      ? 'bg-emerald-500 text-slate-950 font-bold'
                      : 'bg-slate-800/90 text-slate-300'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>

                <div className="min-w-0">
                  <span className={`text-sm sm:text-base font-bold whitespace-nowrap ${isNext ? 'text-emerald-300 font-extrabold' : 'text-slate-100'}`}>
                    {item.label}
                  </span>
                  {isQadaa && item.info?.delayReason && (
                    <div className="text-[10px] text-amber-400/90 truncate max-w-[140px] sm:max-w-xs font-medium">
                      {item.info.delayReason}
                    </div>
                  )}
                </div>
              </div>

              {/* Middle: Prayer Time (Shifted slightly to the left, 100% symmetric vertical alignment) */}
              <div className="w-[75px] text-center mx-auto shrink-0">
                <span className="text-sm sm:text-base font-black text-white tracking-tight">
                  {item.info?.timeFormatted}
                </span>
              </div>

              {/* Left: Action Button / Status (Compact "صليت" / "في وقتها ✅" / "قضيتها 🟡") */}
              <div className="flex items-center justify-end">
                {isSunrise ? (
                  <span className="text-sm text-slate-500 font-bold px-3 py-1.5">
                    —
                  </span>
                ) : (
                  <button
                    onClick={() => handleOpenModal(item.key, item)}
                    disabled={actionLoading === item.key}
                    className={`px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1 active:scale-95 whitespace-nowrap min-w-[56px] ${
                      isPurple ? 'bg-violet-500/15 text-violet-200 border-violet-400/50' : isPrayed
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 border border-emerald-500/40 shadow-sm'
                        : isQadaa
                        ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/40 shadow-sm shadow-amber-500/10'
                        : 'bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-200 border border-slate-700/80 shadow-sm'
                    }`}
                  >
                    {actionLoading === item.key ? (
                      <span className="animate-spin text-xs">⏳</span>
                    ) : isPurple ? <span>محتاج أحسّن</span> : isPrayed ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>في وقتها</span>
                      </>
                    ) : isQadaa ? (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>قضيتها</span>
                      </>
                    ) : (
                      <span>صليت</span>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Prayer Action Modal (On-time vs Qadaa with reason) */}
      {modalPrayer && (
        <PrayerActionModal
          isOpen={!!modalPrayer}
          onClose={() => setModalPrayer(null)}
          prayerName={modalPrayer.label}
          prayerTime={modalPrayer.timeFormatted}
          currentStatus={modalPrayer.status}
          focus={modalPrayer.focus} currentDelayReason={modalPrayer.delayReason}
          onSave={handleSavePrayerStatus}
          loading={!!actionLoading}
        />
      )}
    </div>
  );
};