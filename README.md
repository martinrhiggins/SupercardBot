# SupercardBot
A Discord bot to aid and assist in running a WWE Supercard team.

## What it does
| Command | Who | What |
|---|---|---|
| `/event create` | leaders | Schedule a Team Event, Team Battlegrounds or other event. Posts a card with ✅ In / ❓ Maybe / ❌ Out buttons, sends reminders (default 60 and 15 min before) and pings everyone who's in when it starts. Tick **weekly** to repeat, e.g. every Monday 10pm; next week's post appears as soon as this week's starts |
| `/event list` `who` | everyone | Upcoming events; who's in for an event |
| `/event cancel` | leaders | Cancel an event (for a weekly one, choose whether future weeks continue) |
| `/event repeat` | leaders | Copy the last Team Battlegrounds (or another type) to a new day, e.g. `/event repeat day:thursday`. Keeps the title, channel, reminders and, unless you give a new one, the time |
| `/event result` | leaders | Log how an event went: result, optional points and notes. Defaults to the most recent event; shown on the event post |
| `/event season` | leaders | Start a new season, e.g. `Season 14`. New events count towards it |
| `/event history` | everyone | Results for the current (or a named) season, with total points |
| `/event stats` | everyone | Attendance over the last 30 days (or any number), or event by event for one member |

**Reminders:** at each reminder time the bot pings the channel *and* DMs everyone who pressed ✅ In (people with DMs closed are skipped).
An hour before the start it also @mentions people who haven't pressed any button yet. By default "people" means anyone who answered one of the last 4 events.
To use everyone with your team role instead, set `TEAM_ROLE_ID`, set `MEMBERS_INTENT=true`, and switch on **Server Members Intent** on the Bot tab of the Developer Portal.
`DM_REMINDERS` and `NUDGE_MINUTES` in `.env` turn these off or change the timing.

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
Events and check-ins are stored in `data/supercard.db`. Back up the `data` folder occasionally.

For reminders to work the bot must stay running 24/7, so once you're happy, move it to an always-on host (a small VPS, Railway, or a Raspberry Pi).

## Development
`npm test` runs the tests (time parsing, scheduler, database).
