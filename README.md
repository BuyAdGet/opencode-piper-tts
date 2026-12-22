# opencode-piper-tts

Local text-to-speech plugin for **OpenCode Desktop** (Rune), powered by
[Piper](https://github.com/rhasspy/piper). No cloud, no API keys.

> **Platform:** Windows only, currently. The plugin drives Piper through Windows
> PowerShell 5.1 (`powershell.exe`), plays audio via `System.Media.SoundPlayer`, uses a
> Windows named mutex for playback and Windows clipboard access. It requires OpenCode
> Desktop with GUI plugin support (Rune 2.6.x, plugin API contract 1.21). Linux/macOS
> would need a port (pwsh + paplay/aplay/afplay, different clipboard access).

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
  - installed voices (click to activate, stored in the plugin store, applied immediately),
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
2. **Piper** CLI (no GUI) — `piper.exe` + DLLs in `%USERPROFILE%\.local\bin\piper\`.
3. **A voice model** (`<name>.onnx` + `<name>.onnx.json`) in
   `%USERPROFILE%\.local\share\piper-voices\` — e.g. the official German
   `de_DE-thorsten-medium` (or pick others from the built-in catalogue).

Both dependencies are installed automatically by `install.ps1` or by the plugin itself
(`setup.ps1`, command `/voice-setup`, and an automatic check at startup).

## Install (one command)

In Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

or without cloning the repo:

```powershell
irm https://raw.githubusercontent.com/BuyAdGet/opencode-piper-tts/main/install.ps1 | iex
```

`install.ps1` does:

1. downloads the plugin (if not run from a clone) to
   `%USERPROFILE%\.config\opencode\piper-tts\`,
2. installs Piper from the official release
   [`rhasspy/piper` 2023.11.14-2](https://github.com/rhasspy/piper/releases/tag/2023.11.14-2)
   (`piper_windows_amd64.zip`) into `%USERPROFILE%\.local\bin\piper\`,
3. downloads the voice `de_DE-thorsten-medium` from `rhasspy/piper-voices` into
   `%USERPROFILE%\.local\share\piper-voices\` (override with `-VoiceId`, other voice ids
   from the catalogue; `-SkipDeps`, `-NoConfig`, `-Force`, `-InstallDir` available),
4. adds/updates the plugin entry (with options) in the global
   `%USERPROFILE%\.config\opencode\opencode.json` (backup written to `opencode.json.bak`).

Then in OpenCode: **Settings → Extensions → Plugins → piper-voice → Reload** and confirm
the `process` capability dialog. Trust is bound to the file SHA-256; after file changes,
reload and confirm again.

> **Why `~/.config/opencode/piper-tts` and not `~/.config/opencode/plugins/`?**
> Since OpenCode Desktop 2.6.6 the directory `~/.config/opencode/plugins/` is
> auto-discovered: every plugin folder in it is loaded *without options*. A config entry
> pointing to the same folder then creates a second, option-less instance whose default
> paths do not match — leading to errors like missing `say.ps1`. Keep the folder outside
> `plugins/` (as the installer does) and register it via `opencode.json` with options.

### Manual install

Copy/clone this folder to `%USERPROFILE%\.config\opencode\piper-tts\` and
register it in `%USERPROFILE%\.config\opencode\opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\Users\\<you>\\.config\\opencode\\piper-tts",
      "options": {
        "piper": "C:\\Users\\<you>\\.local\\bin\\piper\\piper.exe",
        "model": "C:\\Users\\<you>\\.local\\share\\piper-voices\\de_DE-thorsten-medium.onnx",
        "script": "C:\\Users\\<you>\\.config\\opencode\\piper-tts\\say.ps1",
        "speed": 1.0,
        "maxChunkChars": 320,
        "auto": true
      }
    }
  ]
}
```

If Piper or the voice model are missing at startup (and `autoSetup` is not `false`), the
plugin runs `setup.ps1` automatically after a toast notification; `/voice-setup` reruns it
manually. On toasts/config changes the plugin reloads its voice list automatically.

### Options

| Option | Default | Meaning |
|---|---|---|
| `piper` | derived: `%USERPROFILE%\.local\bin\piper\piper.exe` | Piper executable |
| `model` | derived: `%USERPROFILE%\.local\share\piper-voices\de_DE-thorsten-medium.onnx` | Default voice model |
| `script` | derived: `%USERPROFILE%\.config\opencode\piper-tts\say.ps1` | Synthesize/playback script |
| `voicesDir` | folder of `model` | Voice folder scanned by the settings page |
| `name` | derived from model filename (`de_DE-thorsten-medium` → "Thorsten") | Display name |
| `speed` | `1.0` | Default `length_scale` |
| `maxChunkChars` | `320` | Text chunk size for the prefetch pipeline |
| `auto` | `true` | Initial auto-read state |
| `autoSetup` | `true` | Automatically install Piper + voice at startup if missing |

Settings changed in the UI (voice, speech parameters) are stored in the plugin store
`speech` and override these options without editing `opencode.json`.

## Controls

- **Slash/Palette:** `/voice` (last answer), `/voice-stop`, `/voice-auto`,
  `/voice-question` (repeat question), `/voice-clip` (read clipboard, Ctrl+C first),
  `/voice-settings` (open settings panel), `/voice-setup` (install Piper + voice).
  Settings can also be opened with the gear pill or "Speech & voice: Open settings page".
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
setup.ps1        PowerShell: download Piper binary + voice model (official sources)
install.ps1      PowerShell: one-command installer (plugin folder + deps + opencode.json)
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

- **Windows only** (see top): PowerShell 5.1, SoundPlayer, Windows mutex and clipboard.
  Other platforms would need a port.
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
- **No pitch control:** Piper has no pitch parameter; use the voice models for different
  timbres.
- **Two windows** with the same session can speak twice (player state is window-local).
- **Preview samples:** voice previews use small WAV samples from the third-party dataset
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
