import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { openDb, events, checkins, seasons } from '../src/db.js';
import { parseStart, parseReminders, nextWeek } from '../src/time.js';
import { dueActions, tick } from '../src/scheduler.js';

const Z = 'Europe/London';
const now = DateTime.fromISO('2026-12-14T09:30', { zone: Z }); // a Monday morning

test('parses weekday and 10pm as tonight', () => {
  const r = parseStart('monday', '10pm', Z, now);
  assert.equal(DateTime.fromMillis(r.ms, { zone: Z }).toISO(), '2026-12-14T22:00:00.000+00:00');
});

test('parses dates and 24h times', () => {
  assert.equal(DateTime.fromMillis(parseStart('thu', '20:30', Z, now).ms, { zone: Z }).toFormat('yyyy-MM-dd HH:mm'), '2026-12-17 20:30');
  assert.equal(DateTime.fromMillis(parseStart('21/12', '2200', Z, now).ms, { zone: Z }).toFormat('yyyy-MM-dd HH:mm'), '2026-12-21 22:00');
  assert.equal(DateTime.fromMillis(parseStart('2027-01-04', '22:00', Z, now).ms, { zone: Z }).toFormat('yyyy-MM-dd HH:mm'), '2027-01-04 22:00');
  assert.ok(parseStart('today', '08:00', Z, now).error); // past
  assert.ok(parseStart('someday', '10pm', Z, now).error);
  assert.ok(parseStart('monday', '25:00', Z, now).error);
});

test('weekly repeat keeps 10pm across the clock change', () => {
  const before = DateTime.fromISO('2027-03-22T22:00', { zone: Z }).toMillis();
  assert.equal(DateTime.fromMillis(nextWeek(before, Z), { zone: Z }).toFormat('ccc HH:mm'), 'Mon 22:00');
});

test('reminder parsing', () => {
  assert.equal(parseReminders(null), '60,15');
  assert.equal(parseReminders('15, 60, 15'), '60,15');
  assert.equal(parseReminders('abc'), null);
});

test('dueActions sends on time, skips stale reminders, nudges an hour before', () => {
  const start = Date.UTC(2026, 11, 14, 22);
  const e = { starts_at: start, reminders: '60,15', sent: '' };
  assert.deepEqual(dueActions(e, start - 61 * 60e3, 60), { reminders: [], skipped: [], nudge: false, start: false });
  assert.deepEqual(dueActions(e, start - 59 * 60e3, 60), { reminders: ['60'], skipped: [], nudge: true, start: false });
  assert.deepEqual(dueActions({ ...e, sent: 'nudge' }, start - 14 * 60e3, 60), { reminders: ['15'], skipped: ['60'], nudge: false, start: false });
  assert.deepEqual(dueActions(e, start - 14 * 60e3, 60), { reminders: ['15'], skipped: ['60', 'nudge'], nudge: false, start: false });
  assert.deepEqual(dueActions({ ...e, sent: '60,15,nudge' }, start, 60), { reminders: [], skipped: [], nudge: false, start: true });
  assert.equal(dueActions(e, start - 59 * 60e3, 0).nudge, false); // turned off
});

