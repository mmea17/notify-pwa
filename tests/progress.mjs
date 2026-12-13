// Run with Node 22.13+ (node:sqlite). No remote DB, subscriptions or network.
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const bundle = await build({
  stdin: {
    contents: `
    export * from './src/lib/progress';
    export * from './src/lib/focus';
    export * from './src/lib/review';
    export * from './src/lib/summaryTime';
    export * from './src/lib/prayer';
    export * from './src/lib/delivery';
    export {GET as tick} from './src/pages/api/cron/tick';
  `,
    resolveDir: process.cwd(),
  },
  plugins: [
    {
      name: 'mockTransport',
      setup(b) {
        b.onResolve({ filter: /^\.\/push$/ }, () => ({ path: 'push', namespace: 'mock' }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
          contents: `
      export async function sendPushToUser(db,env,user,payload) {
        if(env.unavailable) return {total:2,sent:0};
        env.messages.push(payload);
        return {total:2,sent:2};
      }
    `,
        }));
      },
    },
  ],
  format: 'esm',
  platform: 'node',
  bundle: true,
  write: false,
});
const lib = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const {
  dayNumber,
  dateOf,
  series,
  summaryTime,
  savePrayer,
  saveRoutine,
  progress,
  review,
  reviewTarget,
  summaryMessage,
  calculateDailyPrayers,
  sendReminder,
  sendDaily,
  tick,
} = lib;
const schema = readFileSync('schema.sql', 'utf8');
const migration = readFileSync('migrations/0001_daily_progress.sql', 'utf8');
const zone = 'Africa/Cairo',
  date = '2026-03-01',
  now = Date.parse(date + 'T20:00Z');
const daily = calculateDailyPrayers(30, 31, 'Egyptian', 'Shafi', new Date(now), 15, 15, zone);
const offset = (n) => dateOf(dayNumber(date) + n);

function setup(legacy = false) {
  const sql = new DatabaseSync(':memory:');
  let initial = schema;
  if (legacy) {
    initial = schema
      .split('CREATE TABLE IF NOT EXISTS routine_changes')[0]
      .replace(/^  (summary_\w+|eligible|focus_json) .*\n/gm, '');
  }
  sql.exec(initial);
  sql.exec(`INSERT INTO users(id,email,password_hash,salt,name) VALUES('u','test','','','Test');
    INSERT INTO user_settings(user_id,country) VALUES('u','مصر');
    INSERT INTO time_windows(id,user_id,name,routine_type,timing_type,start_time,end_time,created_at)
      VALUES('r','u','Reading','habit','fixed_time','23:00','23:59','2025-01-01 10:00:00')`);
  if (legacy) {
    sql.exec(
      "INSERT INTO routines_log(id,user_id,routine_id,date,status) VALUES('old','u','r','2026-02-28','completed')",
    );
    sql.exec(migration);
    sql.exec(readFileSync('migrations/0002_prayer_focus.sql', 'utf8'));
  }
  return {
    sql,
    prepare(query) {
      const stmt = sql.prepare(query);
      let params = [];
      return {
        bind(...values) {
          params = values;
          return this;
        },
        async run() {
          return { meta: stmt.run(...params) };
        },
        async all() {
          return { results: stmt.all(...params) };
        },
        async first() {
          return stmt.get(...params);
        },
      };
    },
    batch(stmts) {
      return Promise.all(stmts.map((s) => s.all()));
    },
  };
}

