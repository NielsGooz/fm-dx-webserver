# Deck

A second page for FM-DX Webserver, made in the style of [BingBong](https://github.com/NielsGooz/BingBong). It is not ready yet.
The original page, setup and plugins stay as they are.

## Changes against the original

Everything new is in this folder. Outside it, since 2026-12-16:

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

GPL-3.0, like the rest of this repository.
