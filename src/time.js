import { DateTime } from 'luxon';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/**
 * Turn what someone typed into a start time (unix ms).
 * day:  "2026-12-21", "21/12/2026", "21/12", "today", "tomorrow", or a weekday like "monday" / "mon" (the next one).
 * time: "22:00", "10pm", "10:30pm", "2200".
 * Returns { ms } or { error }.
 */
export function parseStart(day, time, zone, now = DateTime.now().setZone(zone)) {
  const t = parseTime(time);
  if (!t) return { error: `I couldn't read the time "${time}". Try 22:00 or 10pm.` };

  const d = parseDay(day.trim().toLowerCase(), zone, now, t);
  if (!d) return { error: `I couldn't read the day "${day}". Try monday, tomorrow, 21/12 or 2026-12-21.` };

  const start = d.set({ hour: t.hour, minute: t.minute, second: 0, millisecond: 0 });
  if (!start.isValid) return { error: 'That date is not valid.' };
  if (start.toMillis() <= now.toMillis()) return { error: `That time (${start.toFormat('ccc d LLL HH:mm')}) is in the past.` };
  return { ms: start.toMillis() };
}

function parseTime(raw) {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '');
  let m = s.match(/^(\d{1,2})(?::?(\d{2}))?(am|pm)$/);
  if (m) {
    let hour = Number(m[1]) % 12;
    if (m[3] === 'pm') hour += 12;
    const minute = Number(m[2] ?? 0);
    return valid(hour, minute);
  }
  m = s.match(/^(\d{1,2})[:.]?(\d{2})$/);
  if (m) return valid(Number(m[1]), Number(m[2]));
  return null;
}

function valid(hour, minute) {
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? { hour, minute } : null;
}

function parseDay(s, zone, now, t) {
  const today = now.startOf('day');
  if (s === 'today') return today;
  if (s === 'tomorrow') return today.plus({ days: 1 });

  const wd = WEEKDAYS.findIndex((w) => s.length >= 3 && w.startsWith(s));
  if (wd !== -1) {
    // Next occurrence of that weekday; today counts if the time hasn't passed yet.
    let diff = (wd + 1 - now.weekday + 7) % 7;
    const candidate = today.plus({ days: diff }).set({ hour: t.hour, minute: t.minute });
    if (diff === 0 && candidate <= now) diff = 7;
    return today.plus({ days: diff });
  }

  let d = DateTime.fromISO(s, { zone });
  if (d.isValid) return d;
  d = DateTime.fromFormat(s, 'd/M/yyyy', { zone });
  if (d.isValid) return d;
  d = DateTime.fromFormat(s, 'd/M', { zone });
  if (d.isValid) return d < today ? d.plus({ years: 1 }) : d;
  return null;
}

/** Same wall-clock time one week later (keeps 10pm at 10pm across the clock change). */
export function nextWeek(ms, zone) {
  return DateTime.fromMillis(ms, { zone }).plus({ weeks: 1 }).toMillis();
}

/** Discord timestamp tags: show in each reader's own timezone. */
export const ts = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;

export function parseReminders(raw) {
  if (!raw) return '60,15';
  const mins = raw.split(/[,\s]+/).filter(Boolean).map(Number);
  if (mins.some((n) => !Number.isInteger(n) || n < 1 || n > 10080)) return null;
  return [...new Set(mins)].sort((a, b) => b - a).join(',');
}
