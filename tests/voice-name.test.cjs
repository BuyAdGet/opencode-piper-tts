const test = require("node:test")
const assert = require("node:assert/strict")
const { voiceDisplayName } = require("../lib/voice-name")

test("derives display name from piper voice file names", () => {
  assert.equal(voiceDisplayName("C:\\Users\\test\\.local\\share\\piper-voices\\de_DE-thorsten-medium.onnx"), "Thorsten")
  assert.equal(voiceDisplayName("de_DE-thorsten-high.onnx"), "Thorsten")
  assert.equal(voiceDisplayName("/voices/de_DE-thorsten_emotional-medium.onnx"), "Thorsten Emotional")
  assert.equal(voiceDisplayName("en_US-ryan-high.onnx"), "Ryan")
  assert.equal(voiceDisplayName("de_DE-eva_k-x_low.onnx"), "Eva K")
})

test("explicit name wins, empty input falls back to Stimme", () => {
  assert.equal(voiceDisplayName("de_DE-thorsten-medium.onnx", "Assistent"), "Assistent")
  assert.equal(voiceDisplayName("de_DE-thorsten-medium.onnx", "   "), "Thorsten")
  assert.equal(voiceDisplayName(""), "Stimme")
  assert.equal(voiceDisplayName(""), "Stimme")
})
