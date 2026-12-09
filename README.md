# MidiCanvas

Realtime in-browser MIDI → audio (via [SpessaSynth](https://github.com/spessasus/spessasynth_lib)) with
DAW-style views: **multi-track arrangement**, **piano roll**, and **audio waveforms**. Built for showing
model-generated MIDI (experiment results, demo pages, papers) without spending time on UI.

![The "tracks" layout: five MIDI tracks and two audio tracks with waveforms, per-track mute/solo/volume/pan](docs/images/tracks.png)

```ts
import { createMidiCanvas } from "midicanvas";

createMidiCanvas("#app", { midi: "sample.mid", layout: "tracks" });
```

That's it: soundfont, AudioWorklet, transport, zoom, mute/solo and theming all have defaults.

## Layouts

| `layout`              | What you get                                                                  |
| --------------------- | ----------------------------------------------------------------------------- |
| `"tracks"`            | One row per MIDI track (notes on the lane, drums as dots; `tracks.clipMode` groups them into clip boxes). Pass `audio` to add waveform rows. |
| `"pianoroll"`         | Every MIDI track on one piano roll, colored per track, with a legend.          |
| `"tracks+pianoroll"`  | Tracks on top, piano roll of the selected track (or all tracks) below.         |
| `"falling"`           | Synthesia style: notes fall onto a horizontal keyboard and light up the keys.  |

Some options only apply to some layouts (e.g. `follow` and the zoom buttons do nothing in `"falling"`; audio tracks are only drawn in the tracks layouts). See [Options by layout](docs/API.md#options-by-layout).

```ts
// 1. Multi-track MIDI
createMidiCanvas(el, { midi: "song.mid" });

// 2. Multi-track MIDI + n audio tracks
createMidiCanvas(el, {
  midi: "song.mid",
  audio: ["reference.wav", { src: "vocals.mp3", name: "Vocals", offset: 4.0, gainDb: -3 }],
});

// 3. All tracks on one piano roll
createMidiCanvas(el, { midi: "song.mid", layout: "pianoroll" });
```

Sources can be URLs, `ArrayBuffer`, typed arrays, `Blob`/`File` (and an `AudioBuffer` for audio).

## Install & run

```bash
npm install            # deps: spessasynth_lib, spessasynth_core
npm run dev            # demo page at http://localhost:5173 (all layouts; drag-and-drop playground at /playground.html)
npm run build          # library → dist/ (ESM + .d.ts)
npm run gen:demo-media # regenerate demo MIDI/WAV files
```

## Without a bundler (static pages)

`npm run build` also writes `dist/standalone/`: the same API with every dependency bundled and no bare imports, so a
plain `<script type="module">` works without npm and without an import map. Copy the **whole folder** next to your page
(the AudioWorklet processor and the MP3 encoder are lazy chunks loaded from next to `midicanvas.standalone.js`):

```html
<!-- my-site/index.html, with dist/standalone copied to my-site/midicanvas -->
<div id="player" style="height: 400px"></div>
<script type="module">
  import { createMidiCanvas } from "./midicanvas/midicanvas.standalone.js";
  createMidiCanvas("#player", { midi: "song.mid", layout: "tracks" });
</script>
```

Serve it over HTTP (any static host); `file://` pages cannot load ES modules. To build only this folder:
`npm run build:standalone`.

## Key features

- **Realtime synthesis** with SpessaSynth (SF2/SF3/DLS). Default soundfont: GeneralUser GS from a CDN; override with `AudioEngine.configureShared({ soundFont })`.
- **One engine, many players.** Put 50 examples on a page: they share one AudioContext and soundfont; starting one pauses the others.
- **Audio tracks** play in sync with the synth, with waveform rendering (mirror / bars / line), offsets, gain and pan.
- **Live mixer:** mute, solo (alt-click = exclusive), dB fader, pan per track; for MIDI it acts on synth channels.
- **Navigation:** ⌘/ctrl + wheel zooms, shift + wheel or trackpad swipe scrolls, click or drag the ruler to seek, playhead follow. Keys: space, Home / Enter, ←/→, +/−, 0.
- **Piano roll:** auto key range, hover tooltips (pitch, velocity, bar.beat, duration), click keys to audition, sounding notes and keys light up, color by track / velocity / pitch / custom function, GM drum names.
- **Time grid:** bars (tempo and time-signature aware), seconds, or **your own beat / downbeat times** (`beatGrid`). It can be switched off (`showGrid`) or limited to bars or beats (`gridDetail`).
- **Track colors:** `trackColors` (array or map by name / id), a color function, runtime `setTrackColor()`, or click a color strip to pick one.
- **Themeable:** `dark` / `light` presets, any token overridable, all tokens exposed as CSS variables.
- **Composable:** use the `Player` headless, or mix `ArrangementView`, `PianoRollView` and `TransportBar` yourself with a shared `Viewport`.

## Documentation

- [docs/API.md](docs/API.md): every class, option and default.
- [docs/CUSTOMIZATION.md](docs/CUSTOMIZATION.md): recipes ("make lanes shorter", "color notes by velocity", "custom header", "results page", …).
- [docs/THEMING.md](docs/THEMING.md): theme tokens, palettes, CSS variables.
- [AGENTS.md](AGENTS.md): a map for coding agents (where things live, how to change them).
- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md): requested features & layouts, with status.

## Notes

- Browsers require a user gesture before audio. The engine initialises on the first `play()` (usually a click).
- The AudioWorklet processor (~800 kB) is bundled and lazy-loaded as a blob URL. To serve it yourself, copy `node_modules/spessasynth_lib/dist/spessasynth_processor.min.js` and pass `workletUrl`.
- Mute/solo for MIDI works per **channel**. If two tracks share a channel, the channel is silenced only when both are muted. Use `parse: { splitBy: "channel" }` for exact per-channel control.

License: MIT. SpessaSynth is Apache-2.0. GeneralUser GS has its own permissive license.
