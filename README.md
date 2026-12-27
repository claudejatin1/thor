# Thunderwake: Saga of the Thunderer

An original 3D action game drawn from public-domain Norse myth. It runs on phones, tablets and desktop.

`index.html` is the whole game in one file. Open it in a browser, or host it anywhere static. Single player makes no network requests.

## Install it

On the [live page](https://claudejatin1.github.io/thor/), choose **Install app** or **Add to Home screen** in the browser menu. On an iPhone use Share, then *Add to Home Screen*. The game gets its own icon, opens full screen and works offline. Battle on Wi-Fi still needs a connection.

`manifest.webmanifest`, `icons/` and `sw.js` make this work. `sw.js` fetches new files whenever there is a connection, so it needs no change when the game is updated.

## Battle on Wi-Fi

Up to 6 people fight each other, each on their own device. One creates a room, the others scan its QR code or type the 5-character code.

- Players need the hosted page (https) and internet to meet. Public MQTT brokers introduce the devices, with every message encrypted by a key made from the room code. After that the devices link directly with WebRTC.
- If a router blocks direct links (common on guest Wi-Fi), the match goes through those brokers instead, at a lower update rate.
- `src/net.js` holds the connection, `src/battle.js` the match. `node tests/battle.cjs` plays three browsers against each other, and `node tests/battle.cjs relay` does it with direct links blocked.

## Working on it

- Source is in `src/`. Run `npm install && npm run build` to rebuild `index.html`.
- `tests/` holds Playwright scripts, for example `node tests/touch.cjs` (real multi-touch), `node tests/desk.cjs`, `node tests/layout.cjs` and `node tests/story.cjs 0 10`.
- Rendered with three.js (MIT License).
