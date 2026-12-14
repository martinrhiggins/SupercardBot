import { SlashCommandBuilder, ChannelType, EmbedBuilder } from 'discord.js';
import { DateTime } from 'luxon';
import { events, checkins, seasons } from '../db.js';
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
  .addSubcommand((s) => s.setName('repeat').setDescription('Leaders: copy the last event of a type to a new day')
    .addStringOption((o) => o.setName('day').setDescription('monday, tomorrow, 21/12 or 2026-12-21').setRequired(true))
    .addStringOption((o) => o.setName('time').setDescription('Start time in UK time (default: same as last time)'))
    .addStringOption((o) => o.setName('type').setDescription('Which kind of event to copy (default: Team Battlegrounds)')
      .addChoices(...Object.entries(EVENT_TYPES).map(([value, name]) => ({ name, value })))))
  .addSubcommand((s) => s.setName('result').setDescription('Leaders: record how an event went')
    .addStringOption((o) => o.setName('result').setDescription('e.g. Won, Lost, 2nd place').setRequired(true).setMaxLength(60))
    .addIntegerOption((o) => o.setName('points').setDescription('Points scored (optional)'))
    .addStringOption((o) => o.setName('notes').setDescription('Anything worth remembering').setMaxLength(200))
    .addIntegerOption((o) => o.setName('id').setDescription('Event number (default: the most recent event)')))
  .addSubcommand((s) => s.setName('history').setDescription('Results for a season')
    .addStringOption((o) => o.setName('season').setDescription('Season name (default: current season)').setAutocomplete(true))
    .addStringOption((o) => o.setName('type').setDescription('Only one kind of event')
      .addChoices(...Object.entries(EVENT_TYPES).map(([value, name]) => ({ name, value })))))
  .addSubcommand((s) => s.setName('season').setDescription('Leaders: start a new season (new events go into it)')
    .addStringOption((o) => o.setName('name').setDescription('e.g. Season 14').setRequired(true).setMaxLength(40)))
  .addSubcommand((s) => s.setName('stats').setDescription('Attendance over recent events')
    .addIntegerOption((o) => o.setName('days').setDescription('How far back to look (default 30)').setMinValue(1).setMaxValue(365))
    .addUserOption((o) => o.setName('member').setDescription('One person, event by event')))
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

  if (sub === 'history') {
    const name = interaction.options.getString('season');
    const season = name ? seasons.findByName(db, name) : seasons.current(db);
    if (name && !season) return interaction.reply(ephemeral(`I can't find a season called "${name}".`));
    const list = events.history(db, season?.id ?? null, interaction.options.getString('type'));
    const title = season ? season.name : 'Before any season';
    if (!list.length) return interaction.reply(ephemeral(`No events have finished in ${title} yet.`));
    const total = list.reduce((sum, e) => sum + (e.points ?? 0), 0);
    const hasPoints = list.some((e) => e.points !== null);
    const lines = list.map((e) => {
      const n = summarise(db, e.id).in.length;
      const res = e.result ? `**${e.result}**${e.points !== null ? ` · ${e.points} pts` : ''}${e.result_notes ? ` · _${e.result_notes}_` : ''}` : '_no result logged_';
      return `${ts(e.starts_at, 'd')} · ${e.title} (#${e.id}) · ✅ ${n} · ${res}`;
    });
    const embed = new EmbedBuilder().setTitle(`${title}: results`).setColor(0x16a085)
      .setDescription(clip(lines.join('\n')))
      .setFooter({ text: `${list.length} events${hasPoints ? ` · ${total} points in total` : ''}` });
    return interaction.reply({ embeds: [embed] });
  }

  if (sub === 'stats') {
    const days = interaction.options.getInteger('days') ?? 30;
    const to = Date.now();
    const list = events.startedBetween(db, to - days * 86_400_000, to);
    if (!list.length) return interaction.reply(ephemeral(`No events have run in the last ${days} days.`));
    const rows = checkins.forEvents(db, list.map((e) => e.id));
    const member = interaction.options.getUser('member');

    if (member) {
      const mine = new Map(rows.filter((r) => r.user_id === member.id).map((r) => [r.event_id, r.status]));
      const icon = { in: '✅', maybe: '❓', out: '❌' };
      const inCount = [...mine.values()].filter((v) => v === 'in').length;
      const lines = list.map((e) => `${icon[mine.get(e.id)] ?? '➖'} ${ts(e.starts_at, 'd')} · ${e.title}`);
      return interaction.reply({ ...ephemeral(clip(`**${member}** in the last ${days} days: ✅ in for ${inCount} of ${list.length} events (${Math.round((100 * inCount) / list.length)}%)\n${lines.join('\n')}\n➖ = no answer`, 1900)), allowedMentions: { users: [] } });
    }

    const per = new Map();
    for (const r of rows) {
      const p = per.get(r.user_id) ?? { in: 0, maybe: 0, out: 0 };
      p[r.status]++;
      per.set(r.user_id, p);
    }
    const sorted = [...per.entries()].sort((a, b) => b[1].in - a[1].in || b[1].maybe - a[1].maybe);
    const lines = sorted.map(([id, p]) => {
      const none = list.length - p.in - p.maybe - p.out;
      return `<@${id}> · ✅ ${p.in}/${list.length} (${Math.round((100 * p.in) / list.length)}%)${p.maybe ? ` · ❓ ${p.maybe}` : ''}${p.out ? ` · ❌ ${p.out}` : ''}${none ? ` · ➖ ${none}` : ''}`;
    });
    const embed = new EmbedBuilder().setTitle(`Attendance: last ${days} days (${list.length} events)`).setColor(0x2980b9)
      .setDescription(clip(lines.join('\n') || 'Nobody answered any of them.'))
      .setFooter({ text: '✅ in · ❓ maybe · ❌ out · ➖ no answer' });
    return interaction.reply({ embeds: [embed], allowedMentions: { users: [] } });
  }

  if (await denyIfNotLeader(interaction)) return;

  if (sub === 'season') {
    const name = interaction.options.getString('name', true).trim();
    const s = seasons.start(db, name);
    return interaction.reply(ephemeral(`Started **${s.name}**. Events created from now on count towards it.`));
  }

  if (sub === 'result') {
    const id = interaction.options.getInteger('id');
    const e = id ? events.get(db, id) : events.latestStarted(db);
    if (!e) return interaction.reply(ephemeral(id ? "I can't find that event number." : 'No events have started yet.'));
    if (e.status === 'cancelled') return interaction.reply(ephemeral('That event was cancelled.'));
    events.setResult(db, e.id, {
      result: interaction.options.getString('result', true).trim(),
      points: interaction.options.getInteger('points'),
      notes: interaction.options.getString('notes'),
    });
    await refreshEventPost(client, db, events.get(db, e.id));
    return interaction.reply(ephemeral(`Saved the result for **#${e.id} ${e.title}** (${ts(e.starts_at, 'd')}).`));
  }

  if (sub === 'repeat') {
    const type = interaction.options.getString('type') ?? 'battlegrounds';
    const last = events.latestOfType(db, type);
    if (!last) return interaction.reply(ephemeral(`There's no earlier ${EVENT_TYPES[type]} to copy. Use \`/event create\` first.`));
    const lastTime = DateTime.fromMillis(last.starts_at, { zone: config.timezone }).toFormat('HH:mm');
    const start = parseStart(interaction.options.getString('day', true), interaction.options.getString('time') ?? lastTime, config.timezone);
    if (start.error) return interaction.reply(ephemeral(start.error));
    return createAndPost(interaction, { db, client }, {
      title: last.title, type, startsAt: start.ms, repeat: 'none', reminders: last.reminders,
      channel: await client.channels.fetch(last.channel_id),
    });
  }

  if (sub === 'create') {
    const type = interaction.options.getString('type', true);
    const start = parseStart(interaction.options.getString('day', true), interaction.options.getString('time', true), config.timezone);
    if (start.error) return interaction.reply(ephemeral(start.error));
    const reminders = parseReminders(interaction.options.getString('reminders'));
    if (!reminders) return interaction.reply(ephemeral('Reminders should be minutes before the start, separated by commas, e.g. `60,15`.'));
    return createAndPost(interaction, { db, client }, {
      title: interaction.options.getString('title') || EVENT_TYPES[type],
      type,
      startsAt: start.ms,
      repeat: interaction.options.getBoolean('weekly') ? 'weekly' : 'none',
      reminders,
      channel: interaction.options.getChannel('channel') ?? interaction.channel,
    });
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

async function createAndPost(interaction, { db, client }, { title, type, startsAt, repeat, reminders, channel }) {
  const event = events.create(db, { title, type, startsAt, repeat, reminders, channelId: channel.id, createdBy: interaction.user.id });
  try {
    await postEvent(client, db, event, { pingRole: config.teamRoleId });
  } catch (err) {
    events.setStatus(db, event.id, 'cancelled');
    return interaction.reply(ephemeral(`I couldn't post in ${channel}. Check I have permission to send messages there. (${err.message})`));
  }
  return interaction.reply(ephemeral(`Scheduled **#${event.id} ${event.title}** for ${ts(event.starts_at, 'F')} in ${channel}. Reminders: ${reminders.split(',').map((m) => `${m} min`).join(', ')} before.`));
}

export async function autocomplete(interaction, { db }) {
  const focused = interaction.options.getFocused(true);
  const choices = focused.name === 'season'
    ? seasons.all(db).map((x) => x.name).filter((n) => n.toLowerCase().includes(focused.value.toLowerCase()))
    : [];
  await interaction.respond(choices.slice(0, 25).map((n) => ({ name: n, value: n })));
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
