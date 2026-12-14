import { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, MessageFlags } from 'discord.js';
import { cards, roster, tiers } from '../db.js';
import { checkAttachment, saveAttachment, deleteImage, hasImage, imagePath } from '../images.js';
import { clip, ephemeral } from '../util.js';

export const data = new SlashCommandBuilder()
  .setName('cards')
  .setDescription('Card and deck notes')
  .addSubcommand((s) => s.setName('add').setDescription('Add or update one of your cards')
    .addStringOption((o) => o.setName('name').setDescription('Card name, e.g. Roman Reigns Tribal Chief').setRequired(true).setMaxLength(80).setAutocomplete(true))
    .addStringOption((o) => o.setName('tier').setDescription('Tier').setMaxLength(30).setAutocomplete(true))
    .addAttachmentOption((o) => o.setName('picture').setDescription('Screenshot of the card from the game'))
    .addStringOption((o) => o.setName('notes').setDescription('Anything useful: level, boosts, deck slot…').setMaxLength(200)))
  .addSubcommand((s) => s.setName('remove').setDescription('Remove one of your cards')
    .addStringOption((o) => o.setName('name').setDescription('Card name').setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName('view').setDescription("List someone's cards (default: yours)")
    .addUserOption((o) => o.setName('member').setDescription('Team member')))
  .addSubcommand((s) => s.setName('show').setDescription('Show one card with its picture')
    .addStringOption((o) => o.setName('name').setDescription('Card name').setRequired(true).setAutocomplete(true))
    .addUserOption((o) => o.setName('member').setDescription('Whose card (default: yours)')))
  .addSubcommand((s) => s.setName('search').setDescription('Find who on the team has a card')
    .addStringOption((o) => o.setName('name').setDescription('Part of the card name').setRequired(true).setMinLength(2)));

const line = (c, who = '') => `• **${c.name}**${c.tier ? ` · ${c.tier}` : ''}${hasImage(c.image_file) ? ' 📷' : ''}${who}${c.notes ? ` · _${c.notes}_` : ''}`;

export async function execute(interaction, { db }) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'add') {
    const name = interaction.options.getString('name', true).trim();
    const tierRaw = interaction.options.getString('tier');
    const tier = tierRaw ? (tiers.canonical(db, tierRaw) ?? tierRaw.trim()) : null;
    const att = interaction.options.getAttachment('picture');
    if (att) {
      const problem = checkAttachment(att);
      if (problem) return interaction.reply(ephemeral(problem));
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let imageFile = null;
    if (att) {
      try { imageFile = await saveAttachment(att); }
      catch (err) { return interaction.editReply(`I couldn't save that picture (${err.message}). Please try again.`); }
    }
    const old = cards.get(db, interaction.user.id, name);
    cards.upsert(db, { userId: interaction.user.id, name, tier, notes: interaction.options.getString('notes'), imageFile });
    if (imageFile && old?.image_file) deleteImage(old.image_file);
    const knownTiers = tiers.all(db);
    const tierWarn = tier && knownTiers.length && !tiers.canonical(db, tier) ? `\n⚠️ "${tier}" isn't on the team tier list (\`/tiers view\`).` : '';
    return interaction.editReply(`${old ? 'Updated' : 'Saved'} **${name}**${imageFile ? ' with its picture 📷' : ''}.${tierWarn}`);
  }

  if (sub === 'remove') {
    const name = interaction.options.getString('name', true);
    const removed = cards.remove(db, interaction.user.id, name);
    if (removed) deleteImage(removed.image_file);
    return interaction.reply(ephemeral(removed ? `Removed **${removed.name}**.` : `You don't have a card called **${name}** saved.`));
  }

  if (sub === 'view') {
    const user = interaction.options.getUser('member') ?? interaction.user;
    const list = cards.forUser(db, user.id);
    const ign = roster.get(db, user.id)?.ign ?? user.username;
    if (!list.length) return interaction.reply(ephemeral(`${ign} hasn't saved any cards yet. Use \`/cards add\`.`));
    const embed = new EmbedBuilder().setTitle(`${ign}'s cards (${list.length})`).setColor(0x8e44ad)
      .setDescription(clip(list.map((c) => line(c)).join('\n')))
      .setFooter({ text: 'See a picture with /cards show' });
    return interaction.reply({ embeds: [embed] });
  }

  if (sub === 'show') {
    const user = interaction.options.getUser('member') ?? interaction.user;
    const card = cards.get(db, user.id, interaction.options.getString('name', true));
    const ign = roster.get(db, user.id)?.ign ?? user.username;
    if (!card) return interaction.reply(ephemeral(`${ign} doesn't have a card with that name saved.`));
    const embed = new EmbedBuilder().setTitle(card.name).setColor(0x8e44ad)
      .setDescription([card.tier && `**Tier:** ${card.tier}`, card.notes && `**Notes:** ${card.notes}`, `**Owner:** ${ign}`].filter(Boolean).join('\n'));
    const files = [];
    if (hasImage(card.image_file)) {
      files.push(new AttachmentBuilder(imagePath(card.image_file), { name: card.image_file }));
      embed.setImage(`attachment://${card.image_file}`);
    } else {
      embed.setFooter({ text: 'No picture yet: add one with /cards add and the picture option' });
    }
    return interaction.reply({ embeds: [embed], files });
  }

  if (sub === 'search') {
    const results = cards.search(db, interaction.options.getString('name', true));
    if (!results.length) return interaction.reply(ephemeral('Nobody has saved a card matching that.'));
    const lines = results.map((c) => line({ ...c, notes: null }, `: ${c.ign ?? `<@${c.user_id}>`}`));
    return interaction.reply({ ...ephemeral(clip(lines.join('\n'), 1900)), allowedMentions: { users: [] } });
  }
}

export async function autocomplete(interaction, { db }) {
  const focused = interaction.options.getFocused(true);
  let choices = [];
  if (focused.name === 'tier') {
    choices = tiers.suggest(db, focused.value);
  } else if (focused.name === 'name') {
    const sub = interaction.options.getSubcommand();
    const owner = sub === 'show' ? (interaction.options.get('member')?.value ?? interaction.user.id) : interaction.user.id;
    choices = cards.namesLike(db, owner, focused.value);
  }
  await interaction.respond(choices.slice(0, 25).map((n) => ({ name: n, value: n })));
}
