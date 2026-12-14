import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { tiers } from '../db.js';
import { denyIfNotLeader, ephemeral } from '../util.js';

export const data = new SlashCommandBuilder()
  .setName('tiers')
  .setDescription('The team tier list, used to sort cards and the roster')
  .addSubcommand((s) => s.setName('view').setDescription('Show the tier list, highest first'))
  .addSubcommand((s) => s.setName('set').setDescription('Leaders: replace the tier list')
    .addStringOption((o) => o.setName('list').setDescription('Highest first, separated by commas').setRequired(true).setMaxLength(1000)));

export async function execute(interaction, { db }) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'view') {
    const list = tiers.all(db);
    if (!list.length) return interaction.reply(ephemeral('No tier list yet. A leader can set one with `/tiers set`, highest first, e.g. `Tier A, Tier B, Tier C`.'));
    const embed = new EmbedBuilder().setTitle('Team tier list').setColor(0xf1c40f)
      .setDescription(list.map((t) => `${t.position}. ${t.name}`).join('\n'));
    return interaction.reply({ embeds: [embed] });
  }

  if (await denyIfNotLeader(interaction)) return;

  if (sub === 'set') {
    const names = [];
    for (const n of interaction.options.getString('list', true).split(',').map((x) => x.trim()).filter(Boolean)) {
      if (n.length > 30) return interaction.reply(ephemeral(`"${n}" is too long. Keep tier names under 30 characters.`));
      if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
    }
    if (!names.length) return interaction.reply(ephemeral('Please list at least one tier, separated by commas.'));
    tiers.replace(db, names);
    return interaction.reply(ephemeral(`Saved ${names.length} tiers, highest first: ${names.join(' › ')}`));
  }
}
