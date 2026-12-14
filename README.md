# SupercardBot
A Discord bot to aid and assist in running a WWE Supercard team.

## What it does
| Command | Who | What |
|---|---|---|
| `/roster join` `leave` `view` | everyone | Add yourself (in-game name, tier, timezone), leave, or see the roster with each member's last check-in |
| `/roster edit` `remove` `inactive` | leaders | Edit or remove a member; list who hasn't checked in to the last N events |
| `/event create` | leaders | Schedule a Team Event, Team Battlegrounds or other event. Posts a card with ✅ In / ❓ Maybe / ❌ Out buttons, sends reminders (default 60 and 15 min before) and pings everyone who's in when it starts. Tick **weekly** to repeat, e.g. every Monday 10pm; next week's post appears as soon as this week's starts |
| `/event list` `who` | everyone | Upcoming events; who's in for an event |
| `/event cancel` | leaders | Cancel an event (for a weekly one, choose whether future weeks continue) |
| `/cards add` `remove` `view` `show` `search` | everyone | Log your cards with tier, notes and an optional screenshot; list someone's cards; show one card with its picture; find who has a card |
| `/tiers view` | everyone | The team's tier list, highest first |
| `/tiers set` | leaders | Replace the tier list, e.g. `Tier A, Tier B, Tier C` (highest first). Tiers are then suggested as people type, and cards and the roster are sorted by them |

Leaders are anyone with **Manage Server**, plus the role in `LEADER_ROLE_ID` if you set one.
Event times are typed in UK time (`TIMEZONE`) and shown to each person in their own timezone.
Days can be written as `monday`, `tomorrow`, `21/12` or `2026-12-21`; times as `22:00` or `10pm`.

## 1. Create the bot in Discord
1. Open the [Developer Portal](https://discord.com/developers/applications) → **New Application** → name it.
2. **General Information**: copy the **Application ID** (this is `CLIENT_ID`).
3. **Bot** tab → **Reset Token** → copy it (this is `DISCORD_TOKEN`). Keep it secret. No privileged intents are needed.
4. **OAuth2 → URL Generator**: scopes `bot` + `applications.commands`; permissions *Send Messages, Embed Links, Read Message History, Mention Everyone*. Open the URL and add the bot to your server.
5. In Discord, turn on **Settings → Advanced → Developer Mode**, then right-click your server → **Copy Server ID** (`GUILD_ID`). Optionally right-click your team role and leader role → **Copy Role ID**.

## 2. Run it
Needs [Node.js](https://nodejs.org) **22.13 or newer** (the LTS download is fine).
```
npm install
copy .env.example .env      (Mac/Linux: cp .env.example .env)
# fill in .env
npm run deploy              # registers the slash commands (re-run after changing commands)
npm start
```
Data is stored in `data/supercard.db` and card pictures in `data/cards/`. Back up the `data` folder occasionally.

For reminders to work the bot must stay running 24/7, so once you're happy, move it to an always-on host (a small VPS, Railway, or a Raspberry Pi).

## Development
`npm test` runs the tests (time parsing, scheduler, database).
