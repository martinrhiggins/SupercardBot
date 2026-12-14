import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      title        TEXT NOT NULL,
      type         TEXT NOT NULL,
      starts_at    INTEGER NOT NULL,          -- unix ms (UTC)
      repeat       TEXT NOT NULL DEFAULT 'none', -- 'none' | 'weekly'
      reminders    TEXT NOT NULL,             -- e.g. "60,15" (minutes before start)
      sent         TEXT NOT NULL DEFAULT '',  -- reminders already sent, e.g. "60"
      channel_id   TEXT NOT NULL,
      message_id   TEXT,
      created_by   TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'scheduled' -- 'scheduled' | 'started' | 'cancelled'
    );
    CREATE TABLE IF NOT EXISTS checkins (
      event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id    TEXT NOT NULL,
      status     TEXT NOT NULL,               -- 'in' | 'out' | 'maybe'
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS seasons (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      started_at INTEGER NOT NULL
    );
  `);
  // Add columns that newer versions need to databases made by older ones.
  const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  const add = { season_id: 'INTEGER', result: 'TEXT', points: 'INTEGER', result_notes: 'TEXT' };
  for (const [name, type] of Object.entries(add)) {
    if (!cols.includes(name)) db.exec(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
  }
  return db;
}

// ---------- Events ----------
export const events = {
  create(db, e) {
    const season = seasons.current(db);
    const r = db.prepare(`INSERT INTO events (title, type, starts_at, repeat, reminders, channel_id, created_by, season_id)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(e.title, e.type, e.startsAt, e.repeat, e.reminders, e.channelId, e.createdBy, season?.id ?? null);
    return this.get(db, Number(r.lastInsertRowid));
  },
  get(db, id) {
    return db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  },
  setMessage(db, id, messageId) {
    db.prepare('UPDATE events SET message_id = ? WHERE id = ?').run(messageId, id);
  },
  upcoming(db) {
    return db.prepare(`SELECT * FROM events WHERE status = 'scheduled' ORDER BY starts_at`).all();
  },
  markReminderSent(db, id, minutes) {
    const e = this.get(db, id);
    const sent = e.sent ? e.sent.split(',') : [];
    sent.push(String(minutes));
    db.prepare('UPDATE events SET sent = ? WHERE id = ?').run(sent.join(','), id);
  },
  setStatus(db, id, status) {
    db.prepare('UPDATE events SET status = ? WHERE id = ?').run(status, id);
  },
  latestStarted(db) {
    return db.prepare(`SELECT * FROM events WHERE status = 'started' ORDER BY starts_at DESC LIMIT 1`).get();
  },
  /** Most recent event of a type (any status except cancelled), for /event repeat. */
  latestOfType(db, type) {
    return db.prepare(`SELECT * FROM events WHERE type = ? AND status != 'cancelled' ORDER BY starts_at DESC LIMIT 1`).get(type);
  },
  setResult(db, id, { result, points, notes }) {
    db.prepare('UPDATE events SET result = ?, points = ?, result_notes = ? WHERE id = ?').run(result, points, notes, id);
  },
  /** Started events in a season (or with no season if seasonId is null), newest first. */
  history(db, seasonId, type = null) {
    return db.prepare(`SELECT * FROM events WHERE status = 'started' AND season_id IS ?
                       AND (? IS NULL OR type = ?) ORDER BY starts_at DESC`).all(seasonId, type, type);
  },
  /** Started events whose start time is in [from, to). */
  startedBetween(db, from, to) {
    return db.prepare(`SELECT * FROM events WHERE status = 'started' AND starts_at >= ? AND starts_at < ? ORDER BY starts_at`).all(from, to);
  },
  stopRepeat(db, id) {
    db.prepare(`UPDATE events SET repeat = 'none' WHERE id = ?`).run(id);
  },
};

// ---------- Check-ins ----------
export const checkins = {
  set(db, eventId, userId, status) {
    db.prepare(`INSERT INTO checkins (event_id, user_id, status, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (event_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`)
      .run(eventId, userId, status, Date.now());
  },
  forEvent(db, eventId) {
    return db.prepare('SELECT * FROM checkins WHERE event_id = ? ORDER BY updated_at').all(eventId);
  },
  /** People who answered any of the last N started events: the team's "regulars". */
  regulars(db, lastN = 4) {
    return db.prepare(`SELECT DISTINCT c.user_id FROM checkins c WHERE c.event_id IN (
                         SELECT id FROM events WHERE status = 'started' ORDER BY starts_at DESC LIMIT ?)`)
      .all(lastN).map((r) => r.user_id);
  },
  forEvents(db, ids) {
    if (!ids.length) return [];
    return db.prepare(`SELECT * FROM checkins WHERE event_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  },
};

// ---------- Seasons ----------
export const seasons = {
  current(db) {
    return db.prepare('SELECT * FROM seasons ORDER BY id DESC LIMIT 1').get();
  },
  start(db, name) {
    const r = db.prepare('INSERT INTO seasons (name, started_at) VALUES (?, ?)').run(name, Date.now());
    return db.prepare('SELECT * FROM seasons WHERE id = ?').get(Number(r.lastInsertRowid));
  },
  findByName(db, name) {
    return db.prepare('SELECT * FROM seasons WHERE name = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1').get(name.trim());
  },
  all(db) {
    return db.prepare('SELECT * FROM seasons ORDER BY id DESC LIMIT 25').all();
  },
};

