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
  `);
  return db;
}

// ---------- Events ----------
export const events = {
  create(db, e) {
    const r = db.prepare(`INSERT INTO events (title, type, starts_at, repeat, reminders, channel_id, created_by)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(e.title, e.type, e.startsAt, e.repeat, e.reminders, e.channelId, e.createdBy);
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
};

