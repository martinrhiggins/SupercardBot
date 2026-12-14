import { PermissionFlagsBits, MessageFlags } from 'discord.js';
import { config } from './config.js';

export function isLeader(interaction) {
  const m = interaction.member;
  if (!m) return false;
  if (m.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  if (config.leaderRoleId) {
    const roles = m.roles?.cache ? [...m.roles.cache.keys()] : m.roles ?? [];
    return roles.includes(config.leaderRoleId);
  }
  return false;
}

export async function denyIfNotLeader(interaction) {
  if (isLeader(interaction)) return false;
  await interaction.reply({ content: 'Only team leaders can do that.', flags: MessageFlags.Ephemeral });
  return true;
}

export const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

/** Keep text under Discord's embed description limit. */
export function clip(text, max = 4000) {
  return text.length <= max ? text : text.slice(0, max - 20) + '\n…and more';
}
