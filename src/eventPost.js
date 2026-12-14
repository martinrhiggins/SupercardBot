import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { checkins, events } from './db.js';
import { ts } from './time.js';
import { clip } from './util.js';

export const EVENT_TYPES = {
  team_event: 'Team Event',
  battlegrounds: 'Team Battlegrounds',
  other: 'Other',
};

const LABELS = { in: '✅ In', maybe: '❓ Maybe', out: '❌ Out' };

export function summarise(db, eventId) {
  const rows = checkins.forEvent(db, eventId);
  const by = { in: [], maybe: [], out: [] };
  for (const r of rows) by[r.status]?.push(`<@${r.user_id}>`);
  return by;
}

export function buildEventMessage(db, event) {
  const by = summarise(db, event.id);
  const statusLine = {
    scheduled: `Starts ${ts(event.starts_at, 'F')} (${ts(event.starts_at, 'R')})`,
    started: `Started ${ts(event.starts_at, 'F')}. Check-ins are closed.`,
    cancelled: '**Cancelled.**',
  }[event.status];

  const embed = new EmbedBuilder()
    .setTitle(`${event.title}`)
    .setColor(event.status === 'cancelled' ? 0x888888 : event.type === 'battlegrounds' ? 0xe67e22 : 0xc0392b)
    .setDescription(clip([
      statusLine,
      event.repeat === 'weekly' ? '🔁 Repeats weekly' : null,
      event.result ? `🏆 **Result:** ${event.result}${event.points !== null && event.points !== undefined ? ` · ${event.points} pts` : ''}${event.result_notes ? ` · _${event.result_notes}_` : ''}` : null,
      '',
      `**${LABELS.in} (${by.in.length})**`, by.in.join(', ') || '_nobody yet_',
      `**${LABELS.maybe} (${by.maybe.length})**`, by.maybe.join(', ') || '_nobody_',
      `**${LABELS.out} (${by.out.length})**`, by.out.join(', ') || '_nobody_',
    ].filter((l) => l !== null).join('\n')))
    .setFooter({ text: `${EVENT_TYPES[event.type] ?? event.type} · Event #${event.id}` });

  const open = event.status === 'scheduled';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`checkin:${event.id}:in`).setLabel('In').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(!open),
    new ButtonBuilder().setCustomId(`checkin:${event.id}:maybe`).setLabel('Maybe').setEmoji('❓').setStyle(ButtonStyle.Secondary).setDisabled(!open),
    new ButtonBuilder().setCustomId(`checkin:${event.id}:out`).setLabel('Out').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(!open),
  );
  return { embeds: [embed], components: [row] };
}

/** Re-draw an event's post after check-ins or status changes. */
export async function refreshEventPost(client, db, event) {
  if (!event.message_id) return;
  try {
    const channel = await client.channels.fetch(event.channel_id);
    const msg = await channel.messages.fetch(event.message_id);
    await msg.edit(buildEventMessage(db, event));
  } catch (err) {
    console.warn(`Could not update post for event #${event.id}:`, err.message);
  }
}

/** Post a new event and remember its message so buttons and reminders work. */
export async function postEvent(client, db, event, { pingRole = null } = {}) {
  const channel = await client.channels.fetch(event.channel_id);
  const msg = await channel.send({
    content: pingRole ? `<@&${pingRole}> new event: are you in?` : undefined,
    ...buildEventMessage(db, event),
    allowedMentions: { roles: pingRole ? [pingRole] : [] },
  });
  events.setMessage(db, event.id, msg.id);
  return msg;
}
