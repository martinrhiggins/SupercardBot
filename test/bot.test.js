import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { openDb, roster, events, checkins, cards } from '../src/db.js';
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

test('dueActions sends on time, skips stale reminders', () => {
  const start = Date.UTC(2026, 11, 14, 22);
  const e = { starts_at: start, reminders: '60,15', sent: '' };
  assert.deepEqual(dueActions(e, start - 61 * 60e3), { reminders: [], skipped: [], start: false });
  assert.deepEqual(dueActions(e, start - 59 * 60e3), { reminders: ['60'], skipped: [], start: false });
  assert.deepEqual(dueActions(e, start - 14 * 60e3), { reminders: ['15'], skipped: ['60'], start: false });
  assert.deepEqual(dueActions({ ...e, sent: '60,15' }, start), { reminders: [], skipped: [], start: true });
});

test('roster, check-ins, inactivity and cards', () => {
  const db = openDb(':memory:');
  roster.upsert(db, { userId: 'a', ign: 'Alpha', tier: 'Mythic' });
  roster.upsert(db, { userId: 'b', ign: 'Bravo' });
  roster.upsert(db, { userId: 'a', ign: 'Alpha2' });
  assert.equal(roster.get(db, 'a').tier, 'Mythic');
  assert.equal(roster.get(db, 'a').ign, 'Alpha2');

  const e = events.create(db, { title: 'Team Event', type: 'team_event', startsAt: 1, repeat: 'none', reminders: '60', channelId: 'c', createdBy: 'a' });
  checkins.set(db, e.id, 'a', 'maybe');
  checkins.set(db, e.id, 'a', 'in');
  checkins.set(db, e.id, 'b', 'out');
  events.setStatus(db, e.id, 'started');
  const inactive = roster.inactive(db, 3);
  assert.equal(inactive.events, 1);
  assert.deepEqual(inactive.members.map((m) => m.ign), ['Bravo']);
  assert.equal(roster.all(db).find((m) => m.user_id === 'a').last_in, 1);

  cards.upsert(db, { userId: 'a', name: 'Tribal Chief', tier: 'Mythic' });
  cards.upsert(db, { userId: 'a', name: 'tribal chief', notes: 'lvl 5' });
  assert.equal(cards.forUser(db, 'a').length, 1);
  assert.equal(cards.forUser(db, 'a')[0].notes, 'lvl 5');
  assert.equal(cards.search(db, 'chief')[0].ign, 'Alpha2');
  assert.ok(cards.remove(db, 'a', 'TRIBAL CHIEF'));
});

test('scheduler: reminder, start ping, and next weekly event', async () => {
  const db = openDb(':memory:');
  const sent = [];
  let posts = 0;
  const channel = {
    send: async (m) => { sent.push(m.content ?? '(post)'); return { id: `m${++posts}` }; },
    messages: { fetch: async () => ({ edit: async () => {} }) },
  };
  const client = { channels: { fetch: async () => channel } };
  const start = DateTime.fromISO('2026-12-14T22:00', { zone: Z }).toMillis();
  const e = events.create(db, { title: 'Team Event', type: 'team_event', startsAt: start, repeat: 'weekly', reminders: '60,15', channelId: 'c', createdBy: 'x' });
  events.setMessage(db, e.id, 'm0');
  checkins.set(db, e.id, 'u1', 'in');

  await tick(client, db, start - 60 * 60e3);
  assert.match(sent.at(-1), /starts/);
  await tick(client, db, start - 60 * 60e3 + 30e3); // no duplicate
  assert.equal(sent.length, 1);
  await tick(client, db, start);
  assert.match(sent.join('\n'), /starting now! <@u1>/);
  const next = events.upcoming(db);
  assert.equal(next.length, 1);
  assert.equal(DateTime.fromMillis(next[0].starts_at, { zone: Z }).toFormat('yyyy-MM-dd HH:mm'), '2026-12-21 22:00');
  assert.equal(events.get(db, e.id).repeat, 'none');
});

test('tier list sorts cards and roster; old databases get upgraded', async () => {
  const { tiers } = await import('../src/db.js');
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');

  // A database from v1 (no image_file column) opens and upgrades cleanly.
  const file = join(mkdtempSync(join(tmpdir(), 'scb-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
            tier TEXT, notes TEXT, updated_at INTEGER NOT NULL, UNIQUE (user_id, name));
            INSERT INTO cards (user_id, name, tier, updated_at) VALUES ('a', 'Old Card', 'Low', 1);`);
  old.close();
  const db = openDb(file);
  assert.equal(cards.get(db, 'a', 'old card').image_file, null);

  tiers.replace(db, ['High', 'Mid', 'Low']);
  assert.equal(tiers.canonical(db, 'mid'), 'Mid');
  assert.deepEqual(tiers.suggest(db, 'i'), ['High', 'Mid']);
  cards.upsert(db, { userId: 'a', name: 'Zed', tier: 'High', imageFile: 'x.png' });
  cards.upsert(db, { userId: 'a', name: 'Alpha', tier: 'Unknown' });
  assert.deepEqual(cards.forUser(db, 'a').map((c) => c.name), ['Zed', 'Old Card', 'Alpha']);
  cards.upsert(db, { userId: 'a', name: 'zed', notes: 'kept picture' });
  assert.equal(cards.get(db, 'a', 'Zed').image_file, 'x.png');
  assert.deepEqual(cards.namesLike(db, 'a', 'd'), ['Old Card', 'Zed']);
  assert.equal(cards.remove(db, 'a', 'ZED').image_file, 'x.png');

  roster.upsert(db, { userId: 'a', ign: 'Aaa', tier: 'Low' });
  roster.upsert(db, { userId: 'b', ign: 'Bbb', tier: 'High' });
  assert.deepEqual(roster.all(db).map((m) => m.ign), ['Bbb', 'Aaa']);
  db.close();
});

test('image checks', async () => {
  const { checkAttachment } = await import('../src/images.js');
  assert.equal(checkAttachment({ contentType: 'image/png', size: 1000 }), null);
  assert.ok(checkAttachment({ contentType: 'application/pdf', size: 1000 }));
  assert.ok(checkAttachment({ contentType: 'image/jpeg', size: 20e6 }));
});
