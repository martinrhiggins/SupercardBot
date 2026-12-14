// Registers the slash commands with your server. Run once, and again after changing any command.
import { REST, Routes } from 'discord.js';
import { config, requireConfig } from './config.js';
import { commands } from './commands/index.js';

requireConfig('DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID');
const rest = new REST().setToken(config.token);
const body = commands.map((c) => c.data.toJSON());
await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body });
console.log(`Registered ${body.length} commands: ${body.map((c) => '/' + c.name).join(', ')}`);
