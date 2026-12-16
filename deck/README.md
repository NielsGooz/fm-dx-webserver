# Deck

New pages for FM-DX Webserver, made in the style of [BingBong](https://github.com/NielsGooz/BingBong). They replace all pages of the original: receiver, setup, first setup, sign-in, chat and the page for blocked visitors.

**Not tried with a real tuner yet.** Everything below was tested with a fake one.

Installing and starting work as in the original. There is no build step: `web` holds plain HTML, CSS and JavaScript modules, and `server.js` serves them.

## The original pages

They stay at `/?old` and `/setup?old`. You need them for plugins: plugins change the original page, so **they do not show in the new one**. You can switch them on and off in the new setup.

Choices that visitors saved in the original, such as theme and signal unit, also count here.

## Delay

Measured with the test bench, server and browser on one computer. The delay of a real sound card and of the internet come on top.

| | Original | Deck |
|---|---|---|
| Change of the sound until the page plays it | 433 ms | 245 ms |
| New frequency on the page | 49 ms | 53 ms |

Deck has its own player (`web/sound.js`). It keeps 0.12 s of sound in stock, and more when the network is uneven. The stock never ran dry in ten minutes of listening, and 20 seconds of tone had no clicks.

## Changes against the original

Everything new is in this folder. Outside it, since 2026-12-16:

- `server/index.js`: one line that puts these pages in front of the original ones.
- `README.md`: a notice at the top.
- `package.json` and `package-lock.json`: the licence field says GPL-3.0, as `LICENSE` does. It said ISC.
- `web/js/libs/luxon.LICENSE.txt`: the licence text of Luxon, which was missing.

## Test bench

`bench` runs the server without hardware: a fake `xdrd` and a fake `arecord` give a known station, signal and tone.
It needs Docker, Node.js 24 and Microsoft Edge.

```sh
npm --prefix deck install
docker compose -f deck/bench/compose.yaml up -d --build --wait
npm --prefix deck test
docker compose -f deck/bench/compose.yaml down
```

The page is then on http://localhost:18080. The bench cannot reach the services on the internet that the server uses.

The tests print lines that start with `MEASURED`. Sound is measured where the page hands it to the loudspeaker, so the delay of the sound card itself is not in it.

What it cannot show: real reception, differences between tuners, and a real sound card.

## Licence

GPL-3.0, like the rest of this repository. With their own licence, next to the files:

- `web/glass.js` and parts of `web/style.css`, from BingBong: MIT
- `web/font`, Archivo: SIL Open Font License 1.1
- `web/lib/leaflet`, Leaflet 1.9.4: BSD 2-Clause

The map in the setup loads its pictures from OpenStreetMap, only when the owner opens the part with the location.
