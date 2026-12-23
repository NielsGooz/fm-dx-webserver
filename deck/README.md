# Deck

New pages for FM-DX Webserver, made in the style of [BingBong](https://github.com/NielsGooz/BingBong). They replace all pages of the original: receiver, setup, first setup, sign-in, chat and the page for blocked visitors.

**Not tried with a real tuner yet.** Everything below was tested with a fake one.

Installing and starting work as in the original. There is no build step: `web` holds plain HTML, CSS and JavaScript modules, and `server.js` serves them.

## Beside the original

On the branch `experimental` the new pages are at `/experimental`, and the original ones stay where they were. One server runs both, so they share the tuner, the sound, the sign-in and the settings. `mount.js` does this.

The plugin `Experimental` puts a button and a switch on the original page. Who uses it gets the new pages on that device from then on, until **Back to the original page** in the settings. The server remembers this in one cookie, `experimental=1`, for 400 days after the last visit. `test/switch.spec.js` tests it. The other tests expect the new pages at `/`, as on the branch `deck`.

## The original pages

They stay at `/?old` and `/setup?old`. You need them for plugins: plugins change the original page, so **they do not show in the new one**. You can switch them on and off in the new setup.

Choices that visitors saved in the original, such as theme and signal unit, also count here.

## Built in, where the original needs plugins

| Here | Does the work of | By |
|---|---|---|
| Band scan under the dial. Click a station to tune | Spectrum Graph | AmateurAudioDude |
| Presets: four banks of ten, with name, logo and antenna | Preset Buttons | AmateurAudioDude |
| Logo of the station | Station Logo | Highpoint |
| Cover of the song, with the logo on it | - | - |
| Map and list of transmitters | Livemap | Highpoint |
| Meters for left, right, pilot, MPX and RDS, the spectrum of the MPX, and how much other stations disturb | MetricsMonitor | Highpoint |
| Six ways to show the sound | VisualEQ | Overland-DX |

The code is new. Deck reads the presets and the preset files of Preset Buttons. Those plugins do not have to be installed.

### The meters of the sound

One VU meter with two needles shows left and right, with the scale and the movement of a real one. It also moves when nobody pressed **Listen**: `web/peek.js` then follows the stream without a connection to the loudspeaker. That costs as much data as listening, so it runs only while the part **Sound** is on the screen, and not in a browser that is set to save data.

### The levels of the pilot, MPX and RDS

They have their own part of the page, **MPX**, which is there only when something measures them.

These need a tuner that passes on the whole FM signal (MPX), and a sound card that takes it at 192 kHz. Choose that input in the setup, under **Sound**. `mpx.js` then measures the levels in kHz, only while someone looks. It reads the card with FFmpeg on Windows, `arecord` on Linux and `sox` on a Mac. The first two are there already for the sound.

How loud the signal is differs per tuner and card, so set **Loudest level of that input** once. Tune to a strong station in stereo: its pilot is mostly 6.8 kHz. One number is enough, because all three levels grow with it. Who comes from MetricsMonitor can start with three times its `MeterMPXScale`.

- The meters are light where a station should be: 6 to 7.5 kHz for the pilot, 60 to 75 for the MPX, 2 to 4 for RDS. Above that they are red.
- The level of RDS is worked out from its mean power, so noise counts too on a weak station.
- The input has to be another one than that of the sound. MetricsMonitor can switch some tuners between sound and MPX on one input, and Deck cannot. When that plugin is on and no input is chosen here, Deck shows what the plugin measures.

Every tuner gives the rest. Pilot says whether the tuner hears the stereo tone. RDS says how much of the station data arrives without errors.

The cover comes from the iTunes shop of Apple. The server reads artist and title from the radio text, asks the shop, and keeps the picture in memory. Only artist and title go out, and visitors get the picture from this server. Start the server with `DECK_COVERS=` (empty) to switch it off. Many stations send no song in their text. Then the logo has the place alone.

Left out: the scan that repeats itself, the scan at start-up, turning an antenna rotor from the map, and searching for logos with a search engine.

A scan stops the sound for everyone for a moment. Only who may tune may scan, one scan at a time, with three seconds between them. Not every tuner can scan. Deck says so when no answer comes.

### What goes to other services

- Logos: the server gets them from tef.noobish.eu and passes them on. Visitors do not contact that site. Files in `web/logos` come first.
- Transmitters: the list that the original server already gets from maps.fmdx.org.
- Map: the browser of the visitor loads the streets from OpenStreetMap, only after opening the map.
- A preset with a logo from another site loads that picture in the browser of who made the preset.

## Delay

Measured with the test bench, server and browser on one computer. The delay of a real sound card and of the internet come on top.

| | Original | Deck |
|---|---|---|
| Change of the sound until the page plays it | 448 ms | 632 ms |
| New frequency on the page | 45 ms | 52 ms |

Deck has its own player (`web/sound.js`). It measures how late the sound arrives and keeps that much in stock: 0.2 s at least, 2.5 s at most. So the delay grows on a bad network, and the sound goes on. A stop that is longer than the stock is still a silence. 20 seconds of tone had no clicks.

## Changes against the original

Everything new is in this folder. Outside it, since 2026-12-16:

- `server/index.js`: one line that puts these pages in front of the original ones, and the address of the levels, `/deck-mpx`.
- `server/server_config.js`: the two settings of `mpx`, and `rememberTuner`.
- `server/datahandler.js`: when the tuner confirms the frequency that it already has, the other lines of that message are read too.
- `server/tuner_memory.js`: remembers the last station, antenna, bandwidth, filters and mono in `config.tuner.json`, so the tuner goes on there after a restart or a power cut. This works for both pages. **Go on where it was** in the setup turns it off, and then the start settings and the default frequency count, as in the original.
- `README.md`: a notice at the top.
- `package.json` and `package-lock.json`: the licence field says GPL-3.0, as `LICENSE` does. It said ISC.
- `web/js/libs/luxon.LICENSE.txt`: the licence text of Luxon, which was missing.

## Test bench

`bench` runs the server without hardware: a fake `xdrd` and a fake `arecord` give a known station, signal, tone and MPX.
It needs Docker, Node.js 24 and Microsoft Edge.

```sh
npm --prefix deck install
docker compose -f deck/bench/compose.yaml up -d --build --wait
npm --prefix deck test
docker compose -f deck/bench/compose.yaml down
```

The page is then on http://localhost:18080. The bench cannot reach the internet. The fake tuner also stands in for maps.fmdx.org and tef.noobish.eu, with four stations that do not exist.

The tests print lines that start with `MEASURED`. Sound is measured where the page hands it to the loudspeaker, so the delay of the sound card itself is not in it.

What it cannot show: real reception, differences between tuners, and a real sound card.

## Licence

GPL-3.0, like the rest of this repository. With their own licence, next to the files:

- `web/glass.js` and parts of `web/style.css`, from BingBong: MIT
- `web/font`, Archivo: SIL Open Font License 1.1
- `web/lib/leaflet`, Leaflet 1.9.4: BSD 2-Clause

The map in the setup also loads its streets from OpenStreetMap, only when the owner opens the part with the location.
