const test = require("node:test")
const assert = require("node:assert/strict")
const { createPlayer } = require("../lib/player")

const tick = () => new Promise((r) => setImmediate(r))

function makeDeps() {
  const calls = []
  function mk(kind, data) {
    let resolve
    let reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    const entry = Object.assign({ kind, cancelled: false }, data)
    entry.finish = (v) => resolve(v === undefined ? true : v)
    entry.fail = (e) => reject(e)
    entry.task = {
      promise,
      cancel: () => {
        entry.cancelled = true
        resolve(false)
      },
    }
    calls.push(entry)
    return entry.task
  }
  const errors = []
  return {
    calls,
    errors,
    deps: {
      synthAndPlay: (text) => mk("play", { text }),
      synthFile: (text, path) => mk("synth", { text, path }),
      playFile: (path) => mk("file", { path }),
      tempPath: (i) => "tmp-" + i + ".wav",
      toast: { error: (t, m) => errors.push([t, m]) },
    },
  }
}

test("single chunk: synth+play once, then idle", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Eins."] })
  await tick()
  assert.equal(d.calls.length, 1)
  assert.equal(d.calls[0].kind, "play")
  assert.equal(d.calls[0].text, "Eins.")
  assert.equal(player.snapshot().status, "playing")
  d.calls[0].finish()
  await done
  assert.equal(player.snapshot().status, "idle")
  assert.deepEqual(d.errors, [])
})

test("prefetches next chunk to file while current plays, then plays the file", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Eins.", "Zwei."] })
  await tick()
  assert.equal(d.calls.length, 2)
  assert.equal(d.calls[0].kind, "play")
  assert.equal(d.calls[1].kind, "synth")
  assert.equal(d.calls[1].text, "Zwei.")
  assert.equal(d.calls[1].path, "tmp-1.wav")
  d.calls[1].finish(true)
  d.calls[0].finish()
  await tick()
  assert.equal(d.calls.length, 3)
  assert.equal(d.calls[2].kind, "file")
  assert.equal(d.calls[2].path, "tmp-1.wav")
  assert.equal(player.snapshot().chunkIndex, 1)
  d.calls[2].finish()
  await done
  assert.equal(player.snapshot().status, "idle")
  assert.deepEqual(d.errors, [])
})

test("fallback to synthAndPlay when prefetch failed", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Eins.", "Zwei."] })
  await tick()
  d.calls[1].fail(new Error("prefetch kaputt"))
  d.calls[0].finish()
  await tick()
  assert.equal(d.calls.length, 3)
  assert.equal(d.calls[2].kind, "play")
  assert.equal(d.calls[2].text, "Zwei.")
  d.calls[2].finish()
  await done
  assert.equal(player.snapshot().status, "idle")
  assert.deepEqual(d.errors, [])
})

test("stop cancels playback and prefetch processes", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Eins.", "Zwei."] })
  await tick()
  assert.equal(d.calls.length, 2)
  player.stop()
  assert.equal(d.calls[0].cancelled, true)
  assert.equal(d.calls[1].cancelled, true)
  assert.equal(player.snapshot().status, "idle")
  await done
  assert.equal(d.calls.length, 2)
  assert.deepEqual(d.errors, [])
})

test("new play cancels previous playback and prefetch", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const first = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Alt.", "Alt2."] })
  await tick()
  const second = player.play({ sessionId: "s1", messageId: "m2", chunks: ["Neu."] })
  await tick()
  assert.equal(d.calls[0].cancelled, true)
  assert.equal(d.calls[1].cancelled, true)
  assert.equal(d.calls.length, 3)
  assert.equal(d.calls[2].kind, "play")
  assert.equal(d.calls[2].text, "Neu.")
  assert.equal(player.isActiveFor("s1", "m2"), true)
  assert.equal(player.isActiveFor("s1", "m1"), false)
  d.calls[2].finish()
  await Promise.all([first, second])
  assert.equal(player.snapshot().status, "idle")
})

test("playback error cancels prefetch, shows toast and returns to idle", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "m1", chunks: ["Eins.", "Zwei."] })
  await tick()
  d.calls[0].fail(new Error("boom"))
  await done
  assert.equal(player.snapshot().status, "idle")
  assert.equal(d.errors.length, 1)
  assert.match(d.errors[0][1], /boom/)
  assert.equal(d.calls[1].cancelled, true)
})

test("empty chunk list goes straight to idle", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  await player.play({ sessionId: "s1", messageId: "m1", chunks: [] })
  assert.equal(player.snapshot().status, "idle")
  assert.equal(d.calls.length, 0)
})

test("playFileNow plays an existing audio file and can be stopped", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.playFileNow({ sessionId: "s1", messageId: "preview-1", path: "sample.wav" })
  await tick()
  assert.equal(d.calls.length, 1)
  assert.equal(d.calls[0].kind, "file")
  assert.equal(d.calls[0].path, "sample.wav")
  assert.equal(player.snapshot().status, "playing")
  d.calls[0].finish()
  await done
  assert.equal(player.snapshot().status, "idle")
})

test("isActiveFor matches primary or alt message id", async () => {
  const d = makeDeps()
  const player = createPlayer({ ...d.deps, onChange: () => {} })
  const done = player.play({ sessionId: "s1", messageId: "ui-id", altId: "api-id", chunks: ["Eins."] })
  await tick()
  assert.equal(player.isActiveFor("s1", "ui-id"), true)
  assert.equal(player.isActiveFor("s1", "api-id"), true)
  assert.equal(player.isActiveFor("s1", "other"), false)
  assert.equal(player.isActiveFor("s2", "ui-id"), false)
  assert.equal(player.snapshot().altId, "api-id")
  d.calls[0].finish()
  await done
  assert.equal(player.isActiveFor("s1", "ui-id"), false)
})
