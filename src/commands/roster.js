import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { roster, tiers } from '../db.js';
import { ts } from '../time.js';
import { clip, denyIfNotLeader, ephemeral } from '../util.js';

export const data = new SlashCommandBuilder()
  .setName('roster')
  .setDescription('Team roster')
  .addSubcommand((s) => s.setName('join').setDescription('Add yourself to the roster (or update your details)')
    .addStringOption((o) => o.setName('ign').setDescription('Your in-game name').setRequired(true).setMaxLength(40))
    .addStringOption((o) => o.setName('tier').setDescription('Your current tier').setMaxLength(30).setAutocomplete(true))
    .addStringOption((o) => o.setName('timezone').setDescription('e.g. UK, EST, Sydney').setMaxLength(30)))
  .addSubcommand((s) => s.setName('leave').setDescription('Remove yourself from the roster'))
  .addSubcommand((s) => s.setName('view').setDescription('Show the whole roster'))
  .addSubcommand((s) => s.setName('edit').setDescription('Leaders: add or edit a member')
    .addUserOption((o) => o.setName('member').setDescription('Discord member').setRequired(true))
    .addStringOption((o) => o.setName('ign').setDescription('In-game name').setMaxLength(40))
    .addStringOption((o) => o.setName('tier').setDescription('Tier').setMaxLength(30).setAutocomplete(true))
    .addStringOption((o) => o.setName('timezone').setDescription('Timezone').setMaxLength(30))
    .addStringOption((o) => o.setName('notes').setDescription('Leader notes').setMaxLength(200)))
  .addSubcommand((s) => s.setName('remove').setDescription('Leaders: remove a member')
    .addUserOption((o) => o.setName('member').setDescription('Discord member').setRequired(true)))
  .addSubcommand((s) => s.setName('inactive').setDescription("Leaders: who hasn't checked in to recent events")
    .addIntegerOption((o) => o.setName('events').setDescription('How many recent events to look at (default 3)').setMinValue(1).setMaxValue(20)));

export async function execute(interaction, { db }) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'join') {
    const { created } = roster.upsert(db, {
      userId: interaction.user.id,
      ign: interaction.options.getString('ign', true),
      tier: tierOf(db, interaction),
      timezone: interaction.options.getString('timezone'),
    });
    return interaction.reply(ephemeral(created ? "You're on the roster. 💪" : 'Your roster details are updated.'));
  }

  if (sub === 'leave') {
    return interaction.reply(ephemeral(roster.remove(db, interaction.user.id) ? "You've been removed from the roster." : "You weren't on the roster."));
  }

  if (sub === 'view') {
    const members = roster.all(db);
    if (!members.length) return interaction.reply(ephemeral('The roster is empty. Members can add themselves with `/roster join`.'));
    const lines = members.map((m) => {
      const bits = [m.tier, m.timezone].filter(Boolean).join(' · ');
      const last = m.last_in ? `last in ${ts(m.last_in, 'R')}` : 'no check-ins yet';
      return `**${m.ign}** <@${m.user_id}>${bits ? ` · ${bits}` : ''} · _${last}_`;
    });
    const embed = new EmbedBuilder().setTitle(`Team roster (${members.length})`).setColor(0x2980b9).setDescription(clip(lines.join('\n')));
    return interaction.reply({ embeds: [embed], allowedMentions: { users: [] } });
  }

  if (await denyIfNotLeader(interaction)) return;

  if (sub === 'edit') {
    const user = interaction.options.getUser('member', true);
    const existing = roster.get(db, user.id);
    const ign = interaction.options.getString('ign') ?? existing?.ign;
    if (!ign) return interaction.reply(ephemeral(`${user} isn't on the roster yet, so please give their in-game name too.`));
    roster.upsert(db, {
      userId: user.id, ign,
      tier: tierOf(db, interaction),
      timezone: interaction.options.getString('timezone'),
      notes: interaction.options.getString('notes'),
    });
    return interaction.reply(ephemeral(`Saved ${user} as **${ign}**.`));
  }

  if (sub === 'remove') {
    const user = interaction.options.getUser('member', true);
    return interaction.reply(ephemeral(roster.remove(db, user.id) ? `Removed ${user} from the roster.` : `${user} wasn't on the roster.`));
  }

  if (sub === 'inactive') {
    const n = interaction.options.getInteger('events') ?? 3;
    const { events, members } = roster.inactive(db, n);
    if (!events) return interaction.reply(ephemeral('No events have run yet, so there is nothing to check.'));
    if (!members.length) return interaction.reply(ephemeral(`Everyone on the roster checked in to at least one of the last ${events} events. 🎉`));
    const list = members.map((m) => `• **${m.ign}** <@${m.user_id}>${m.notes ? ` · ${m.notes}` : ''}`).join('\n');
    return interaction.reply(ephemeral(clip(`Not "in" for any of the last ${events} events:\n${list}`, 1900)));
  }
}

const tierOf = (db, interaction) => {
  const raw = interaction.options.getString('tier');
  return raw ? (tiers.canonical(db, raw) ?? raw.trim()) : null;
};

export async function autocomplete(interaction, { db }) {
  const focused = interaction.options.getFocused(true);
  const choices = focused.name === 'tier' ? tiers.suggest(db, focused.value) : [];
  await interaction.respond(choices.map((n) => ({ name: n, value: n })));
}