test('migrated history, first confirmation, 3 vs 4 days and undo', async () => {
  const db = setup(true);
  for (const n of [-4, -3, -2, -1, 0]) await saveRoutine(db, 'u', 'r', offset(n), date, true);
  const state = await progress(db, 'u', date, zone);
  assert.equal(state.stats.r.current, 4);
  assert.equal(state.general.current, 4);
  assert.equal(
    db.sql.prepare("SELECT completed_at FROM routines_log WHERE id='old'").get().completed_at,
    null,
  );
  assert.equal(db.sql.prepare('SELECT count(*) n FROM routines_log').get().n, 5);
  await saveRoutine(db, 'u', 'r', offset(-2), date, false);
  assert.equal((await progress(db, 'u', date, zone)).stats.r.current, 2);
  assert.equal(reviewTarget(offset(-3), date).date, offset(-3));
  assert.deepEqual(reviewTarget(offset(-4), date), { date, expired: true });
});
test('prayers, late entry, qadaa, gap and returning', async () => {
  const db = setup();
  await savePrayer(db, 'u', 'isha', offset(-4), date, 'prayed', null);
  await savePrayer(db, 'u', 'isha', offset(-3), date, 'prayed', null);
  await savePrayer(db, 'u', 'fajr', date, date, 'qadaa', 'travel');
  await savePrayer(db, 'u', 'fajr', date, date, 'prayed', null, true);
  const state = await progress(db, 'u', date, zone);
  assert.equal(state.items.get('fajr').status, 'qadaa');
  assert.equal(state.returned, true);
  assert.equal(state.previousGap, 2);
  assert.equal(state.prayerRun.current, 1);
  assert.equal(state.prayerRun.best, 1);
  assert.equal(
    series(
      Array.from({ length: 110 }, (_, i) => i),
      109,
    ).current,
    110,
  );
  assert.equal(series([1, 2, 3], 4).current, 3);
  assert.equal(series([1, 2, 3], 5).current, 0);
});
test('disable, preserve the record, restart and exclude paused days', async () => {
  const db = setup(true);
  await saveRoutine(db, 'u', 'r', offset(-2), date, true);
  db.sql.exec(
    "UPDATE time_windows SET is_active=0; UPDATE routine_changes SET changed_at='2026-03-01 09:00:00'",
  );
  const paused = await progress(db, 'u', date, zone);
  assert.equal(review(paused, daily, zone, now).items.length, 5);
  db.sql.exec(
    "UPDATE time_windows SET is_active=1; UPDATE routine_changes SET changed_at='2026-03-02 09:00:00' WHERE active=1",
  );
  const state = await progress(db, 'u', offset(1), zone);
  assert.equal(state.stats.r.best, 2);
  assert.equal(state.stats.r.current, 0);
  assert.equal(state.stats.r.gap, 0);
});
test('time range, temporary fallback, restoration and cut-off', () => {
  assert.equal(summaryTime(1200, 'fixed', 1200).minute, 1230);
  assert.equal(summaryTime(1199, 'fixed', 1200).minute, 1200);
  assert.equal(summaryTime(1430, 'offset', 30).minute, 1439);
  assert.equal(summaryTime(1160, 'offset', 60).minute, 1220);
});
test('future routine, empty, partial and complete summary; duplicate workers', async () => {
  const db = setup();
  const env = { messages: [] };
  const get = async () => review(await progress(db, 'u', date, zone), daily, zone, now);
  const empty = await get();
  assert.equal(empty.done, 0);
  assert.equal(empty.items.at(-1).upcoming, true);
  for (const p of lib.prayers) await savePrayer(db, 'u', p, date, date, 'qadaa', null);
  const partial = summaryMessage(await get());
  assert.match(partial.body, /لسه جاية: Reading 23:00/);
  assert.doesNotMatch(partial.body, /من غير تسجيل/);
  await saveRoutine(db, 'u', 'r', date, date, true);
  assert.equal((await get()).complete, true);
  await Promise.all([1, 2].map(() => sendDaily(db, env, 'u', date, zone, daily, now)));
  assert.equal(env.messages.length, 1);
  assert.equal(env.messages[0].data.url, '/#review/' + date);
});
test('custom message, duplicate slots, snooze and completion', async () => {
  const db = setup(true),
    env = { messages: [] };
  const send = (slot) =>
    sendReminder(db, env, 'u', date, zone, slot, {
      body: 'custom',
      data: { type: 'routine_trackable', routineId: 'r' },
    });
  await Promise.all([send('1'), send('1')]);
  await send('2');
  await saveRoutine(db, 'u', 'r', date, date, true);
  await send('3');
  assert.equal(env.messages.length, 2);
  assert.match(env.messages[0].body, /امبارح.*\ncustom/);
  assert.equal(env.messages[1].body, 'custom');
});
test('real scheduler routes a single summary and respects qadaa on repeated ticks', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const db = setup(),
    env = { DB: db, messages: [] };
  db.sql.exec("INSERT INTO subscriptions(id,user_id,endpoint,p256dh,auth) VALUES('s','u','dummy','','')");
  await savePrayer(db, 'u', 'isha', date, date, 'qadaa', null);
  db.sql.exec("UPDATE prayers_log SET next_reminder_at='2026-02-28T00:00:00Z'");
  for (let i = 0; i < 2; i++) {
    const response = await tick({
      locals: { runtime: { env } },
      request: new Request('https://example.test/'),
    });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(
    env.messages.map((m) => m.data.type),
    ['daily_summary'],
  );
});

