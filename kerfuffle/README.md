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

- **Anyone can drop out.** One phone runs the game (the 👑 host). If that phone locks, loses signal or closes, another player's phone takes over without a pause in the game.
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

### Optional: Supabase Realtime

For a public site you can route messages through Supabase Realtime instead of the Vercel relay. Only the Realtime feature is used, with no database tables. Put a project's URL and its publishable (anon) key in `public/config.js`:

```js
window.KERFUFFLE_CONFIG = { supabaseUrl: 'https://xxxx.supabase.co', supabaseKey: 'sb_publishable_…' };
```

## Tests

With the server running (`npm start`):

```bash
node test/e2e.mjs          # 3 simulated phones play every game; checks that all phones agree on the scores
node test/resilience.mjs   # host's phone vanishes mid-game, a player reloads, a latecomer joins
```

## How it's put together

- `public/js/app.js`: rooms, host election, state syncing, and the lobby, intro, results and podium screens
- `public/js/games/*.js`: one file per mini-game (host rules plus that game's screens)
- `public/js/net.js`: the connection (WebSocket relay or Supabase Realtime)
- `public/js/content.js`: all questions, prompts and drawing words, easy to extend
- `relay.js`: the tiny message relay used by `server.js` and `api/ws.js`
