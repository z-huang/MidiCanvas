# MidiCanvas

**Drop a MIDI file on a web page and get a DAW-style player, in one line.**

MidiCanvas plays MIDI in the browser with a real SoundFont synth and shows it as tracks, a piano roll or falling
notes. Add your audio stems and they play in sync, with waveforms. It was made for showing model-generated music
(demo pages, papers, experiment results) without spending a day on UI.

**[▶ Live demo](https://z-huang.github.io/MidiCanvas/)**

![Five MIDI tracks and two audio tracks with waveforms, each with mute, solo, volume and pan](docs/images/tracks.png)

```ts
import { createMidiCanvas } from "midicanvas";

createMidiCanvas("#app", { midi: "song.mid" });
```

That's the whole setup. Soundfont, transport, zoom, mixer and theme all come with good defaults.

## What you get

- 🎹 **Hear it right away.** MIDI is synthesized live in the browser ([SpessaSynth](https://github.com/spessasus/spessasynth_lib), SF2/SF3/DLS). A General MIDI soundfont loads by default, or you can bring your own.
- 🎚️ **A real mixer.** Mute, solo, volume and pan on every track, while it plays.
- 🌊 **MIDI and audio together.** Add WAV, MP3, FLAC, Ogg or M4A tracks next to the MIDI. They start playing while they are still downloading.
- 🎼 **Four layouts.** Pick `tracks`, `pianoroll`, `tracks+pianoroll` or `falling` (Synthesia style).
- 📄 **Many players on one page.** Put 50 examples in a results table. They share one audio engine, and starting one pauses the others.
- 🔴 **Live generation.** Stream notes and audio in as your model produces them, and watch the tracks grow.
- 🥁 **Your own beat grid.** Bars follow the MIDI tempo, or the beat and downbeat times you give it.
- 💾 **Export.** Download the mix as WAV, MP3 or Opus, or download the MIDI file.
- 🎨 **Make it yours.** Dark and light themes, track colors, about 90 options. Works with touch and the keyboard.

## Use it

**In a project with a bundler** (Vite, webpack, …): install it, then use the code above as is.

```bash
npm install midicanvas
```

**On a plain HTML page:** the package includes `dist/standalone/`, with every dependency bundled. Copy that folder
(from `node_modules/midicanvas/dist/standalone`) next to your page and import from it. The call is the same:

```html
<div id="app" style="height: 400px"></div>
<script type="module">
  import { createMidiCanvas } from "./midicanvas/midicanvas.standalone.js";
  createMidiCanvas("#app", { midi: "song.mid" });
</script>
```

**Try it locally:** run `npm run dev` and open http://localhost:5173 for every layout, or `/playground.html` to drop in
your own files and change options live.

**In VS Code:** [`vscode-extension/`](vscode-extension) opens `.mid` files in MidiCanvas.

## Docs

- [API](docs/API.md): every option and its default
- [Customization](docs/CUSTOMIZATION.md): recipes such as "color notes by velocity" or "a results page"
- [Theming](docs/THEMING.md): colors, palettes, CSS variables

License: MIT. Bundled third-party code (SpessaSynth, lamejs, …) keeps its own license: see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). The default soundfont, GeneralUser GS, is loaded from a CDN and has its
own permissive license.
