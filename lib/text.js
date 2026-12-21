const EXT_SPOKEN = {
  md: "Markdown",
  markdown: "Markdown",
  js: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JavaScript",
  ts: "TypeScript",
  tsx: "TypeScript",
  json: "JSON",
  jsonc: "JSON",
  yml: "YAML",
  yaml: "YAML",
  toml: "TOML",
  ps1: "PowerShell",
  psm1: "PowerShell",
  py: "Python",
  rb: "Ruby",
  go: "Go",
  rs: "Rust",
  java: "Java",
  cs: "C Sharp",
  cpp: "C Plus Plus",
  h: "Header",
  css: "CSS",
  scss: "CSS",
  html: "HTML",
  htm: "HTML",
  xml: "XML",
  svg: "SVG",
  txt: "Text",
  text: "Text",
  csv: "CSV",
  sql: "SQL",
  sh: "Shell",
  bash: "Shell",
  bat: "Batch",
  cmd: "Batch",
  onnx: "ONNX",
  exe: "Exe",
  dll: "DLL",
  bin: "Binär",
  wav: "WAV",
  mp3: "MP3",
  mp4: "MP4",
  png: "PNG",
  jpg: "JPG",
  jpeg: "JPG",
  gif: "GIF",
  pdf: "PDF",
  zip: "ZIP",
  gz: "GZip",
  lock: "Lock",
  ini: "INI",
  cfg: "Konfig",
  conf: "Konfig",
  env: "Env",
  log: "Log",
  db: "Datenbank",
  sqlite: "SQLite",
}

const KNOWN_EXT = new Set(Object.keys(EXT_SPOKEN))
const FILE_EXT = new RegExp("\\.(" + Object.keys(EXT_SPOKEN).join("|") + ")$", "i")

const COMMANDS = new Set([
  "git",
  "npm",
  "npx",
  "yarn",
  "pnpm",
  "bun",
  "node",
  "deno",
  "python",
  "python3",
  "pip",
  "uv",
  "opencode",
  "powershell",
  "pwsh",
  "cmd",
  "cd",
  "ls",
  "dir",
  "cat",
  "curl",
  "wget",
  "docker",
  "kubectl",
  "cargo",
  "go",
  "make",
  "ssh",
  "rg",
  "grep",
  "sed",
  "awk",
  "export",
  "sudo",
  "choco",
  "scoop",
  "winget",
])

