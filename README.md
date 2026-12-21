# opencode-piper-tts

Local text-to-speech for **OpenCode Desktop** (Rune, GUI plugin API contract 1.21),
powered by [Piper](https://github.com/rhasspy/piper). No cloud, no API keys.

## Features

- **Auto mode:** every finished assistant text block (`session.text.ended`) is queued and
  spoken in order — including intermediate texts before tool/subagent cards. Fallback:
  `session.execution.succeeded` (deduplicated).
- **Question dialogs:** question-tool prompts with answer options are read aloud when auto
  mode is on; the pill or `/voice-question` repeats the last question.
- **Buttons under the final assistant answer:** Read aloud / Again / Stop (while speaking).
- **Context menu on chat blocks:** Read aloud with `<voice>`, Stop playback, Read from
  clipboard (Ctrl+C first).
- **Composer pills:** mode pill (`<voice> · Auto/Manuell/Stopp/Frage wiederholen`) and a
  gear pill that opens the settings page.
- **Settings page "Speech & voice":**
  - installed voices (picked per click, stored in the plugin store, applied immediately),
  - official voice catalogue from [`rhasspy/piper-voices`](https://huggingface.co/rhasspy/piper-voices)
    (`voices.json`, cached 24 h) with language filter, one-click install and a small
    sample preview (cached sample WAVs, no model download for preview),
  - speech parameters: speed (`length_scale`), liveliness (`noise_scale`), rhythm variance
    (`noise_w`), sentence pause (`sentence_silence`), test button, restore defaults.
- **Markdown-to-speech cleaning** with spoken placeholders: Link, Datei, Dateipfad, Bild,
  Code, Codeblock, Einbettung, E-Mail-Adresse, ID, Hash, Anker, Befehl. Tables are spoken.
  Inline code is only "Code" when it really looks like code; paths are spoken as
  "Datei README Markdown im Ordner …".
- **i18n:** German and English (`locales/de.json`, `locales/en.json`); follows the app
  language, falls back to English.

## Requirements (Windows)

1. **OpenCode Desktop** with GUI plugin support (Rune 2.6.x, contract 1.21).
2. **Piper** (CLI, no GUI): download `piper_windows_amd64.zip` from the official
   [rhasspy/piper release](https://github.com/rhasspy/piper/releases/tag/2023.11.14-2)
   and extract it to `%USERPROFILE%\.local\bin\piper\` (contains `piper.exe`).
3. **A voice model** (`<name>.onnx` + `<name>.onnx.json`), stored in
   `%USERPROFILE%\.local\share\piper-voices\`. Either install one from the built-in
   catalogue (Settings page) or download manually, e.g. German Thorsten medium:
   `de_DE-thorsten-medium.onnx` / `.onnx.json` from the official repository.
   The official catalogue has 188 voices; many have small sample WAVs for preview.

Preconfigured default paths (derive from the user profile):
`%USERPROFILE%\.local\bin\piper\piper.exe`,
`%USERPROFILE%\.local\share\piper-voices\de_DE-thorsten-medium.onnx`,
`%USERPROFILE%\.config\opencode\plugins\opencode-piper-tts\say.ps1`.
Override them with plugin options if your layout differs.

## Install

1. Copy/clone this folder to `%USERPROFILE%\.config\opencode\plugins\opencode-piper-tts\`
   (or `%APPDATA%\rune-opencode\plugins\opencode-piper-tts\`; then set `script` explicitly).
2. Register the plugin in the global `%USERPROFILE%\.config\opencode\opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\Users\\<you>\\.config\\opencode\\plugins\\opencode-piper-tts",
      "options": {
        "piper": "C:\\Users\\<you>\\.local\\bin\\piper\\piper.exe",
        "model": "C:\\Users\\<you>\\.local\\share\\piper-voices\\de_DE-thorsten-medium.onnx",
        "script": "C:\\Users\\<you>\\.config\\opencode\\plugins\\opencode-piper-tts\\say.ps1",
        "speed": 1.0,
        "maxChunkChars": 320,
        "auto": true
      }
    }
  ]
}
```

3. In OpenCode: **Settings → Extensions → Plugins → piper-voice → Reload**, confirm the
   `process` capability dialog. The trust applies to the exact file hashes; after
   updating files, reload and confirm again.

### Options

| Option | Default | Meaning |
|---|---|---|
| `piper` | `%USERPROFILE%\.local\bin\piper\piper.exe` | Piper executable |
| `model` | `%USERPROFILE%\.local\share\piper-voices\de_DE-thorsten-medium.onnx` | Default voice model |
| `script` | `%USERPROFILE%\.config\opencode\plugins\opencode-piper-tts\say.ps1` | Synthesize/playback script |
| `voicesDir` | folder of `model` | Voice folder scanned by the settings page |
| `name` | derived from model filename (`de_DE-thorsten_medium` → "Thorsten") | Display name |
| `speed` | `1.0` | Default `length_scale` |
| `maxChunkChars` | `320` | Text chunk size for prefetch pipeline |
| `auto` | `true` | Initial auto-read state |

Settings changed in the UI (voice, speech parameters) are stored in the plugin store
`speech` and override these options without editing `opencode.json`.

## Controls

- **Slash/Palette:** `/voice` (last answer), `/voice-stop`, `/voice-auto`,
  `/voice-question` (repeat question), `/voice-clip` (read clipboard, Ctrl+C first),
  `/voice-settings` (open settings panel). Settings can also be opened with the gear pill
  or the command "Speech & voice: Open settings page".
- **Block actions:** Read aloud / Again, while speaking "speaking…" + Stop. The footer
  slot is rendered by the app only under the final assistant answer of a turn;
  intermediate blocks before tool/subagent cards are available via the context menu.
- **Context menu:** read with voice, stop, read from clipboard (select text, press
  `Ctrl+C`, then choose the entry — a provisional workaround until the plugin API exposes
  the selection directly).

## Architecture

```
plugin.toml      manifest (id piper-voice, contract 1.20, capability process, stores auto/speech)
init.js          window half: slots, menus, pills, commands, events, queue, i18n, settings UI
say.ps1          PowerShell: piper synthesis -> temp WAV -> System.Media.SoundPlayer; params; mutex
voices.ps1       PowerShell: scan voices folder, load/cache voices.json, install voice, download sample
lib/text.js      cleanForSpeech (placeholders, inline-code classes), chunkText
lib/player.js    playback state machine with prefetch pipeline (chunk n+1 synthesized while n plays)
lib/codec.js     base64/UTF-8 helpers
lib/voice-name.js  display name from model filename
locales/         de.json, en.json
tests/           node --test suite + test-say.ps1
```

- **Playback pipeline:** chunk 0 is synthesized and played in one PowerShell process;
  while it plays, chunk 1 is synthesized into a WAV file (`-OutFile`); afterwards the
  prepared WAV is played (`-PlayFile`) while the next chunk is synthesized. A Windows
  named mutex (`Local\piper-voice-speaker`) prevents overlapping playback.
- **No audio bytes in the plugin host:** the JS host only passes text (base64) and
  receives exit codes; the PowerShell process handles synthesis and playback.
- **Temp files:** `%TEMP%\piper-voice-*.wav` and plugin temp leftovers older than 1 h are
  removed at startup; samples and the catalogue cache live in the plugin data directory.

## Tests

```powershell
node --test tests
powershell -NoProfile -ExecutionPolicy Bypass -File tests\test-say.ps1
```

## Known limitations & provisional parts

- **"Read from clipboard":** the `session.message` context provides only
  `{ sessionId, messageId, role, text }` — no selection. A simulated Ctrl+C via SendKeys
  was unreliable (selection/focus is lost when the context menu is clicked) and a custom
  shortcut collided with OpenCode. Current workaround: manual Ctrl+C + menu/command.
  When a plugin revision adds `context.selection`, a selection API, or
  `System.ClipboardTextAsync`, replace the clipboard workaround.
- **Footer under intermediate blocks:** the host only renders `session.message.footer`
  under the final assistant answer of a turn; intermediate blocks before subagent/tool
  cards have only the context menu (auto-read still speaks them via `session.text.ended`).
- **Multi-speaker voices:** the catalogue lists them, but the `speaker` parameter is not
  exposed yet (single-speaker voices work; multi-speaker voices use speaker 0).
- **Piper bootstrap:** automatically downloading Piper itself is planned, not built yet.
- **No pitch control:** Piper has no pitch parameter; use the voice models for different
  timbres.
- **Two windows** with the same session can speak twice (player state is window-local).
- **Snapshot previews:** voice previews use small WAV samples from the third-party dataset
  `fox3000foxy/piper-samples` on Hugging Face; not every voice in the official catalogue
  has a sample.

## Credits & licences

- [Piper](https://github.com/rhasspy/piper) / [piper1-gpl](https://github.com/OHF-Voice/piper1-gpl)
  by Michael Hansen and contributors; voices from
  [`rhasspy/piper-voices`](https://huggingface.co/rhasspy/piper-voices) (MIT repository,
  check each voice's model card/licence).
- Voice samples: `fox3000foxy/piper-samples` dataset on Hugging Face (third party).
- Voice models are **not** bundled in this repository; download them from the catalogue or
  the respective source.
