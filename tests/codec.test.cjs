const test = require("node:test")
const assert = require("node:assert/strict")
const { toBase64, fromBase64, utf8Encode } = require("../lib/codec")

test("base64 roundtrip keeps utf8 text intact", () => {
  const text = "Größe, Überraschung! Straße 123 – äöüß."
  const back = new TextDecoder().decode(fromBase64(toBase64(utf8Encode(text))))
  assert.equal(back, text)
})

test("base64 roundtrip handles empty and binary data", () => {
  assert.equal(fromBase64(toBase64(new Uint8Array())).length, 0)
  const bytes = new Uint8Array(256)
  for (let i = 0; i < 256; i++) bytes[i] = i
  assert.deepEqual(Array.from(fromBase64(toBase64(bytes))), Array.from(bytes))
})

test("fromBase64 tolerates whitespace and newlines", () => {
  const b64 = toBase64(utf8Encode("Hallo Welt"))
  const wrapped = b64.slice(0, 4) + "\r\n" + b64.slice(4) + "\n"
  assert.equal(new TextDecoder().decode(fromBase64(wrapped)), "Hallo Welt")
})
