# MidiLane (VS Code)

Opens `.mid` / `.midi` / `.kar` / `.rmi` files in a custom editor built on MidiLane: tracks or piano roll, with SoundFont playback (GeneralUser GS bundled, works offline).
The view reloads when the file changes on disk.

## Settings

| setting | default | |
|---|---|---|
| `midilane.layout` | `tracks` | `tracks` or `pianoroll`: initial layout; the Tracks / Piano roll buttons at the top right switch it per editor (playback continues) |
| `midilane.theme` | `auto` | `auto` follows the VS Code theme |
| `midilane.clipMode` | `segments` | clip boxes in the Tracks layout: `segments` (split at 2+ bars of silence), `single` (first to last note), `full` (whole song) or `none` (no boxes) |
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
