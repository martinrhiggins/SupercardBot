export const config = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID,
  teamRoleId: process.env.TEAM_ROLE_ID || null,
  leaderRoleId: process.env.LEADER_ROLE_ID || null,
  timezone: process.env.TIMEZONE || 'Europe/London',
  dbPath: process.env.DB_PATH || 'data/supercard.db',
  // Minutes before the start to @mention people who haven't answered (0 turns it off).
  nudgeMinutes: Number(process.env.NUDGE_MINUTES ?? 60),
  // DM reminders to everyone who's ✅ In (set to false to turn off).
  dmReminders: (process.env.DM_REMINDERS ?? 'true').toLowerCase() !== 'false',
  // true = nudge everyone with TEAM_ROLE_ID. Needs "Server Members Intent" switched on in the Developer Portal.
  // false = nudge the "regulars" (anyone who answered one of the last 4 events).
  membersIntent: (process.env.MEMBERS_INTENT ?? 'false').toLowerCase() === 'true',
};

export function requireConfig(...keys) {
  const map = { DISCORD_TOKEN: config.token, CLIENT_ID: config.clientId, GUILD_ID: config.guildId };
  const missing = keys.filter((k) => !map[k]);
  if (missing.length) {
    console.error(`Missing ${missing.join(', ')} in .env (copy .env.example to .env and fill it in).`);
    process.exit(1);
  }
}