test('retry a failed reminder, then suppress duplicates and keep first-message copy', async () => {
  const db = setup(true),
    env = { messages: [], unavailable: true };
  const dispatch = () =>
    sendReminder(db, env, 'u', date, zone, '1', {
      body: 'custom',
      data: { type: 'routine_trackable', routineId: 'r' },
    });
  assert.equal(await dispatch(), false);
  env.unavailable = false;
  assert.equal(await dispatch(), true);
  assert.equal(await dispatch(), false);
  assert.match(env.messages[0].body, /امبارح/);
});
test('new user and existing users can share schema while legacy client writes remain readable', async () => {
  for (const old of [true, false]) {
    const db = setup(old);
    db.sql.exec(
      "INSERT INTO prayers_log(id,user_id,date,prayer,status,scheduled_time) VALUES ('p','u','2026-03-01','asr','prayed','12:00')",
    );
    assert.equal((await progress(db, 'u', date, zone)).items.get('asr').status, 'prayed');
    assert.equal(db.sql.prepare('SELECT summary_minutes FROM user_settings').get().summary_minutes, 1320);
  }
});
test('scheduler handles two devices, custom prayer and habit messages and daily first slot', async (t) => {
  const time = daily.asr.timestamp - 15 * 60000;
  t.mock.timers.enable({ apis: ['Date'], now: time });
  const db = setup(true),
    env = { DB: db, messages: [] };
  db.sql
    .exec(`INSERT INTO subscriptions(id,user_id,endpoint,p256dh,auth) VALUES('s','u','dummy','',''),('s2','u','dummy2','','');
    INSERT INTO prayer_messages(id,user_id,prayer,timing,message_text) VALUES ('msg','u','asr','pre','prayer text');
    UPDATE time_windows SET start_time='00:00',interval_mins=15;
    INSERT INTO message_pools(id,user_id,window_id,message_text) VALUES ('msg','u','r','habit text');`);
  async function run() {
    const res = await tick({ locals: { runtime: { env } }, request: new Request('https://example.test/') });
    assert.equal(res.status, 200);
  }
  await run();
  await run();
  assert.equal(env.messages.filter((m) => m.data.type === 'prayer_pre').length, 1);
  assert.match(env.messages.find((m) => m.data.type === 'prayer_pre').body, /\nprayer text$/);
  assert.match(env.messages.find((m) => m.data.routineId === 'r').body, /امبارح.*\nhabit text$/);
  t.mock.timers.tick(15 * 60000);
  await run();
  const routine = env.messages.filter((m) => m.data.routineId === 'r');
  assert.equal(routine.length, 2);
  assert.equal(routine[1].body, 'habit text');
  assert.doesNotMatch(env.messages.find((m) => m.data.type === 'prayer_azan').body, /🌱/);
});

