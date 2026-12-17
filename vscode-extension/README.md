# MidiLane (VS Code)

Opens `.mid` / `.midi` / `.kar` / `.rmi` files in a custom editor built on MidiLane: track rows (click a track to open its piano roll below, drag its top edge to resize; click it again, press Esc, E or × to close), with SoundFont playback (GeneralUser GS bundled, works offline).
The view reloads when the file changes on disk.

## Settings

| setting | default | |
|---|---|---|
| `midilane.theme` | `auto` | `auto` follows the VS Code theme |
| `midilane.clipMode` | `none` | clip boxes in the track rows: `segments` (split at 2+ bars of silence), `single` (first to last note), `full` (whole song) or `none` (no boxes) |
| `midilane.soundFont` | bundled | absolute path, workspace-relative path or https URL |

## Build

```bash
cd vscode-extension
npm install
npm run build      # webview bundle (MidiLane from ../src) + extension host + soundfont copy
npm run package    # → midilane-0.1.0.vsix
code --install-extension midilane-0.1.0.vsix
```

For development, open this folder in VS Code and press F5 (Extension Development Host).
