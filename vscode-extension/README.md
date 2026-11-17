# MidiCanvas MIDI Viewer (VS Code)

Opens `.mid` / `.midi` / `.kar` / `.rmi` files in a custom editor built on MidiCanvas: tracks or piano roll, with SoundFont playback (GeneralUser GS bundled, works offline).
The view reloads when the file changes on disk.

## Settings

| setting | default | |
|---|---|---|
| `midicanvas.layout` | `tracks` | `tracks` or `pianoroll`: initial layout; the Tracks / Piano roll buttons at the top right switch it per editor (playback continues) |
| `midicanvas.theme` | `auto` | `auto` follows the VS Code theme |
| `midicanvas.soundFont` | bundled | absolute path, workspace-relative path or https URL |

## Build

```bash
cd vscode-extension
npm install
npm run build      # webview bundle (MidiCanvas from ../src) + extension host + soundfont copy
npm run package    # → midicanvas-vscode-0.1.0.vsix
code --install-extension midicanvas-vscode-0.1.0.vsix
```

For development, open this folder in VS Code and press F5 (Extension Development Host).
