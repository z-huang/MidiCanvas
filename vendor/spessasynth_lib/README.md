# vendor/spessasynth_lib

The AudioWorklet processor MidiCanvas ships (`src/core/worklet-inline.ts`) is built from here, not from
the npm package. That way we can patch it.

| Path | What |
|---|---|
| `src/`, `LICENSE`, `package.json` | upstream [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) at the tag in `package.json`, **with our patches applied** |
| `dist/spessasynth_processor.min.js` | built processor (GENERATED, committed so builds and deploys need no extra step) |
| `../../patches/spessasynth_lib/*.patch` | our changes, applied in name order |
| `../../scripts/vendor-spessasynth.mjs` | download → patch → build |

Only the processor comes from here. The main-thread half (`WorkletSynthesizer`, `Sequencer`) is still
the npm `spessasynth_lib`, pinned to the **same exact version** because the two halves share a private
message protocol. `npm run typecheck` fails if the versions differ (`scripts/check-spessasynth.mjs`).
`spessasynth_core` is bundled into the processor from `node_modules`.

## Patches

- `0001-worklet-follow-audiocontext-clock.patch`: the worklet's synth clock only advanced by the
  blocks it rendered. Chrome moves `AudioContext.currentTime` forward by 40-110 ms without calling
  `process()` while a fresh context starts, so the synth ran that far behind the context, and notes
  scheduled with `{ time }` (Player's note scheduler) sounded late against audio tracks. Now the clock
  is set to the global `currentTime` every block. Not fixed upstream as of v4.4.10.

## Updating spessasynth

```bash
npm install spessasynth_lib@<version> --save-exact
npm run vendor:spessasynth          # downloads v<version>, re-applies patches/, rebuilds dist/
npm run typecheck && npm test && npm run build
git diff vendor/                    # review upstream changes; commit vendor/ + package*.json
```

If a patch no longer applies, the script stops and leaves `*.rej` files. Redo the change in
`vendor/spessasynth_lib/src`, regenerate the patch (below), delete the `.rej` files, and run
`npm run build:worklet`. A patch that upstream has merged can be deleted.

## Changing or adding a patch

1. Vendor pristine sources: move the patch(es) out of `patches/spessasynth_lib`, run
   `npm run vendor:spessasynth`, and commit or stash that state.
2. Edit `vendor/spessasynth_lib/src/...`, then `npm run build:worklet` and `npm test` (`test/worklet-clock.test.mjs` covers patch 0001).
3. Write the diff as a patch, with a description above the diff:
   `git diff -- vendor/spessasynth_lib/src > patches/spessasynth_lib/000N-name.patch`
4. Put the patches back and check that the whole flow reproduces the tree: `npm run vendor:spessasynth && git status`.
