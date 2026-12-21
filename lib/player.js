// Zustandsmaschine mit Prefetch-Pipeline:
// Chunk 0 wird synthetisiert+gespielt; währenddessen wird Chunk 1 in eine WAV-Datei
// synthetisiert. Ist Chunk 0 fertig, wird die vorbereitete WAV nur noch abgespielt,
// während Chunk 2 synthetisiert wird usw. — nahezu lückenlose Wiedergabe.
// deps: { synthAndPlay(text), synthFile(text, path), playFile(path), tempPath(index),
//         toast: { error(title, msg) }, onChange() }
// Tasks: { promise (löst true/false auf, wirft bei Fehler), cancel() }
function createPlayer(deps) {
  let gen = 0
  const tracked = new Set()
  const state = {
    status: "idle",
    sessionId: null,
    messageId: null,
    altId: null,
    chunkIndex: 0,
    chunkCount: 0,
    gen: 0,
  }

  function emit() {
    if (deps.onChange) {
      try {
        deps.onChange()
      } catch {}
    }
  }

  function track(task) {
    tracked.add(task)
    if (task && task.promise && task.promise.catch) task.promise.catch(() => {})
    return task
  }

  function untrack(task) {
    tracked.delete(task)
  }

  function cancelAll() {
    for (const t of tracked) {
      try {
        t.cancel()
      } catch {}
    }
    tracked.clear()
  }

  function stop() {
    gen++
    cancelAll()
    const wasActive = state.status !== "idle"
    state.status = "idle"
    state.chunkIndex = 0
    state.gen = gen
    if (wasActive) emit()
  }

  async function play({ sessionId, messageId, altId, chunks }) {
    const myGen = ++gen
    cancelAll()
    if (!chunks || chunks.length === 0) {
      state.status = "idle"
      emit()
      return
    }
    state.sessionId = sessionId
    state.messageId = messageId
    state.altId = altId || null
    state.chunkCount = chunks.length
    state.chunkIndex = 0
    state.gen = myGen
    let prefetch = null

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (myGen !== gen) return
        state.chunkIndex = i
        state.status = "playing"
        emit()

        let path = null
        if (prefetch && prefetch.index === i) {
          const pf = prefetch
          prefetch = null
          let ok = false
          try {
            ok = await pf.task.promise
          } catch {
            ok = false
          }
          untrack(pf.task)
          if (myGen !== gen) return
          if (ok) path = pf.path
        }
        if (myGen !== gen) return

        const task = path ? deps.playFile(path) : deps.synthAndPlay(chunks[i])
        track(task)
        if (i + 1 < chunks.length && !(prefetch && prefetch.index === i + 1)) {
          const p = deps.tempPath(i + 1)
          const t = track(deps.synthFile(chunks[i + 1], p))
          prefetch = { index: i + 1, path: p, task: t }
        }
        try {
          await task.promise
        } finally {
          untrack(task)
        }
        if (myGen !== gen) return
      }
      if (myGen === gen) {
        state.status = "idle"
        state.chunkIndex = 0
        emit()
      }
    } catch (err) {
      if (prefetch) {
        try {
          prefetch.task.cancel()
        } catch {}
        untrack(prefetch.task)
        prefetch = null
      }
      if (myGen === gen) {
        state.status = "idle"
        state.chunkIndex = 0
        emit()
        if (deps.toast) deps.toast.error("Piper TTS", String((err && err.message) || err))
      }
    }
  }

  // Spielt eine vorhandene Audiodatei direkt (z. B. Vorschau-Sample), ohne Synthese.
  async function playFileNow({ sessionId, messageId, path }) {
    const myGen = ++gen
    cancelAll()
    state.sessionId = sessionId || null
    state.messageId = messageId || null
    state.altId = null
    state.chunkCount = 1
    state.chunkIndex = 0
    state.status = "playing"
    state.gen = myGen
    emit()
    const task = track(deps.playFile(path))
    try {
      await task.promise
    } catch (err) {
      if (myGen === gen && deps.toast) deps.toast.error("Piper TTS", String((err && err.message) || err))
    } finally {
      untrack(task)
      if (myGen === gen) {
        state.status = "idle"
        state.chunkIndex = 0
        emit()
      }
    }
  }

  function snapshot() {
    return {
      status: state.status,
      sessionId: state.sessionId,
      messageId: state.messageId,
      altId: state.altId,
      chunkIndex: state.chunkIndex,
      chunkCount: state.chunkCount,
      gen: state.gen,
    }
  }

  function isActiveFor(sessionId, messageId) {
    if (state.status === "idle" || state.sessionId !== sessionId) return false
    return state.messageId === messageId || (state.altId !== null && state.altId === messageId)
  }

  return { play, playFileNow, stop, snapshot, isActiveFor }
}

module.exports = { createPlayer }