function replaceDomainLike(match) {
  if (match.includes("\\")) return " Dateipfad "
  if (match.includes("/")) {
    const base = match.split(/[\/?#]/)[0]
    if (FILE_EXT.test(base) || FILE_EXT.test(match)) return " Dateipfad "
    return " Link "
  }
  if (FILE_EXT.test(match)) return " Datei "
  return " Link "
}

function speakToken(tok) {
  let x = String(tok || "").replace(/^\.+/, "")
  x = x.replace(/([a-zäöüß0-9])([A-ZÄÖÜ])/g, (m, a, b) => a + " " + b.toLowerCase())
  x = x.replace(/[_.-]+/g, " ").trim()
  return x
}

function extractLineSuffix(s) {
  let m = s.match(/:(\d+)(?::\d+)?$/)
  if (m && !/^[A-Za-z]:$/.test(s.slice(0, m.index + 2))) return { path: s.slice(0, m.index), line: m[1] }
  m = s.match(/#L(\d+)(?:-L?\d+)?$/i)
  if (m) return { path: s.slice(0, m.index), line: m[1] }
  return { path: s, line: null }
}

// Datei-/Ordnerpfad in Inline-Code: liefert gesprochenen Text oder null.
function classifyPath(raw) {
  const { path, line } = extractLineSuffix(raw)
  const p = path
  if (!p || !/[A-Za-zÄÖÜäöüß0-9]/.test(p)) return null
  if (/^[-.]/.test(p) && !/^\.\.?[\\/]/.test(p) && !/^\.[A-Za-z]/.test(p)) return null
  if (/[=;<>|&$*!?"'`(){}\[\]]/.test(p)) return null
  if (!/^[A-Za-zÄÖÜäöüß0-9_.\-/\\~:+]+$/.test(p)) return null
  const hasSlash = /[\\/]/.test(p)
  const segments = p.split(/[\\/]+/).filter(Boolean)
  if (segments.length === 0) return null
  let last = segments[segments.length - 1]
  let file = false
  let ext = ""
  let base = last
  if (/^\.[A-Za-z][A-Za-z0-9]{1,7}$/.test(last)) {
    file = true
    ext = last.slice(1).toLowerCase()
    base = ""
  } else {
    const dot = last.lastIndexOf(".")
    if (dot > 0 && dot < last.length - 1) {
      const cand = last.slice(dot + 1).toLowerCase()
      if (KNOWN_EXT.has(cand) || /^[a-z][a-z0-9]{1,4}$/.test(cand)) {
        file = true
        ext = cand
        base = last.slice(0, dot)
      }
    }
  }
  if (!hasSlash && !file) return null
  if (segments.length === 1 && (last === "." || last === "..")) return null
  const dirsRaw = file ? segments.slice(0, -1) : segments
  const dirs = dirsRaw
    .map((seg) => (seg === "~" ? "Home" : speakToken(seg.replace(/:$/, ""))))
    .filter((x) => x && x !== "." && x !== "..")
  let spoken
  if (file) {
    const nameWords = (speakToken(base) + " " + (EXT_SPOKEN[ext] || ext.toUpperCase())).trim()
    spoken = "Datei " + nameWords
  } else {
    spoken = "Ordner " + dirs.join(", ")
  }
  if (file && dirs.length > 0) spoken += " im Ordner " + dirs.join(", ")
  if (line) spoken += ", Zeile " + line
  if (spoken.length > 140) return " Dateipfad "
  return " " + spoken + " "
}

function isCommand(raw) {
  if (!/\s/.test(raw)) return false
  if (/\s--?[\w-]/.test(raw)) return true
  if (/\|/.test(raw) || /&&/.test(raw)) return true
  if (/(^|[^=\-])>\s*\S/.test(raw)) return true
  for (const part of raw.split(/\s*(?:&&|\|\|)\s*/)) {
    const first = part.trim().split(/\s+/)[0].toLowerCase()
    if (first && COMMANDS.has(first)) return true
  }
  return false
}

// Inline-Code: URLs -> Link, Pfade -> Datei/Ordner, Befehle -> Befehl, echte
// Code-Schnipsel -> Code, einfache Wörter/Bezeichner werden gesprochen.
function inlineCodeReplacement(raw) {
  const s = String(raw || "").trim()
  if (!s) return " "
  if (/^(https?:\/\/|www\.)/i.test(s)) return " Link "
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+[/?#]/i.test(s)) return " Link "
  const pathResult = classifyPath(s)
  if (pathResult) return pathResult
  if (isCommand(s)) return " Befehl "
  let t = s.replace(/\[\]$/, "").replace(/\{\}$/, "").replace(/\(\)$/, "")
  t = t.replace(/([a-zäöüß0-9])([A-ZÄÖÜ])/g, (m, a, b) => a + " " + b.toLowerCase()).replace(/[_.-]+/g, " ")
  if (!/^[A-Za-zÄÖÜäöüß0-9' ]+$/.test(t)) return " Code "
  const words = t.split(/\s+/).filter(Boolean)
  if (words.length === 0) return " "
  if (t.length > 60) return " Code "
  return " " + t + " "
}

function cleanForSpeech(md) {
  let t = String(md || "")
  // Codeblöcke: Platzhalter; Inline-Code: nur echte Code-Schnipsel werden ausgeklammert
  t = t.replace(/```[\s\S]*?```/g, " Codeblock ")
  t = t.replace(/`([^`\n]*)`/g, (m, code) => inlineCodeReplacement(code))
  // @mentions (z. B. Subagenten-Namen) ohne @ sprechen
  t = t.replace(/(^|[\s(])@([A-Za-zÄÖÜäöüß][\w-]*)/g, "$1$2")
  // Bilder als Platzhalter, Links nur mit ihrem Text behalten
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, " Bild ")
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, " $1 ")
  // HTML-Tags / eingebettete Fragmente
  t = t.replace(/<[^>\n]{1,200}>/g, " Einbettung ")
  // Markdown-Auszeichnung entfernen
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, "")
  t = t.replace(/^\s{0,3}>\s?/gm, "")
  t = t.replace(/^\s{0,3}[-*+]\s+/gm, "")
  t = t.replace(/^\s{0,3}\d+\.\s+/gm, "")
  // Tabellentrennzeilen (|---|---|) entfernen, dann Zellenränder und Pipes zu Kommas
  t = t.replace(/^[ \t]*\|?[ \t:|-]*-[ \t:|-]*\|?[ \t]*$/gm, "")
  t = t.replace(/^[ \t]*\|/gm, "").replace(/\|[ \t]*$/gm, "")
  t = t.replace(/[ \t]*\|[ \t]*/g, ", ")
  // Emphase sparsam entfernen, damit Bezeichner mit Unterstrichen nicht zerstückelt werden
  t = t.replace(/\*\*([^*\n]+)\*\*/g, "$1")
  t = t.replace(/__([^_\n]+)__/g, "$1")
  t = t.replace(/~~([^~\n]+)~~/g, "$1")
  t = t.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1$2")
  t = t.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1$2")
  // Bezeichner mit Unterstrichen im Fließtext werden weiter unten (nach IDs/Hashes) in Wörter zerlegt

  // Nicht sprechbare technische Fragmente durch hörbare Platzhalter ersetzen
  t = t.replace(/https?:\/\/[^\s)]+/gi, " Link ")
  t = t.replace(/\bwww\.[^\s)]+/gi, " Link ")
  t = t.replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/gi, " E-Mail-Adresse ")
  // Dateisystem-Pfade (vor Domains/Dateinamen, damit der ganze Pfad verschwindet)
  t = t.replace(/(?:[A-Za-z]:|~|\.{1,2})[\\/][\w.~\\/-]+/g, " Dateipfad ")
  t = t.replace(/(?:[\w.-]+[\\/]){2,}[\w.-]+/g, " Dateipfad ")
  // Domains / Dateinamen mit Endung (auch mit /pfad#hash)
  t = t.replace(
    /\b(?:[\w.~-]+[\\/]+)*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#][^\s]*)?/gi,
    replaceDomainLike,
  )
  // UUIDs, bekannte IDs, Hex-Hashes / Commit-IDs, sehr lange Token
  t = t.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ID ")
  t = t.replace(/\b(?:msg|ses|sh|cred|call)_[A-Za-z0-9]+\b/g, " ID ")
  t = t.replace(/\b[0-9a-f]{7,}\b/gi, " Hash ")
  t = t.replace(/\b[A-Za-z0-9_-]{24,}\b/g, " ID ")
  // Anker / Hashtags wie #abschnitt-3
  t = t.replace(/\B#[\w/-]+/g, " Anker ")
  // Bezeichner mit Unterstrichen im Fließtext (snake_case) als Wörter sprechen
  t = t.replace(
    /\b([A-Za-zÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß]*(?:_[A-Za-z0-9ÄÖÜäöüß]+)+)(?:\[\]|\{\}|\(\))?/g,
    (m, id) => " " + id.replace(/_/g, " ") + " ",
  )

  // Leere Klammern/Array-Zeichen an Bezeichnern entfernen (lots[], dates{})
  t = t.replace(/([A-Za-zÄÖÜäöüß0-9])(?:\[\]|\{\})/g, "$1")
  // Whitespace und Satzzeichen aufräumen
  t = t.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n")
  t = t.replace(/\b([A-Za-zÄÖÜäöüß]+)\s+\1\b/gi, "$1")
  t = t.replace(/\s+([.,;:!?])/g, "$1")
  t = t.replace(/([,;:])(?:\s*[,;:])+/g, "$1")
  t = t.replace(/^[\s,;:]+/gm, "")
  t = t.replace(/[\s,;:]+$/gm, "")
  return t.trim()
}

function chunkText(text, max = 450) {
  const raw = String(text || "").replace(/\s+/g, " ").trim()
  if (!raw) return []
  const sentences = raw.match(/[^.!?…:;]+[.!?…:;]*\s*/g) || [raw]
  const chunks = []
  let cur = ""
  for (const s of sentences) {
    const sentence = s.trim()
    if (!sentence) continue
    if (cur && (cur + " " + sentence).length > max) {
      chunks.push(cur)
      cur = sentence
    } else {
      cur = cur ? cur + " " + sentence : sentence
    }
    while (cur.length > max) {
      chunks.push(cur.slice(0, max))
      cur = cur.slice(max)
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}

module.exports = { cleanForSpeech, chunkText }
