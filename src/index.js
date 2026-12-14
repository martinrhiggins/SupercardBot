import { Client, Events, GatewayIntentBits } from 'discord.js';
import { config, requireConfig } from './config.js';
import { openDb } from './db.js';
import { commands } from './commands/index.js';
import { handleCheckinButton } from './commands/event.js';
import { startScheduler } from './scheduler.js';
import { ephemeral } from './util.js';

requireConfig('DISCORD_TOKEN');
const db = openDb(config.dbPath);
const intents = [GatewayIntentBits.Guilds];
if (config.membersIntent) intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });
const byName = new Map(commands.map((c) => [c.data.name, c]));
const ctx = { db, client };

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}. Times are entered in ${config.timezone}.`);
  startScheduler(client, db);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const cmd = byName.get(interaction.commandName);
      if (cmd) await cmd.execute(interaction, ctx);
    } else if (interaction.isAutocomplete()) {
      const cmd = byName.get(interaction.commandName);
      if (cmd?.autocomplete) await cmd.autocomplete(interaction, ctx);
      else await interaction.respond([]);
      return;
    } else if (interaction.isButton() && interaction.customId.startsWith('checkin:')) {
      await handleCheckinButton(interaction, ctx);
    }
  } catch (err) {
    console.error(err);
    if (interaction.isAutocomplete()) return;
    const msg = ephemeral('Something went wrong running that. Please tell a leader.');
    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => {});
      else await interaction.reply(msg).catch(() => {});
    }
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { client.destroy(); db.close(); process.exit(0); });

client.login(config.token);
