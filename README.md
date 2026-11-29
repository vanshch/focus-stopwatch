# Cadence Focus Stopwatch

Cadence counts up while you focus, skips paused time, and starts a break lasting one-third of each finished focus session. The history and seven-day summary are calculated in the browser.

## Run locally

From this directory, run `python -X utf8 -m http.server 8000 --bind 127.0.0.1 --directory dist` and open http://localhost:8000. Run `npm test` to check the timer and session transitions.

## Hosting and sync

Serve the files in `dist/` over HTTPS. The published app uses Firebase Authentication with Google and Realtime Database. The database rules in `database.rules.json` restrict reads and writes to each signed-in user's own records. Without sign-in, the site keeps the current session and completed history in that browser.

To deploy a separate instance, create a Firebase project and register a web app. Enable Google sign-in, add the hosted domain under **Authentication → Settings → Authorized domains**, and create a Realtime Database in locked mode. Publish `database.rules.json` from **Realtime Database → Rules**, then replace the public web configuration in `dist/firebase-config.js`, including the database URL. Set the configuration to `null` for local-only use.
