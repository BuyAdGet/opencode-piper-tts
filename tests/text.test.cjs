const test = require("node:test")
const assert = require("node:assert/strict")
const { cleanForSpeech, chunkText } = require("../lib/text")

test("fenced code blocks become Codeblock, plain inline words are spoken", () => {
  const out = cleanForSpeech("Start `x` Ende.\n\n```js\nconst a = 1\n```\n\nFertig.")
  assert.match(out, /Start x Ende\./)
  assert.match(out, /Codeblock/)
  assert.doesNotMatch(out, /const a/)
  assert.doesNotMatch(out, /`/)
  assert.match(out, /Fertig\./)
})

test("identifiers in inline code are spoken as words, real code stays Code", () => {
  const out = cleanForSpeech(
    "Felder: `documents_url`, `document_links[]`, `dates{}`, `awardCriteria[]`, `fixer`, `foo()`, `const x = 1`, `a.map(x => x.id)`, `a@b.de`.",
  )
  assert.match(out, /Felder: documents url, document links, dates, award criteria, fixer, foo, Code, Code, Code\./)
  assert.doesNotMatch(out, /`/)
})

test("inline file paths and folders are spoken as Datei/Ordner, not Code", () => {
  const out = cleanForSpeech(
    "Geändert: `ausschreibungsportal/README.md`, `src/lib/player.js:42`, `README.md`, `src/lib`, `C:\\Users\\BAG\\AGENTS.md`.",
  )
  assert.match(
    out,
    /Datei README Markdown im Ordner ausschreibungsportal, Datei player JavaScript im Ordner src, lib, Zeile 42, Datei README Markdown, Ordner src, lib, Datei AGENTS Markdown im Ordner C, Users, BAG\./,
  )
  assert.doesNotMatch(out, /Code\b/)
  assert.doesNotMatch(out, /`/)
})

test("inline commands become Befehl, inline URLs become Link", () => {
  const out = cleanForSpeech(
    "Starte `npm run build --watch`, `git status`, und öffne `https://example.com/x#y` sowie `beispiel.de/pfad`.",
  )
  assert.match(out, /Starte Befehl, Befehl, und öffne Link sowie Link\./)
  assert.doesNotMatch(out, /Code\b/)
})

test("@mentions are spoken without the at sign", () => {
  const out = cleanForSpeech("Der @fixer ist zurück, der Befund ist da.")
  assert.match(out, /Der fixer ist zurück, der Befund ist da\./)
})

test("replaces image with Bild, keeps link label, turns plain URLs into Link", () => {
  const out = cleanForSpeech(
    "**fett** ![Beschreibung](https://example.com/a.png) und [Label](https://example.com) und https://example.org/x#abschnitt und Ende.",
  )
  assert.match(out, /fett Bild und Label und Link und Ende\./)
  assert.doesNotMatch(out, /Beschreibung/)
  assert.doesNotMatch(out, /https?:\/\//)
  assert.doesNotMatch(out, /abschnitt/)
})

test("replaces URLs with hashes, domains, paths and hashes with placeholders", () => {
  const text =
    "Siehe https://github.com/org/repo/blob/main/src/very-long-file-name.ts#L123-L145 und www.beispiel.de/pfad#hash " +
    "und src/lib/player.js und C:\\Users\\BAG\\Documents\\Standardprojekt\\AGENTS.md " +
    "und Commit a1b2c3d4e5f60718 sowie msg_28ab12CD34ef und 550e8400-e29b-41d4-a716-446655440000. Danach geht es weiter."
  const out = cleanForSpeech(text)
  assert.doesNotMatch(out, /https?:\/\//)
  assert.doesNotMatch(out, /github/)
  assert.doesNotMatch(out, /beispiel\.de/)
  assert.doesNotMatch(out, /player\.js/)
  assert.doesNotMatch(out, /AGENTS\.md/)
  assert.doesNotMatch(out, /a1b2c3d4/)
  assert.doesNotMatch(out, /msg_28/)
  assert.doesNotMatch(out, /550e8400/)
  assert.match(out, /Siehe Link und Link und Dateipfad und Dateipfad und Commit Hash sowie ID und ID\./)
  assert.match(out, /Danach geht es weiter\./)
})

test("bare filename becomes Datei, bare domain becomes Link, email becomes E-Mail-Adresse", () => {
  const out = cleanForSpeech("Datei player.js und Domain beispiel.de und Mail a@b.de Ende.")
  assert.match(out, /Datei und Domain Link und Mail E-Mail-Adresse Ende\./)
})

test("inline html tags become Einbettung and heading/list markers are stripped", () => {
  const out = cleanForSpeech("# Titel\n\n<div class=\"x\">Text</div>\n\n- eins\n- zwei")
  assert.match(out, /Titel/)
  assert.match(out, /Einbettung Text Einbettung/)
  assert.doesNotMatch(out, /<div/)
  assert.doesNotMatch(out, /class=/)
  assert.doesNotMatch(out, /-\s/)
})

test("keeps tables as comma-separated text", () => {
  const out = cleanForSpeech("| Name | Wert |\n|---|---|\n| Alpha | 1 |\n| Beta | 2 |")
  assert.doesNotMatch(out, /\|/)
  assert.doesNotMatch(out, /---/)
  assert.match(out, /Name, Wert/)
  assert.match(out, /Alpha, 1/)
  assert.match(out, /Beta, 2/)
})

test("normal words with slash or abbreviations survive", () => {
  const out = cleanForSpeech("Und/oder so. Z. B. das ist okay. Version 2.6.1 bleibt.")
  assert.match(out, /Und\/oder/)
  assert.match(out, /Z\. B\./)
  assert.match(out, /2\.6\.1/)
})

test("anchor becomes Anker", () => {
  const out = cleanForSpeech("Siehe #abschnitt-42 im Text.")
  assert.match(out, /Siehe Anker im Text\./)
  assert.doesNotMatch(out, /abschnitt-42/)
})

test("handles empty input", () => {
  assert.equal(cleanForSpeech(""), "")
  assert.equal(cleanForSpeech(null), "")
})

test("chunkText splits at sentence boundaries and respects max", () => {
  const text = "Erster Satz. Zweiter Satz! Dritter Satz?"
  const chunks = chunkText(text, 20)
  assert.ok(chunks.length >= 2)
  for (const c of chunks) assert.ok(c.length <= 20, `chunk too long: ${c}`)
  assert.equal(chunks.join(" "), text)
})

test("chunkText hard-splits overlong sentences", () => {
  const text = "a".repeat(95)
  const chunks = chunkText(text, 40)
  assert.equal(chunks.length, 3)
  for (const c of chunks) assert.ok(c.length <= 40)
  assert.equal(chunks.join(""), text)
})

test("chunkText returns nothing for empty/whitespace input", () => {
  assert.deepEqual(chunkText(""), [])
  assert.deepEqual(chunkText("   \n  "), [])
})
