export const config = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID,
  teamRoleId: process.env.TEAM_ROLE_ID || null,
  leaderRoleId: process.env.LEADER_ROLE_ID || null,
  timezone: process.env.TIMEZONE || 'Europe/London',
  dbPath: process.env.DB_PATH || 'data/supercard.db',
};

export function requireConfig(...keys) {
  const map = { DISCORD_TOKEN: config.token, CLIENT_ID: config.clientId, GUILD_ID: config.guildId };
  const missing = keys.filter((k) => !map[k]);
  if (missing.length) {
    console.error(`Missing ${missing.join(', ')} in .env (copy .env.example to .env and fill it in).`);
    process.exit(1);
  }
}
