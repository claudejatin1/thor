# Thunderwake: Saga of the Thunderer

An original 3D action game drawn from public-domain Norse myth. It runs on phones, tablets and desktop.

`index.html` is the whole game in one file. Open it in a browser, or host it anywhere static. It makes no network requests.

- Source is in `src/`. Run `npm install && npm run build` to rebuild `index.html`.
- `tests/` holds Playwright scripts, for example `node tests/touch.cjs` (real multi-touch), `node tests/desk.cjs`, `node tests/layout.cjs` and `node tests/story.cjs 0 10`.
- Rendered with three.js (MIT License).
