# vendor/: patched SpessaSynth

The AudioWorklet processor MidiCanvas ships (`src/core/worklet-inline.ts`) is built from here, not from
the npm packages. That way we can patch it.

| Path | What |
|---|---|
| `spessasynth_lib/`, `spessasynth_core/` | upstream [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) / [spessasynth_core](https://github.com/spessasus/spessasynth_core) `src/`, `tsconfig.json`, `LICENSE`, `package.json` at the npm versions, **with our patches applied** |
| `spessasynth_lib/dist/spessasynth_processor.min.js` | the built processor: lib's `worklet_processor.ts` bundled with the vendored core (GENERATED, not in git: `dist` is in `.gitignore`. Run `npm run build:worklet` after cloning, before `npm run dev` / `test` / `build`; the demo deploy workflow does) |
| `../patches/<package>/*.patch` | our changes, applied in name order |
| `../scripts/vendor-spessasynth.mjs` | download → patch → build |
| `../test/*.test.mjs` | `npm test` (`test/*.test.mjs`): runs the built processor in a simulated AudioWorkletGlobalScope, one test file per patch |

Only the worklet comes from here. Everything on the main thread (`WorkletSynthesizer`, `Sequencer`, and
`spessasynth_core` in `src/core/export.ts` / `midi.ts`) is still npm, pinned to the **same exact
versions**, because the two halves share a message protocol and serialized data. `npm run typecheck`
fails if the versions differ (`scripts/check-spessasynth.mjs`). The patches therefore only reach the
worklet, and they don't apply when a caller passes their own `workletUrl`.

## Patches

| Patch | Fixes | Test | Upstream (as of lib 4.4.13 / core 4.4.16) |
|---|---|---|---|
| `spessasynth_lib/0001-worklet-follow-audiocontext-clock` | the worklet's synth clock only advanced by the blocks it rendered; Chrome moves `AudioContext.currentTime` forward 40-110 ms without calling `process()` while a fresh context starts, so the synth ran that far behind and notes scheduled with `{ time }` (Player's note scheduler) sounded late against audio tracks. Now set to the global `currentTime` every block | `test/worklet-clock.test.mjs` | won't fix: [spessasynth_lib#39](https://github.com/spessasus/spessasynth_lib/issues/39) closed as a Chromium bug ([571344687](https://issues.chromium.org/issues/571344687)); setting the synth clock is not acceptable upstream. Drop the patch once Chromium is fixed |
| `spessasynth_lib/0002-worklet-channel-level-metering` | not a fix: MidiCanvas meters MIDI lanes. Measures each channel's output peak per block and posts `midicanvasLevels` every interval, once a `midicanvasMeter` message turns it on (off by default). The 16 visualisation outputs wrap at 16 channels, MidiCanvas uses more | `test/worklet-meter.test.mjs` | MidiCanvas-specific |
| `spessasynth_core/0001-sequencer-paused-seek-keeps-the-requested-time` | a seek while paused resumed at the *next event's* time (setTimeTo overwrote `pausedTime` with `playedTime`), so MIDI started early after seek / resume. Player used to work around it with seek, play, seek | `test/sequencer-seek.test.mjs` | not fixed |

## Updating SpessaSynth

```bash
npm install spessasynth_lib@<version> spessasynth_core@<version> --save-exact
npm run vendor:spessasynth          # downloads both tags, re-applies patches/, rebuilds the processor
npm run typecheck && npm test && npm run build
git diff vendor/                    # review upstream changes; commit vendor/ + package*.json (the built processor stays untracked)
```

spessasynth_lib depends on a minimum spessasynth_core (`^x.y.z` in its package.json); pick a core that
satisfies it. If a patch no longer applies, the script stops and leaves `*.rej` files. Redo the change in
`vendor/<package>/src`, regenerate the patch (below), delete the `.rej` files, and run
`npm run build:worklet`. Once upstream has merged a fix, delete its patch and keep its test.

## Changing or adding a patch

1. Edit `vendor/<package>/src/...`, then `npm run build:worklet` and `npm test`. Add a test that fails
   without the change (`test/support/worklet.mjs` runs the processor; `SPESSASYNTH_PROCESSOR=<path>`
   points it at another build).
2. Save the change as a patch: a description, then the diff against upstream, with paths from the repo root:
   `git diff -- vendor/<package>/src > patches/<package>/000N-name.patch` (diff against the last commit, so
   commit the vendored tree before you edit; add the description above the diff by hand).
3. Check that the whole flow reproduces the tree: `npm run vendor:spessasynth && git status` (no changes).
