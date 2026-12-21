const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

function toBase64(bytes) {
  let out = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += B64[b0 >> 2] + B64[((b0 & 3) << 4) | (b1 >> 4)]
    out += i + 1 < bytes.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : "="
    out += i + 2 < bytes.length ? B64[b2 & 63] : "="
  }
  return out
}

function fromBase64(str) {
  const clean = String(str || "").replace(/[^A-Za-z0-9+/]/g, "")
  const len = clean.length
  const out = new Uint8Array((len * 3) >> 2)
  let p = 0
  let acc = 0
  let bits = 0
  for (let i = 0; i < len; i++) {
    const v = B64.indexOf(clean[i])
    if (v < 0) continue
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[p++] = (acc >> bits) & 0xff
    }
  }
  return out.subarray(0, p)
}

function utf8Encode(str) {
  return new TextEncoder().encode(String(str || ""))
}

module.exports = { toBase64, fromBase64, utf8Encode }
