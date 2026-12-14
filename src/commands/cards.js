import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { cards, roster } from '../db.js';
import { clip, ephemeral } from '../util.js';

export const data = new SlashCommandBuilder()
  .setName('cards')
  .setDescription('Card and deck notes')
  .addSubcommand((s) => s.setName('add').setDescription('Add or update one of your cards')
    .addStringOption((o) => o.setName('name').setDescription('Card name, e.g. Roman Reigns Tribal Chief').setRequired(true).setMaxLength(80))
    .addStringOption((o) => o.setName('tier').setDescription('Tier / rarity').setMaxLength(30))
    .addStringOption((o) => o.setName('notes').setDescription('Anything useful: level, boosts, deck slot…').setMaxLength(200)))
  .addSubcommand((s) => s.setName('remove').setDescription('Remove one of your cards')
    .addStringOption((o) => o.setName('name').setDescription('Card name').setRequired(true)))
  .addSubcommand((s) => s.setName('view').setDescription("Show someone's cards (default: yours)")
    .addUserOption((o) => o.setName('member').setDescription('Team member')))
  .addSubcommand((s) => s.setName('search').setDescription('Find who on the team has a card')
    .addStringOption((o) => o.setName('name').setDescription('Part of the card name').setRequired(true).setMinLength(2)));

export async function execute(interaction, { db }) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'add') {
    const name = interaction.options.getString('name', true);
    cards.upsert(db, {
      userId: interaction.user.id, name,
      tier: interaction.options.getString('tier'),
      notes: interaction.options.getString('notes'),
    });
    return interaction.reply(ephemeral(`Saved **${name}** to your cards.`));
  }

  if (sub === 'remove') {
    const name = interaction.options.getString('name', true);
    return interaction.reply(ephemeral(cards.remove(db, interaction.user.id, name) ? `Removed **${name}**.` : `You don't have a card called **${name}** saved.`));
  }

  if (sub === 'view') {
    const user = interaction.options.getUser('member') ?? interaction.user;
    const list = cards.forUser(db, user.id);
    const ign = roster.get(db, user.id)?.ign ?? user.username;
    if (!list.length) return interaction.reply(ephemeral(`${ign} hasn't saved any cards yet. Use \`/cards add\`.`));
    const lines = list.map((c) => `• **${c.name}**${c.tier ? ` · ${c.tier}` : ''}${c.notes ? ` · _${c.notes}_` : ''}`);
    const embed = new EmbedBuilder().setTitle(`${ign}'s cards (${list.length})`).setColor(0x8e44ad).setDescription(clip(lines.join('\n')));
    return interaction.reply({ embeds: [embed] });
  }

  if (sub === 'search') {
    const results = cards.search(db, interaction.options.getString('name', true));
    if (!results.length) return interaction.reply(ephemeral('Nobody has saved a card matching that.'));
    const lines = results.map((c) => `• **${c.name}**${c.tier ? ` · ${c.tier}` : ''}: ${c.ign ?? `<@${c.user_id}>`}`);
    return interaction.reply({ ...ephemeral(clip(lines.join('\n'), 1900)), allowedMentions: { users: [] } });
  }
}
