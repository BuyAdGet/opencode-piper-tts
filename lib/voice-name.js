const QUALITY = new Set(["x_low", "low", "medium", "high", "x_high"])

// Leitet einen Anzeigenamen aus dem Stimm-Dateinamen ab:
//   de_DE-thorsten-medium.onnx        -> "Thorsten"
//   de_DE-thorsten_emotional-high.onnx -> "Thorsten Emotional"
// options.name hat Vorrang.
function voiceDisplayName(modelPath, explicitName) {
  if (typeof explicitName === "string" && explicitName.trim()) return explicitName.trim()
  const base = String(modelPath || "").split(/[\\/]/).pop() || ""
  let name = base.replace(/\.onnx$/i, "")
  const parts = name.split("-")
  if (parts.length > 1 && /^[a-z]{2,3}_[A-Za-z]{2,4}$/.test(parts[0])) parts.shift()
  while (parts.length > 1 && QUALITY.has(parts[parts.length - 1].toLowerCase())) parts.pop()
  name = parts
    .join(" ")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!name) return "Stimme"
  return name
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
}

module.exports = { voiceDisplayName }