test('summary click focuses an existing app or opens the dated review', async () => {
  const { runInNewContext } = await import('node:vm');
  const handlers = {},
    opened = [],
    messages = [],
    windows = [];
  const clients = { matchAll: async () => windows, openWindow: (url) => opened.push(url) };
  const self = {
    location: { origin: 'https://example.test' },
    addEventListener: (key, handler) => (handlers[key] = handler),
  };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, clients, URL });
  const data = { date, type: 'daily_summary', url: '/#review/' + date };
  let work;
  const click = () => {
    handlers.notificationclick({
      notification: { close() {}, data },
      waitUntil: (p) => {
        work = p;
      },
    });
    return work;
  };
  await click();
  assert.deepEqual(opened, [data.url]);
  windows.push({ url: 'https://example.test/', postMessage: (value) => messages.push(value), focus() {} });
  await click();
  assert.equal(messages[0].date, date);
  assert.equal(messages[0].type, 'daily-review');
  assert.equal(opened.length, 1);
});

test('purple keeps prayer streak, stops reminders and protects notes from summaries', async () => {
  const db = setup(true),
    env = { messages: [] };
  const focus = { reasons: lib.reasons.slice(0, 2), note: 'private-reflection' };
  await savePrayer(db, 'u', 'fajr', date, date, 'prayed', null);
  await savePrayer(db, 'u', 'dhuhr', date, date, 'prayed', null, false, focus);
  await savePrayer(db, 'u', 'asr', date, date, 'qadaa', 'travel');
  await savePrayer(db, 'u', 'dhuhr', date, date, 'prayed', null, true);
  const state = await progress(db, 'u', date, zone);
  assert.equal(state.prayerRun.current, 3);
  assert.deepEqual(state.runColors, { green: 1, purple: 1, yellow: 1 });
  const snap = review(state, daily, zone, now);
  assert.deepEqual(snap.items[1].focus, focus);
  const msg = summaryMessage(snap);
  assert.match(msg.body, /🟣 محتاج أحسّن 1/);
  assert.ok(!JSON.stringify(msg).includes(focus.note));
  await sendReminder(db, env, 'u', date, zone, 'post', { body: 'test', data: { prayer: 'dhuhr' } });
  assert.equal(env.messages.length, 0);
  const get = () => db.sql.prepare("SELECT * FROM prayers_log WHERE prayer='dhuhr'").get();
  const old = get();
  for (const status of ['qadaa', 'prayed', 'pending']) {
    await savePrayer(db, 'u', 'dhuhr', date, offset(6), status, status === 'qadaa' ? 'travel' : null);
    assert.equal(get().focus_json, null);
    if (status !== 'pending') {
      assert.equal(get().responded_at, old.responded_at);
      assert.equal(get().eligible, 1);
      assert.equal((await progress(db, 'u', date, zone)).prayerRun.current, 3);
      await savePrayer(db, 'u', 'dhuhr', date, offset(6), 'prayed', null, false, focus);
    }
  }
});
test('focus rates use separate denominators and count each selected reason once', () => {
  const rows = Array.from({ length: 150 }, (_, i) => ({
    prayer: 'asr',
    status: i < 140 ? 'prayed' : 'qadaa',
    focus_json:
      i >= 120 && i < 140
        ? JSON.stringify({ reasons: [...lib.reasons.slice(0, 2), lib.reasons[0]], note: '' })
        : null,
  }));
  const stats = lib.analyze(rows);
  assert.equal(stats.timing.toFixed(1), '93.3');
  assert.equal(stats.concentration.toFixed(1), '85.7');
  assert.equal(stats.records.length, 20);
  assert.deepEqual(
    stats.causes.map((x) => x.count),
    [20, 20],
  );
  assert.equal(stats.affected[0].count, 20);
  assert.equal(lib.analyze([]).timing, null);
  assert.equal(lib.analyze(rows.slice(140)).concentration, null);
  assert.equal(lib.analyze([{ ...rows[0], focus_json: '{}' }]).purple, 1);
});
