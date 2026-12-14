import { events } from './db.js';
import { config } from './config.js';
import { nextWeek, ts } from './time.js';
import { postEvent, refreshEventPost, summarise } from './eventPost.js';

const MIN = 60_000;
// If the bot was offline and a reminder is more than this late, skip it instead of sending a stale ping.
const LATE_GRACE = 5 * MIN;

/**
 * Work out what should happen for one event right now. Pure, so it can be tested.
 * Returns { reminders: [minutes to send], skipped: [minutes too late to send], start: boolean }
 */
export function dueActions(event, now) {
  const sent = new Set(event.sent ? event.sent.split(',') : []);
  const reminders = [];
  const skipped = [];
  for (const m of event.reminders.split(',')) {
    if (sent.has(m)) continue;
    const at = event.starts_at - Number(m) * MIN;
    if (now < at) continue;
    if (now - at > LATE_GRACE || now >= event.starts_at) skipped.push(m);
    else reminders.push(m);
  }
  return { reminders, skipped, start: now >= event.starts_at };
}

export async function scheduleNextWeek(client, db, event) {
  const next = events.create(db, {
    title: event.title,
    type: event.type,
    startsAt: nextWeek(event.starts_at, config.timezone),
    repeat: 'weekly',
    reminders: event.reminders,
    channelId: event.channel_id,
    createdBy: event.created_by,
  });
  // The old post keeps its history; only the newest week repeats.
  events.stopRepeat(db, event.id);
  await postEvent(client, db, next);
  return next;
}

async function send(client, channelId, content, allowedMentions) {
  const channel = await client.channels.fetch(channelId);
  await channel.send({ content, allowedMentions });
}

export async function tick(client, db, now = Date.now()) {
  for (const event of events.upcoming(db)) {
    try {
      const { reminders, skipped, start } = dueActions(event, now);
      for (const m of skipped) events.markReminderSent(db, event.id, m);

      if (reminders.length && !start) {
        // Several could be due at once after downtime: only send the closest one.
        const m = Math.min(...reminders.map(Number));
        reminders.forEach((r) => events.markReminderSent(db, event.id, r));
        const by = summarise(db, event.id);
        const role = config.teamRoleId ? `<@&${config.teamRoleId}> ` : '';
        await send(client, event.channel_id,
          `${role}⏰ **${event.title}** starts ${ts(event.starts_at, 'R')}. ✅ ${by.in.length} in so far. Not checked in yet? Use the buttons on the event post.`,
          { roles: config.teamRoleId ? [config.teamRoleId] : [] });
      }

      if (start) {
        events.setStatus(db, event.id, 'started');
        const started = events.get(db, event.id);
        await refreshEventPost(client, db, started);
        const by = summarise(db, event.id);
        if (by.in.length) {
          await send(client, event.channel_id, `🔔 **${event.title}** is starting now! ${by.in.join(' ')}`,
            { users: by.in.map((u) => u.slice(2, -1)) });
        }
        if (started.repeat === 'weekly') await scheduleNextWeek(client, db, started);
      }
    } catch (err) {
      console.error(`Scheduler error for event #${event.id}:`, err);
    }
  }
}

export function startScheduler(client, db, everyMs = 30_000) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await tick(client, db); } finally { running = false; }
  };
  run();
  return setInterval(run, everyMs);
}