test('scheduler: nudge, reminder + DMs, start ping, next weekly event', async () => {
  const db = openDb(':memory:');
  const sent = [];
  const dms = [];
  let posts = 0;
  const channel = {
    send: async (m) => { sent.push(m.content ?? '(post)'); return { id: `m${++posts}` }; },
    messages: { fetch: async () => ({ edit: async () => {} }) },
  };
  const client = {
    channels: { fetch: async () => channel },
    users: { fetch: async (id) => ({ send: async (t) => { if (id === 'closed') throw new Error('DMs closed'); dms.push([id, t]); } }) },
  };
  // A finished event last week tells the bot who the regulars are.
  const past = events.create(db, { title: 'Old', type: 'team_event', startsAt: 1, repeat: 'none', reminders: '60', channelId: 'c', createdBy: 'x' });
  for (const u of ['u1', 'u2', 'closed']) checkins.set(db, past.id, u, 'in');
  events.setStatus(db, past.id, 'started');

  const start = DateTime.fromISO('2026-12-14T22:00', { zone: Z }).toMillis();
  const e = events.create(db, { title: 'Team Event', type: 'team_event', startsAt: start, repeat: 'weekly', reminders: '60,15', channelId: 'c', createdBy: 'x' });
  events.setMessage(db, e.id, 'm0');
  checkins.set(db, e.id, 'u1', 'in');
  checkins.set(db, e.id, 'closed', 'in');

  await tick(client, db, start - 60 * 60e3);
  assert.equal(sent.length, 2);
  assert.match(sent[0], /^👀 <@u2>: are you in/); // only u2 hasn't answered
  assert.match(sent[1], /starts/);
  assert.deepEqual(dms.map((d) => d[0]), ['u1']); // closed DMs skipped quietly
  await tick(client, db, start - 60 * 60e3 + 30e3); // no duplicates
  assert.equal(sent.length, 2);
  await tick(client, db, start);
  assert.match(sent.join('\n'), /starting now! (<@u1> <@closed>|<@closed> <@u1>)/);
  const next = events.upcoming(db);
  assert.equal(next.length, 1);
  assert.equal(DateTime.fromMillis(next[0].starts_at, { zone: Z }).toFormat('yyyy-MM-dd HH:mm'), '2026-12-21 22:00');
  assert.equal(events.get(db, e.id).repeat, 'none');
});

test('check-ins: changing your answer replaces it', () => {
  const db = openDb(':memory:');
  const e = events.create(db, { title: 'T', type: 'battlegrounds', startsAt: 1, repeat: 'none', reminders: '60', channelId: 'c', createdBy: 'a' });
  checkins.set(db, e.id, 'a', 'maybe');
  checkins.set(db, e.id, 'a', 'in');
  checkins.set(db, e.id, 'b', 'out');
  assert.deepEqual(checkins.forEvent(db, e.id).map((c) => [c.user_id, c.status]), [['a', 'in'], ['b', 'out']]);
});

test('seasons, results, history and attendance data', () => {
  const db = openDb(':memory:');
  const mk = (startsAt, type = 'battlegrounds') =>
    events.create(db, { title: 'BG', type, startsAt, repeat: 'none', reminders: '60', channelId: 'c', createdBy: 'a' });
  const before = mk(100);
  seasons.start(db, 'Season 14');
  const a = mk(200);
  const b = mk(300, 'team_event');
  for (const e of [before, a, b]) events.setStatus(db, e.id, 'started');
  assert.equal(before.season_id, null);
  assert.equal(a.season_id, seasons.findByName(db, 'season 14').id);

  events.setResult(db, a.id, { result: 'Won', points: 120, notes: null });
  assert.equal(events.latestStarted(db).id, b.id);
  assert.equal(events.latestOfType(db, 'battlegrounds').id, a.id);
  assert.deepEqual(events.history(db, a.season_id).map((e) => e.id), [b.id, a.id]);
  assert.deepEqual(events.history(db, a.season_id, 'battlegrounds').map((e) => [e.result, e.points]), [['Won', 120]]);
  assert.deepEqual(events.history(db, null).map((e) => e.id), [before.id]);

  checkins.set(db, a.id, 'u1', 'in');
  checkins.set(db, b.id, 'u1', 'out');
  assert.deepEqual(events.startedBetween(db, 150, 400).map((e) => e.id), [a.id, b.id]);
  assert.equal(checkins.forEvents(db, [a.id, b.id]).length, 2);
});

test('databases from older versions are upgraded', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const file = join(mkdtempSync(join(tmpdir(), 'scb-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, type TEXT NOT NULL, starts_at INTEGER NOT NULL,
            repeat TEXT NOT NULL DEFAULT 'none', reminders TEXT NOT NULL, sent TEXT NOT NULL DEFAULT '', channel_id TEXT NOT NULL,
            message_id TEXT, created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled');
            INSERT INTO events (title, type, starts_at, reminders, channel_id, created_by) VALUES ('Old', 'team_event', 5, '60', 'c', 'a');`);
  old.close();
  const db = openDb(file);
  const e = events.get(db, 1);
  assert.equal(e.title, 'Old');
  assert.equal(e.result, null);
  events.setResult(db, 1, { result: 'Won', points: null, notes: null });
  db.close();
});
