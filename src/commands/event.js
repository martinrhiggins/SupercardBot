import { SlashCommandBuilder, ChannelType } from 'discord.js';
import { events, checkins } from '../db.js';
import { config } from '../config.js';
import { parseStart, parseReminders, ts } from '../time.js';
import { EVENT_TYPES, buildEventMessage, postEvent, refreshEventPost, summarise } from '../eventPost.js';
import { scheduleNextWeek } from '../scheduler.js';
import { clip, denyIfNotLeader, ephemeral } from '../util.js';

export const data = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Team events, reminders and check-ins')
  .addSubcommand((s) => s.setName('create').setDescription('Leaders: schedule an event with reminders and check-in buttons')
    .addStringOption((o) => o.setName('type').setDescription('What kind of event').setRequired(true)
      .addChoices(...Object.entries(EVENT_TYPES).map(([value, name]) => ({ name, value }))))
    .addStringOption((o) => o.setName('day').setDescription('monday, tomorrow, 21/12 or 2026-12-21').setRequired(true))
    .addStringOption((o) => o.setName('time').setDescription(`Start time in UK time, e.g. 22:00 or 10pm`).setRequired(true))
    .addBooleanOption((o) => o.setName('weekly').setDescription('Repeat every week at the same time?'))
    .addStringOption((o) => o.setName('title').setDescription('Optional title, e.g. "Battlegrounds round 2"').setMaxLength(80))
    .addStringOption((o) => o.setName('reminders').setDescription('Minutes before start to remind, e.g. "60,15" (default)'))
    .addChannelOption((o) => o.setName('channel').setDescription('Where to post (default: this channel)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('list').setDescription('Show upcoming events'))
  .addSubcommand((s) => s.setName('who').setDescription("See who's in for an event")
    .addIntegerOption((o) => o.setName('id').setDescription('Event number (shown on the post)').setRequired(true)))
  .addSubcommand((s) => s.setName('cancel').setDescription('Leaders: cancel an event')
    .addIntegerOption((o) => o.setName('id').setDescription('Event number (shown on the post)').setRequired(true))
    .addBooleanOption((o) => o.setName('stop_repeating').setDescription('For a weekly event: also stop future weeks (default: yes)')));

export async function execute(interaction, { db, client }) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'list') {
    const list = events.upcoming(db);
    if (!list.length) return interaction.reply(ephemeral('No upcoming events. Leaders can add one with `/event create`.'));
    const lines = list.map((e) => {
      const n = summarise(db, e.id).in.length;
      return `**#${e.id} ${e.title}** · ${ts(e.starts_at, 'F')} (${ts(e.starts_at, 'R')})${e.repeat === 'weekly' ? ' · 🔁 weekly' : ''} · ✅ ${n}`;
    });
    return interaction.reply(ephemeral(clip(lines.join('\n'), 1900)));
  }

  if (sub === 'who') {
    const e = events.get(db, interaction.options.getInteger('id', true));
    if (!e) return interaction.reply(ephemeral("I can't find that event number."));
    const by = summarise(db, e.id);
    return interaction.reply({
      ...ephemeral(clip(`**#${e.id} ${e.title}** · ${ts(e.starts_at, 'F')}\n✅ In (${by.in.length}): ${by.in.join(', ') || 'nobody'}\n❓ Maybe (${by.maybe.length}): ${by.maybe.join(', ') || 'nobody'}\n❌ Out (${by.out.length}): ${by.out.join(', ') || 'nobody'}`, 1900)),
      allowedMentions: { users: [] },
    });
  }

  if (await denyIfNotLeader(interaction)) return;

  if (sub === 'create') {
    const type = interaction.options.getString('type', true);
    const start = parseStart(interaction.options.getString('day', true), interaction.options.getString('time', true), config.timezone);
    if (start.error) return interaction.reply(ephemeral(start.error));
    const reminders = parseReminders(interaction.options.getString('reminders'));
    if (!reminders) return interaction.reply(ephemeral('Reminders should be minutes before the start, separated by commas, e.g. `60,15`.'));
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;

    const event = events.create(db, {
      title: interaction.options.getString('title') || EVENT_TYPES[type],
      type,
      startsAt: start.ms,
      repeat: interaction.options.getBoolean('weekly') ? 'weekly' : 'none',
      reminders,
      channelId: channel.id,
      createdBy: interaction.user.id,
    });
    try {
      await postEvent(client, db, event, { pingRole: config.teamRoleId });
    } catch (err) {
      events.setStatus(db, event.id, 'cancelled');
      return interaction.reply(ephemeral(`I couldn't post in ${channel}. Check I have permission to send messages there. (${err.message})`));
    }
    return interaction.reply(ephemeral(`Scheduled **#${event.id} ${event.title}** for ${ts(event.starts_at, 'F')} in ${channel}. Reminders: ${reminders.split(',').map((m) => `${m} min`).join(', ')} before.`));
  }

  if (sub === 'cancel') {
    const e = events.get(db, interaction.options.getInteger('id', true));
    if (!e || e.status !== 'scheduled') return interaction.reply(ephemeral("I can't find an upcoming event with that number."));
    events.setStatus(db, e.id, 'cancelled');
    if (interaction.options.getBoolean('stop_repeating') ?? true) events.stopRepeat(db, e.id);
    const updated = events.get(db, e.id);
    await refreshEventPost(client, db, updated);
    const stillWeekly = updated.repeat === 'weekly';
    if (stillWeekly) {
      // Cancel just this week: schedule next week's straight away.
      await scheduleNextWeek(client, db, updated);
    }
    return interaction.reply(ephemeral(`Cancelled #${e.id}.${stillWeekly ? " Next week's event has been posted." : ''}`));
  }
}

/** Button handler for ✅ / ❓ / ❌ on event posts. */
export async function handleCheckinButton(interaction, { db, client }) {
  const [, idStr, status] = interaction.customId.split(':');
  const e = events.get(db, Number(idStr));
  if (!e) return interaction.reply(ephemeral('That event no longer exists.'));
  if (e.status !== 'scheduled') return interaction.reply(ephemeral('Check-ins for this event are closed.'));
  checkins.set(db, e.id, interaction.user.id, status);
  await interaction.update(buildEventMessage(db, e));
}
