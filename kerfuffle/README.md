# 🎉 Kerfuffle!

A multiplayer party game you play together on your phones. One person creates a room, everyone else types the 4-letter code on their own phone, and you battle through quick, silly mini-games. Most points wins.

Built for families and friends of every age: big buttons, clear instructions before every round, and no app to install.

## The mini-games

| | Game | What you do |
|---|---|---|
| 🧠 | **Brain Blitz** | Quick-fire quiz. Faster answers score more, and correct answers in a row earn a 🔥 streak bonus. |
| ⚡ | **Zap!** | Tap the instant the screen turns green. Too early and you get nothing, and watch out for the fake-outs. |
| 🎨 | **Sketchy** | One person draws a secret word, everyone else races to guess it. |
| 🎯 | **Ballpark** | Guess the number ("How many keys on a piano?"). Closest wins, and a 🎯 bullseye earns a bonus. |
| 🤭 | **Who's Most Likely?** | Vote for the player who best fits the question. You score if you vote with the majority. (3+ players) |
| 🔍 | **Odd One Out** | Find the one emoji or colour that's different, fast. |
| 🦜 | **Copycat** | Repeat the growing pattern of flashing pads. One slip and you're out. |

**Party Mix** shuffles the games together, and the final round is worth **double points**, so nobody is out of it until the end.

Extras: emoji reactions that float across everyone's screen 😂🔥, sound effects, confetti, a podium, an invite link and QR code, and the screen stays awake while you play.

## Built to keep working

- **Anyone can drop out.** One phone runs the game (the 👑 host). If that phone locks, loses signal or closes, another player's phone takes over within a few seconds.
- **Reloading is safe.** A phone that reloads or reconnects jumps straight back in with its score.
- **Late joiners** can join mid-game and play from the next question.
- **Fair timing.** Reaction and answer times are measured on each phone, so a slow connection doesn't cost you points.

## Run it

### On your home Wi-Fi (simplest)

```bash
cd kerfuffle
npm install
npm start
```

The terminal prints an address like `http://192.168.1.20:3000`. Everyone on the same Wi-Fi opens that address on their phone.

### As a public website (Vercel)

The folder deploys to Vercel as-is: the `public/` site plus a WebSocket relay function in `api/ws.js`. Set the project's root directory to `kerfuffle`.

Vercel can run several copies of the relay at once and closes every connection after 5 minutes. The relay handles both:

- Copies that hold players of the same room find each other through Vercel's Runtime Cache and pass messages along, so a room is never cut in two.
- Phones move onto the same copy, and renew their connection before the limit, by opening the new connection first and closing the old one afterwards.

It runs within the free Hobby plan. The Runtime Cache allowance there (1M reads and 200K writes a month) is shared by all projects in the team, and messages only go through it while a room is spread over more than one copy. A room nobody has touched for 20 minutes disconnects until someone taps "Wake up!".

### Optional: Supabase Realtime

You can route messages through Supabase Realtime instead of the relay. This path is written but has not been tested. Only the Realtime feature is used, with no database tables. Put a project's URL and its publishable (anon) key in `public/config.js`:

```js
window.KERFUFFLE_CONFIG = { supabaseUrl: 'https://xxxx.supabase.co', supabaseKey: 'sb_publishable_…' };
```

## Tests

With the server running (`npm start`):

```bash
node test/e2e.mjs          # 3 simulated phones play every game; checks that all phones agree on the scores
node test/resilience.mjs   # host's phone vanishes mid-game, a player reloads, a latecomer joins
```

Both take a base URL as their first argument. `test/split-server.mjs` imitates the cloud on one computer, with several relay copies and connections that get cut off:

```bash
PORT=3101 STUCK=1 node test/split-server.mjs   # every phone stays on a different copy
PORT=3102 TTL=30 node test/split-server.mjs    # connections are cut after 30 seconds
node test/e2e.mjs http://localhost:3101/
```

## How it's put together

- `public/js/app.js`: rooms, host election, state syncing, and the lobby, intro, results and podium screens
- `public/js/games/*.js`: one file per mini-game (host rules plus that game's screens)
- `public/js/net.js`: the connection (WebSocket relay or Supabase Realtime)
- `public/js/content.js`: all questions, prompts and drawing words, easy to extend
- `relay.js`: the message relay used by `server.js` and `api/ws.js`, including how relay copies share a room
