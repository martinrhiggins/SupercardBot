import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS members (
      user_id    TEXT PRIMARY KEY,
      ign        TEXT NOT NULL,
      tier       TEXT,
      timezone   TEXT,
      notes      TEXT,
      joined_at  INTEGER NOT NULL
    );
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
    CREATE TABLE IF NOT EXISTS cards (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT NOT NULL,
      name       TEXT NOT NULL COLLATE NOCASE,
      tier       TEXT,
      notes      TEXT,
      updated_at INTEGER NOT NULL,
      UNIQUE (user_id, name)
    );
    CREATE TABLE IF NOT EXISTS tiers (
      position INTEGER PRIMARY KEY,           -- 1 = highest
      name     TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
  `);
  // Upgrades for databases created by earlier versions.
  const cardCols = db.prepare('PRAGMA table_info(cards)').all().map((c) => c.name);
  if (!cardCols.includes('image_file')) db.exec('ALTER TABLE cards ADD COLUMN image_file TEXT');
  return db;
}

// ---------- Roster ----------
export const roster = {
  upsert(db, { userId, ign, tier = null, timezone = null, notes = null }) {
    const existing = this.get(db, userId);
    if (existing) {
      db.prepare(`UPDATE members SET ign = ?, tier = COALESCE(?, tier), timezone = COALESCE(?, timezone),
                  notes = COALESCE(?, notes) WHERE user_id = ?`).run(ign ?? existing.ign, tier, timezone, notes, userId);
    } else {
      db.prepare(`INSERT INTO members (user_id, ign, tier, timezone, notes, joined_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(userId, ign, tier, timezone, notes, Date.now());
    }
    return { created: !existing };
  },
  get(db, userId) {
    return db.prepare('SELECT * FROM members WHERE user_id = ?').get(userId);
  },
  remove(db, userId) {
    return db.prepare('DELETE FROM members WHERE user_id = ?').run(userId).changes > 0;
  },
  all(db) {
    // Includes each member's most recent "in" check-in for an event that has started.
    return db.prepare(`
      SELECT m.*, (
        SELECT MAX(e.starts_at) FROM checkins c JOIN events e ON e.id = c.event_id
        WHERE c.user_id = m.user_id AND c.status = 'in' AND e.status = 'started'
      ) AS last_in
      FROM members m LEFT JOIN tiers t ON t.name = m.tier
      ORDER BY COALESCE(t.position, 9999), m.ign COLLATE NOCASE`).all();
  },
  inactive(db, lastN) {
    // Members who did not check "in" to any of the last N started events.
    const recent = db.prepare(`SELECT id FROM events WHERE status = 'started' ORDER BY starts_at DESC LIMIT ?`).all(lastN);
    if (recent.length === 0) return { events: 0, members: [] };
    const ids = recent.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const members = db.prepare(`
      SELECT m.* FROM members m WHERE NOT EXISTS (
        SELECT 1 FROM checkins c WHERE c.user_id = m.user_id AND c.status = 'in' AND c.event_id IN (${placeholders})
      ) ORDER BY m.ign COLLATE NOCASE`).all(...ids);
    return { events: ids.length, members };
  },
};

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

// ---------- Cards ----------
export const cards = {
  upsert(db, { userId, name, tier = null, notes = null, imageFile = null }) {
    db.prepare(`INSERT INTO cards (user_id, name, tier, notes, image_file, updated_at) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, name) DO UPDATE SET tier = COALESCE(excluded.tier, tier),
                notes = COALESCE(excluded.notes, notes), image_file = COALESCE(excluded.image_file, image_file),
                updated_at = excluded.updated_at`)
      .run(userId, name.trim(), tier, notes, imageFile, Date.now());
    return this.get(db, userId, name);
  },
  get(db, userId, name) {
    return db.prepare('SELECT * FROM cards WHERE user_id = ? AND name = ?').get(userId, name.trim());
  },
  remove(db, userId, name) {
    const card = this.get(db, userId, name);
    if (!card) return null;
    db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    return card;
  },
  forUser(db, userId) {
    return db.prepare(`SELECT c.* FROM cards c LEFT JOIN tiers t ON t.name = c.tier
                       WHERE c.user_id = ? ORDER BY COALESCE(t.position, 9999), c.name COLLATE NOCASE`).all(userId);
  },
  namesLike(db, userId, text) {
    return db.prepare(`SELECT name FROM cards WHERE user_id = ? AND name LIKE ? ORDER BY name COLLATE NOCASE LIMIT 25`)
      .all(userId, `%${text}%`).map((r) => r.name);
  },
  search(db, text) {
    return db.prepare(`SELECT c.*, m.ign FROM cards c LEFT JOIN members m ON m.user_id = c.user_id
                       LEFT JOIN tiers t ON t.name = c.tier
                       WHERE c.name LIKE ? ORDER BY COALESCE(t.position, 9999), c.name COLLATE NOCASE`).all(`%${text.trim()}%`);
  },
};

// ---------- Team tier list (highest first) ----------
export const tiers = {
  all(db) {
    return db.prepare('SELECT * FROM tiers ORDER BY position').all();
  },
  replace(db, names) {
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM tiers');
      const ins = db.prepare('INSERT INTO tiers (position, name) VALUES (?, ?)');
      names.forEach((n, i) => ins.run(i + 1, n));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },
  /** Return the official spelling of a tier, if it's on the list. */
  canonical(db, name) {
    return db.prepare('SELECT name FROM tiers WHERE name = ?').get(name?.trim() ?? '')?.name ?? null;
  },
  suggest(db, text) {
    return db.prepare('SELECT name FROM tiers WHERE name LIKE ? ORDER BY position LIMIT 25').all(`%${text}%`).map((r) => r.name);
  },
};
