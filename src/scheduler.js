import { events, checkins } from './db.js';
import { config } from './config.js';
import { nextWeek, ts } from './time.js';
import { postEvent, refreshEventPost, summarise } from './eventPost.js';

const MIN = 60_000;
// If the bot was offline and a reminder is more than this late, skip it instead of sending a stale ping.
const LATE_GRACE = 5 * MIN;

/**
 * Work out what should happen for one event right now. Pure, so it can be tested.
 * Returns { reminders, skipped, nudge, start }:
 *   reminders: minutes-before values to send now; skipped: ones too late to send (incl. "nudge");
 *   nudge: whether to @mention people who haven't answered; start: whether the event has begun.
 */
export function dueActions(event, now, nudgeMinutes = config.nudgeMinutes) {
  const sent = new Set(event.sent ? event.sent.split(',') : []);
  const reminders = [];
  const skipped = [];
  const due = (minutes) => {
    const at = event.starts_at - minutes * MIN;
    if (now < at) return 'not-yet';
    return now - at > LATE_GRACE || now >= event.starts_at ? 'late' : 'now';
  };
  for (const m of event.reminders.split(',')) {
    if (sent.has(m)) continue;
    const d = due(Number(m));
    if (d === 'now') reminders.push(m);
    else if (d === 'late') skipped.push(m);
  }
  let nudge = false;
  if (nudgeMinutes > 0 && !sent.has('nudge')) {
    const d = due(nudgeMinutes);
    if (d === 'now') nudge = true;
    else if (d === 'late') skipped.push('nudge');
  }
  return { reminders, skipped, nudge, start: now >= event.starts_at };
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

const postLink = (event) =>
  event.message_id ? `https://discord.com/channels/${config.guildId}/${event.channel_id}/${event.message_id}` : null;

/** DM each person who's in. People with DMs closed are skipped quietly. */
async function dmIn(client, ids, text) {
  let ok = 0;
  for (const id of ids) {
    try {
      const user = await client.users.fetch(id);
      await user.send(text);
      ok++;
    } catch { /* DMs closed or user left */ }
  }
  return ok;
}

/** Who should have answered: the team role (if allowed) or the regulars. */
async function expectedMembers(client, db, event) {
  if (config.membersIntent && config.teamRoleId) {
    try {
      const channel = await client.channels.fetch(event.channel_id);
      const members = await channel.guild.members.fetch();
      return members.filter((m) => !m.user.bot && m.roles.cache.has(config.teamRoleId)).map((m) => m.id);
    } catch (err) {
      console.warn('Could not list team role members, using regulars instead:', err.message);
    }
  }
  return checkins.regulars(db, 4);
}

export async function tick(client, db, now = Date.now()) {
  for (const event of events.upcoming(db)) {
    try {
      const { reminders, skipped, nudge, start } = dueActions(event, now);
      for (const m of skipped) events.markReminderSent(db, event.id, m);
      const ids = (list) => list.map((u) => u.slice(2, -1));

      if (nudge && !start) {
        events.markReminderSent(db, event.id, 'nudge');
        const answered = new Set(checkins.forEvent(db, event.id).map((c) => c.user_id));
        const missing = (await expectedMembers(client, db, event)).filter((id) => !answered.has(id));
        if (missing.length) {
          await send(client, event.channel_id,
            `👀 ${missing.map((id) => `<@${id}>`).join(' ')}: are you in for **${event.title}** ${ts(event.starts_at, 'R')}? Please tap ✅, ❓ or ❌ on the event post${postLink(event) ? `: ${postLink(event)}` : '.'}`,
            { users: missing });
        }
      }

      if (reminders.length && !start) {
        // Several could be due at once after downtime: only send the closest one.
        reminders.forEach((r) => events.markReminderSent(db, event.id, r));
        const by = summarise(db, event.id);
        const role = config.teamRoleId ? `<@&${config.teamRoleId}> ` : '';
        await send(client, event.channel_id,
          `${role}⏰ **${event.title}** starts ${ts(event.starts_at, 'R')}. ✅ ${by.in.length} in so far. Not checked in yet? Use the buttons on the event post.`,
          { roles: config.teamRoleId ? [config.teamRoleId] : [] });
        if (config.dmReminders && by.in.length) {
          await dmIn(client, ids(by.in),
            `⏰ Reminder: **${event.title}** starts ${ts(event.starts_at, 'R')} (${ts(event.starts_at, 't')}). You said you're in. 💪${postLink(event) ? `\n${postLink(event)}` : ''}`);
        }
      }

      if (start) {
        events.setStatus(db, event.id, 'started');
        const started = events.get(db, event.id);
        await refreshEventPost(client, db, started);
        const by = summarise(db, event.id);
        if (by.in.length) {
          await send(client, event.channel_id, `🔔 **${event.title}** is starting now! ${by.in.join(' ')}`, { users: ids(by.in) });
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
