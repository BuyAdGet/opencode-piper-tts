const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { toBase64, utf8Encode } = require("./lib/codec")
const { cleanForSpeech, chunkText } = require("./lib/text")
const { createPlayer } = require("./lib/player")
const { voiceDisplayName } = require("./lib/voice-name")

module.exports = plugin.defineWindow((ctx) => {
  const { Server, Process, Store, Toast, Sessions, App, I18n, Layout } = ctx.services
  const options = ctx.options || {}

  function homeDir() {
    try {
      const d = App.PluginDataDir() || App.TempDir() || ""
      const m = String(d).match(/^(.*?)[\\/]AppData[\\/]/i)
      if (m && m[1]) return m[1]
    } catch {}
    return ""
  }
  const HOME = homeDir()

  function t(key, args) {
    try {
      return I18n.T(key, args)
    } catch {
      return key
    }
  }
  function localeId() {
    try {
      return I18n.Locale().id || "en"
    } catch {
      return "en"
    }
  }
  const piper = options.piper || (HOME ? HOME + "\\.local\\bin\\piper\\piper.exe" : "piper.exe")
  const model = options.model || (HOME ? HOME + "\\.local\\share\\piper-voices\\de_DE-thorsten-medium.onnx" : "de_DE-thorsten-medium.onnx")
  const script = options.script || (HOME ? HOME + "\\.config\\opencode\\plugins\\opencode-piper-tts\\say.ps1" : "say.ps1")
  const speed = typeof options.speed === "number" ? options.speed : 1.0
  const maxChunk = typeof options.maxChunkChars === "number" ? options.maxChunkChars : 320
  const autoStore = Store.Value("auto", options.auto !== false)
  const speechStore = Store.Value("speech", {})
  const changed = ctx.CreateSignal()

  function dirOf(p) {
    const s = String(p || "")
    const i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"))
    return i > 0 ? s.slice(0, i) : s
  }

  const SPEECH_DEFAULTS = { lengthScale: speed, noiseScale: 0.667, noiseW: 0.8, sentenceSilence: 0.2 }
  function speechSettings() {
    const raw = speechStore.Get() || {}
    const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d)
    return {
      modelPath: typeof raw.modelPath === "string" && raw.modelPath ? raw.modelPath : model,
      name: typeof raw.name === "string" ? raw.name : options.name,
      lengthScale: num(raw.lengthScale, SPEECH_DEFAULTS.lengthScale),
      noiseScale: num(raw.noiseScale, SPEECH_DEFAULTS.noiseScale),
      noiseW: num(raw.noiseW, SPEECH_DEFAULTS.noiseW),
      sentenceSilence: num(raw.sentenceSilence, SPEECH_DEFAULTS.sentenceSilence),
    }
  }
  let voiceName = voiceDisplayName(speechSettings().modelPath, speechSettings().name)
  function syncVoiceName() {
    const s = speechSettings()
    voiceName = voiceDisplayName(s.modelPath, s.name)
  }
  function updateSpeech(patch) {
    const next = Object.assign({}, speechStore.Get() || {}, patch)
    for (const k of Object.keys(next)) {
      if (next[k] === undefined || next[k] === null) delete next[k]
    }
    speechStore.Set(next)
    syncVoiceName()
    refreshUI()
  }
  function resetSpeech() {
    speechStore.Set({})
    syncVoiceName()
    refreshUI()
  }

  let lastPlayed = null
  let lastCompletedFooter = null
  const refreshHooks = []
  const autoQueue = []
  let autoPumping = false
  const spokenTextKeys = new Set()
  const spokenAutoMessages = new Set()

  function refreshUI() {
    try {
      changed.Fire()
    } catch {}
    for (const fn of refreshHooks) {
      try {
        fn()
      } catch {}
    }
    maybePumpAuto()
  }

  // Auto-Vorlesen arbeitet mit Warteschlange: jeder fertige Textblock wird gesprochen,
  // auch wenn mehrere kurz hintereinander kommen (z. B. vor Subagenten-Rückmeldungen).
  function maybePumpAuto() {
    if (autoPumping || autoQueue.length === 0) return
    if (player.snapshot().status !== "idle") return
    autoPumping = true
    task.spawn(async () => {
      try {
        while (autoQueue.length > 0) {
          if (player.snapshot().status !== "idle") break
          const item = autoQueue.shift()
          if (!item) continue
          if (!item.text || !item.text.trim()) continue
          await speakText(item.sessionId, item.messageId, item.text, item.altId)
        }
      } catch {}
      autoPumping = false
      if (autoQueue.length > 0 && player.snapshot().status === "idle") maybePumpAuto()
    })
  }

  function queueAutoSpeech(item) {
    if (!item || !item.text || !item.text.trim()) return
    autoQueue.push(item)
    maybePumpAuto()
  }

  // Synthese + Wiedergabe laufen komplett im PowerShell-Prozess (piper -> WAV -> SoundPlayer).
  // Der JS-Host sieht keine Audiodaten und keinen großen Speicher.
  // Ein Task pro Aufruf: -TextB64 (synthetisieren + abspielen), -OutFile (nur synthetisieren),
  // -PlayFile (vorbereitete WAV abspielen und löschen).
  function runSay(extraArgs) {
    let handle = null
    let cancelled = false
    const promise = new Promise((resolve, reject) => {
      const sp = speechSettings()
      const args = [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-Piper",
        piper,
        "-Model",
        sp.modelPath,
        "-Speed",
        String(sp.lengthScale),
        "-NoiseScale",
        String(sp.noiseScale),
        "-NoiseW",
        String(sp.noiseW),
        "-SentenceSilence",
        String(sp.sentenceSilence),
        ...extraArgs,
      ]
      try {
        handle = Process.Spawn({ program: "powershell.exe", args, timeout: 300 })
      } catch (err) {
        reject(err)
        return
      }
      const errParts = []
      handle.Output.Connect((stream, chunk) => {
        try {
          if (stream !== "stdout" && errParts.length < 100) errParts.push(chunk)
        } catch {}
      })
      handle.Exited.Connect((exit) => {
        try {
          if (cancelled) {
            resolve(false)
            return
          }
          if (exit.error) {
            reject(new Error(exit.error))
            return
          }
          if (exit.timedOut) {
            reject(new Error(t("err.timeout")))
            return
          }
          if (exit.code !== 0) {
            reject(new Error(errParts.join("").trim() || t("err.piperExit", { code: exit.code })))
            return
          }
          resolve(true)
        } catch (e) {
          reject(e)
        }
      })
    })
    promise.catch(() => {})
    return {
      promise,
      cancel() {
        cancelled = true
        if (handle) {
          try {
            handle.Kill()
          } catch {}
        }
      },
    }
  }

  function speechTempDir() {
    try {
      const d = App.TempDir()
      if (d) return d
    } catch {}
    return HOME ? HOME + "\\AppData\\Local\\Temp\\opencode" : "opencode"
  }
  let tempCounter = 0

  const player = createPlayer({
    synthAndPlay: (text) => runSay(["-TextB64", toBase64(utf8Encode(text))]),
    synthFile: (text, path) => runSay(["-TextB64", toBase64(utf8Encode(text)), "-OutFile", path]),
    playFile: (path) => runSay(["-PlayFile", path]),
    tempPath: (index) => speechTempDir() + "\\piper-voice-" + Date.now() + "-" + ++tempCounter + "-" + index + ".wav",
    toast: { error: (title, msg) => Toast.Error(title, msg) },
    onChange: () => refreshUI(),
  })

  // ---- Serverdaten ----
  function textFromMessage(msg) {
    if (!msg) return ""
    return (msg.content || [])
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n")
  }

  async function messageText(sessionId, messageId) {
    if (!sessionId || !messageId) return { text: "", detail: "messageId fehlt" }
    const res = await Server.RequestAsync(
      "GET",
      "/api/session/" + encodeURIComponent(sessionId) + "/message/" + encodeURIComponent(messageId),
    )
    if (res.ok && res.json && res.json.data) {
      const text = textFromMessage(res.json.data)
      if (text.trim()) return { text, detail: "" }
    }
    try {
      const list = await Server.RequestAsync(
        "GET",
        "/api/session/" + encodeURIComponent(sessionId) + "/message?type=assistant&order=desc&limit=30",
      )
      if (list.ok && list.json && Array.isArray(list.json.data)) {
        const hit = list.json.data.find((m) => m && m.id === messageId)
        const text = textFromMessage(hit)
        if (text.trim()) return { text, detail: "" }
      }
    } catch {}
    return {
      text: "",
      detail: "GET " + res.status + (res.error ? " " + res.error : "") + ", id " + String(messageId).slice(0, 16),
    }
  }

  async function lastAssistantMessage(sessionId) {
    const res = await Server.RequestAsync(
      "GET",
      "/api/session/" + encodeURIComponent(sessionId) + "/message?type=assistant&order=desc&limit=3",
    )
    if (!res.ok || !res.json) return null
    const list = res.json.data || []
    for (const msg of list) {
      if (!msg || msg.type !== "assistant") continue
      const text = textFromMessage(msg)
      if (text.trim()) return { messageId: msg.id, text }
    }
    return null
  }

  // ---- Aktionen ----
  async function speakText(sessionId, messageId, text, altId) {
    const chunks = chunkText(cleanForSpeech(text), maxChunk)
    if (!chunks.length) {
      Toast.Info(voiceName, t("toast.noAnswer"))
      return
    }
    lastPlayed = { sessionId, messageId, altId: altId || null }
    await player.play({ sessionId, messageId, altId, chunks })
  }

  async function playMessage(sessionId, messageId) {
    try {
      const routed = Sessions.Routed()
      const sid = sessionId || (routed ? routed.id : "")
      if (!sid) {
        Toast.Info(voiceName, t("toast.noSession"))
        return
      }
      if (messageId && player.isActiveFor(sid, messageId)) {
        player.stop()
        return
      }
      autoQueue.length = 0
      const r = await messageText(sid, messageId)
      if (r.text && r.text.trim()) {
        await speakText(sid, messageId, r.text)
        return
      }
      const msg = await lastAssistantMessage(sid)
      if (msg) {
        // Wichtig für die Buttonzeile: als messageId die ID des geklickten Blocks behalten,
        // die API-ID als altId, damit der Footer seinen aktiven Zustand (Stopp) erkennt.
        await speakText(sid, messageId || msg.messageId, msg.text, msg.messageId)
        return
      }
      Toast.Info(voiceName, t("toast.noAnswerDetail", { detail: r.detail || "" }))
    } catch (err) {
      Toast.Error(t("app.errorTitle", { name: voiceName }), String((err && err.message) || err))
    }
  }

  async function replayLast() {
    try {
      const session = Sessions.Routed()
      if (!session) {
        Toast.Info(voiceName, t("toast.noSession"))
        return
      }
      autoQueue.length = 0
      const msg = await lastAssistantMessage(session.id)
      if (!msg) {
        Toast.Info(voiceName, t("toast.noAnswer"))
        return
      }
      const uiMid =
        lastCompletedFooter && lastCompletedFooter.sessionId === session.id ? lastCompletedFooter.messageId : null
      await speakText(session.id, msg.messageId, msg.text, uiMid)
    } catch (err) {
      Toast.Error(t("app.errorTitle", { name: voiceName }), String((err && err.message) || err))
    }
  }

  function stopPlayback() {
    autoQueue.length = 0
    player.stop()
  }

  // ---- Aus Zwischenablage vorlesen (PROVISORIUM) ----
  // Die GUI-Plugin-API liefert im session.message-Kontext keinen markierten Text (nur die
  // ganze Nachricht). Ein simuliertes Strg+C per SendKeys hat sich als unzuverlässig
  // erwiesen (Fokus/Auswahl geht beim Menü-Klick verloren). Deshalb gilt: Nutzer markiert
  // und kopiert selbst mit Strg+C, danach liest das Plugin die Zwischenablage per
  // PowerShell "Get-Clipboard -Raw".
  // Bei einer API-Revision prüfen, ob es context.selection, eine Selection-API oder
  // System.ClipboardTextAsync gibt -> dann direkt nutzen.
  function readClipboardText() {
    return new Promise((resolve) => {
      let handle = null
      try {
        handle = Process.Spawn({
          program: "powershell.exe",
          args: ["-NoProfile", "-NonInteractive", "-Sta", "-Command", "Get-Clipboard -Raw -ErrorAction SilentlyContinue"],
          timeout: 10,
        })
      } catch {
        resolve("")
        return
      }
      const parts = []
      let done = false
      const finish = (text) => {
        if (done) return
        done = true
        resolve(text)
      }
      handle.Output.Connect((stream, chunk) => {
        try {
          if (stream === "stdout" && parts.length < 500) parts.push(chunk)
        } catch {}
      })
      handle.Exited.Connect(() => {
        finish(parts.join(""))
      })
    })
  }

  async function speakClipboard() {
    try {
      const text = (await readClipboardText()).replace(/\r\n/g, "\n").trim()
      if (!text) {
        Toast.Info(voiceName, t("toast.clipboardEmpty"))
        return
      }
      autoQueue.length = 0
      const routed = Sessions.Routed()
      const sid = routed ? routed.id : "clipboard"
      const uiMid = lastCompletedFooter && lastCompletedFooter.sessionId === sid ? lastCompletedFooter.messageId : null
      await speakText(sid, "clipboard", text, uiMid)
    } catch (err) {
      Toast.Error(t("app.errorTitle", { name: voiceName }), String((err && err.message) || err))
    }
  }

  function toggleAuto() {
    const next = !(autoStore.Get() !== false)
    autoStore.Set(next)
    if (!next) {
      autoQueue.length = 0
      player.stop()
    }
    Toast.Info(voiceName, next ? t("toast.autoOn") : t("toast.autoOff"))
    refreshUI()
  }

  // ---- Auto-Modus ----
  // Texts, die während des Streams als vollständiger Block fertig werden (auch mitten im Turn,
  // z. B. vor einem Subagenten-Aufruf), sofort einreihen.
  Server.OnEvent("session.text.ended").Connect((event) => {
    try {
      if (autoStore.Get() === false) return
      const d = event && event.data
      if (!d || !d.sessionID || !d.assistantMessageID) return
      if (typeof d.text !== "string" || !d.text.trim()) return
      const id = d.sessionID
      const session = Sessions.Get(id)
      if (session && session.parentId) return
      const routed = Sessions.Routed()
      if (routed && routed.id !== id) return
      const key = id + ":" + d.assistantMessageID + ":" + (d.ordinal == null ? "0" : d.ordinal)
      if (spokenTextKeys.has(key)) return
      spokenTextKeys.add(key)
      spokenAutoMessages.add(d.assistantMessageID)
      const uiMid = lastCompletedFooter && lastCompletedFooter.sessionId === id ? lastCompletedFooter.messageId : null
      queueAutoSpeech({ sessionId: id, messageId: d.assistantMessageID, text: d.text, altId: uiMid })
    } catch {}
  })

  // Fallback: falls ein Turn keinen text.ended geliefert hat, am Turn-Ende die letzte Antwort sprechen
  // (nur wenn sie nicht schon über text.ended gesprochen wurde).
  Server.OnEvent("session.execution.succeeded").Connect((event) => {
    try {
      if (autoStore.Get() === false) return
      const id = event && event.data && event.data.sessionID
      if (!id) return
      const session = Sessions.Get(id)
      if (session && session.parentId) return
      const routed = Sessions.Routed()
      if (routed && routed.id !== id) return
      task.spawn(async () => {
        try {
          let msg = null
          for (let attempt = 0; attempt < 4 && !msg; attempt++) {
            await task.wait(attempt === 0 ? 0.3 : 0.5)
            msg = await lastAssistantMessage(id)
          }
          if (msg && !spokenAutoMessages.has(msg.messageId)) {
            spokenAutoMessages.add(msg.messageId)
            const uiMid =
              lastCompletedFooter && lastCompletedFooter.sessionId === id ? lastCompletedFooter.messageId : null
            queueAutoSpeech({ sessionId: id, messageId: msg.messageId, text: msg.text, altId: uiMid })
          }
        } catch (err) {
          Toast.Error(t("app.errorTitle", { name: voiceName }), String((err && err.message) || err))
        }
      })
    } catch {}
  })

  // ---- Frage-Dialoge (question-Tool mit Auswahloptionen) vorlesen ----
  const spokenQuestionIds = new Set()
  let pendingQuestion = null // { sessionId, toolId, messageId, text }
  let lastQuestion = null // { sessionId, messageId, text }

  function replayQuestion() {
    const q = pendingQuestion || lastQuestion
    if (!q) {
      Toast.Info(voiceName, t("toast.noQuestion"))
      return
    }
    void speakText(q.sessionId, q.messageId, q.text)
  }

  function maybeSpeakQuestion(event) {
    try {
      const d = event && event.data
      if (!d || !d.input || !Array.isArray(d.input.questions) || d.input.questions.length === 0) return
      const key = d.id ? String(d.id) : ""
      if (key && spokenQuestionIds.has(key)) return
      if (key) spokenQuestionIds.add(key)
      const id = d.sessionID
      if (!id) return
      const session = Sessions.Get(id)
      if (session && session.parentId) return
      const routed = Sessions.Routed()
      if (routed && routed.id !== id) return
      const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => t("number." + n))
      const lines = []
      for (const q of d.input.questions) {
        const head = q.header ? String(q.header).trim() + ": " : ""
        lines.push(head + String(q.question || "").trim())
        const opts = Array.isArray(q.options) ? q.options : []
        if (opts.length) {
          const parts = opts.map((o, i) => (numbers[i] ? numbers[i] + ": " : "") + String(o.label || "").trim())
          lines.push(t("question.optionsPrefix") + parts.join(". ") + ".")
        }
      }
      const text = lines.join("\n")
      if (!text.trim()) return
      const messageId = d.assistantMessageID || id
      pendingQuestion = { sessionId: id, toolId: key, messageId, text }
      lastQuestion = { sessionId: id, messageId, text }
      refreshUI()
      if (autoStore.Get() === false) return
      const uiMid = lastCompletedFooter && lastCompletedFooter.sessionId === id ? lastCompletedFooter.messageId : null
      void speakText(id, messageId, text, uiMid)
    } catch {}
  }
  Server.OnEvent("session.tool.called").Connect(maybeSpeakQuestion)

  function clearPendingQuestion(event) {
    try {
      const d = event && event.data
      const id = d && d.id ? String(d.id) : ""
      if (pendingQuestion && id && pendingQuestion.toolId === id) {
        pendingQuestion = null
        refreshUI()
      }
    } catch {}
  }
  Server.OnEvent("session.tool.success").Connect(clearPendingQuestion)
  Server.OnEvent("session.tool.failed").Connect(clearPendingQuestion)

  Server.OnEvent("session.execution.failed").Connect((event) => {
    try {
      const st = player.snapshot()
      const id = event && event.data && event.data.sessionID
      if (st.status !== "idle" && id && st.sessionId === id) player.stop()
    } catch {}
  })
  Server.OnEvent("session.execution.interrupted").Connect((event) => {
    try {
      const st = player.snapshot()
      const id = event && event.data && event.data.sessionID
      if (st.status !== "idle" && id && st.sessionId === id) player.stop()
    } catch {}
  })

  // ---- UI: Aktionszeile unter jedem Assistant-Turn ----
  function button(text, icon, help, onPress) {
    return ui.button({ size: "small", variant: "ghost-muted", text, icon, help, onPress })
  }

  function buildActions(props) {
    try {
      const st = player.snapshot()
      const active =
        player.isActiveFor(props.sessionId, props.messageId) ||
        (st.status !== "idle" &&
          st.sessionId === props.sessionId &&
          lastCompletedFooter !== null &&
          lastCompletedFooter.sessionId === props.sessionId &&
          lastCompletedFooter.messageId === props.messageId)
      const sid = props.sessionId
      const mid = props.messageId
      const items = []
      if (active) {
        items.push(ui.text(t("footer.speaking", { name: voiceName }), { size: 12, color: "text-weak" }))
        items.push(button(t("footer.stop"), "circle-x", t("footer.stopHelp"), () => stopPlayback()))
      } else {
        const again =
          lastPlayed &&
          lastPlayed.sessionId === sid &&
          (lastPlayed.messageId === mid || (lastPlayed.altId && lastPlayed.altId === mid))
        items.push(
          again
            ? button(t("footer.again"), "outline-rotate-clockwise", t("footer.againHelp"), () => { void playMessage(sid, mid) })
            : button(t("footer.read"), "outline-audio", t("footer.readHelp", { name: voiceName }), () => { void playMessage(sid, mid) }),
        )
      }
      return ui.row({ gap: 4, align: "center", mt: 4 }, items)
    } catch {
      return null
    }
  }

  const slotHandle = ctx.AddSlot({
    id: "message-actions",
    at: "session.message.footer",
    order: 10,
    render: (view, props) => {
      try {
        if (props.completed !== false && props.sessionId && props.messageId) {
          lastCompletedFooter = { sessionId: props.sessionId, messageId: props.messageId }
        }
        return view.Memo(
          "voice-actions:" + props.messageId,
          `${changed.Version()}|${localeId()}|${props.messageId}|${props.completed}`,
          () => buildActions(props),
        )
      } catch {
        return null
      }
    },
  })
  if (slotHandle && typeof slotHandle.Refresh === "function") {
    refreshHooks.push(() => slotHandle.Refresh())
  }

  // ---- Kontextmenü am Block ----
  ctx.AddMenuItem({
    menu: "session.message",
    id: "speak",
    title: t("menu.speak", { name: voiceName }),
    order: 20,
    icon: "outline-audio",
    when: (_id, context) => !!context && context.role === "assistant" && !!context.text && context.text.trim().length > 0,
    run: (messageId, context) => {
      if (!context) return
      if (context.text && context.text.trim()) {
        autoQueue.length = 0
        void speakText(context.sessionId, messageId, context.text)
        return
      }
      void playMessage(context.sessionId, messageId)
    },
  })
  ctx.AddMenuItem({
    menu: "session.message",
    id: "stop",
    title: t("menu.stop"),
    order: 21,
    icon: "circle-x",
    enabled: () => player.snapshot().status !== "idle",
    run: () => stopPlayback(),
  })
  ctx.AddMenuItem({
    menu: "session.message",
    id: "speak-selection",
    title: t("menu.clipboard"),
    order: 22,
    icon: "outline-copy",
    run: () => {
      void speakClipboard(350)
    },
  })

  // ---- Composer-Pill: Klick schaltet zwischen Auto und Manuell um ----
  const pillHandle = ctx.AddComposerPill({
    id: "speech",
    order: 5,
    run: () => {
      if (player.snapshot().status !== "idle") {
        stopPlayback()
        return
      }
      const routed = Sessions.Routed()
      if (pendingQuestion && (!routed || pendingQuestion.sessionId === routed.id)) {
        replayQuestion()
        return
      }
      toggleAuto()
    },
    show: () => {
      try {
        const st = player.snapshot()
        const auto = autoStore.Get() !== false
        const speaking = st.status !== "idle"
        const routed = Sessions.Routed()
        const questionOpen = !!pendingQuestion && (!routed || pendingQuestion.sessionId === routed.id)
        return {
          label: speaking
            ? t("pill.stopp", { name: voiceName })
            : questionOpen
              ? t("pill.question", { name: voiceName })
              : auto
                ? t("pill.auto", { name: voiceName })
                : t("pill.manual", { name: voiceName }),
          icon: "speech-bubble",
          tone: speaking ? "accent" : !questionOpen && auto ? "success" : undefined,
          title: speaking
            ? t("pill.titleStopp", { name: voiceName })
            : questionOpen
              ? t("pill.titleQuestion")
              : auto
                ? t("pill.titleAuto", { name: voiceName })
                : t("pill.titleManual", { name: voiceName }),
        }
      } catch {
        return null
      }
    },
  })
  if (pillHandle && typeof pillHandle.Refresh === "function") {
    refreshHooks.push(() => pillHandle.Refresh())
  }

  // ---- Kommandos (Palette + Slash) ----
  ctx.AddCommand({
    id: "replay",
    title: t("cmd.replay", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice" },
    run: () => {
      void replayLast()
    },
  })
  ctx.AddCommand({
    id: "stop",
    title: t("cmd.stop", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice-stop" },
    run: () => stopPlayback(),
  })
  ctx.AddCommand({
    id: "toggle-auto",
    title: t("cmd.auto", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice-auto" },
    run: () => toggleAuto(),
  })
  ctx.AddCommand({
    id: "question",
    title: t("cmd.question", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice-question" },
    run: () => replayQuestion(),
  })
  ctx.AddCommand({
    id: "clipboard",
    title: t("cmd.clipboard", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice-clip" },
    run: () => {
      void speakClipboard(150)
    },
  })

  // ---- Stimmenverwaltung & Einstellungen (Settings-Seite) ----
  const voicesDir = options.voicesDir || dirOf(model)
  const voicesScript = dirOf(script) + "\\voices.ps1"
  function dataDir() {
    try {
      const d = App.PluginDataDir()
      if (d) return d
    } catch {}
    return dirOf(script)
  }
  const catalogCache = dataDir() + "\\piper-voices-catalog.json"
  let installedVoices = []
  let installedError = ""
  let catalog = null
  let catalogError = ""
  let catalogBusy = false
  let installBusy = ""
  let previewBusy = ""
  let catalogLang = "de_DE"
  const catalogFilterEditor = ctx.CreateEditor("de_DE")
  try {
    catalogFilterEditor.Changed.Connect((text) => {
      const val = String(text || "").trim()
      if (val !== catalogLang) {
        catalogLang = val
        refreshUI()
      }
    })
  } catch {}

  function runVoicesPs(extraArgs, timeoutSec) {
    return new Promise((resolve) => {
      let handle = null
      let done = false
      const finish = (r) => {
        if (done) return
        done = true
        resolve(r)
      }
      try {
        handle = Process.Spawn({
          program: "powershell.exe",
          args: [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            voicesScript,
            ...extraArgs,
          ],
          timeout: timeoutSec || 120,
        })
      } catch (err) {
        finish({ code: -1, out: "", err: String((err && err.message) || err) })
        return
      }
      const outParts = []
      const errParts = []
      handle.Output.Connect((stream, chunk) => {
        try {
          if (stream === "stdout") {
            if (outParts.length < 4000) outParts.push(chunk)
          } else if (errParts.length < 200) {
            errParts.push(chunk)
          }
        } catch {}
      })
      handle.Exited.Connect((e) => {
        finish({
          code: e && typeof e.code === "number" ? e.code : -1,
          out: outParts.join("").replace(/[\r\n]+/g, ""),
          err: errParts.join("").trim() || (e && e.error) || "",
        })
      })
    })
  }

  async function refreshInstalled() {
    const r = await runVoicesPs(["-Mode", "list", "-VoicesDir", voicesDir], 30)
    if (r.code === 0) {
      try {
        let list = JSON.parse(r.out)
        if (!Array.isArray(list)) list = list ? [list] : []
        installedVoices = list
        installedError = ""
      } catch (e) {
        installedError = t("settings.scanErrorList")
      }
    } else {
      installedError = r.err || t("settings.scanErrorDir")
    }
    refreshUI()
  }

  async function loadCatalog(force) {
    if (catalogBusy) return
    catalogBusy = true
    refreshUI()
    const args = ["-Mode", "catalog", "-CacheFile", catalogCache]
    if (force) args.push("-Force")
    const r = await runVoicesPs(args, 90)
    if (r.code === 0) {
      try {
        const raw = JSON.parse(r.out)
        const base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
        const list = []
        for (const id of Object.keys(raw)) {
          const e = raw[id]
          if (!e || !e.files) continue
          const modelPath = Object.keys(e.files).find((p) => p.endsWith(".onnx"))
          const cfgPath = Object.keys(e.files).find((p) => p.endsWith(".onnx.json"))
          if (!modelPath || !cfgPath) continue
          const langCode = (e.language && e.language.code) || id.split("-")[0]
          const quality = e.quality || ""
          const label = voiceDisplayName(id + ".onnx") + (quality ? " (" + quality + ")" : "")
          list.push({
            id,
            label,
            language: langCode,
            languageName:
              (e.language && (e.language.name_english || e.language.name_native)) || langCode,
            quality,
            speakers: e.num_speakers || 1,
            size: (e.files[modelPath] && e.files[modelPath].size_bytes) || 0,
            modelUrl: base + modelPath,
            configUrl: base + cfgPath,
            sampleUrl:
              "https://huggingface.co/datasets/fox3000foxy/piper-samples/resolve/main/rhasspy--piper-voices__" +
              modelPath.replace(/\.onnx$/i, "").replace(/\//g, "_") +
              "__sp0__0.wav",
          })
        }
        list.sort((a, b) => a.language.localeCompare(b.language) || a.label.localeCompare(b.label))
        catalog = list
        catalogError = ""
        if (catalogLang && !catalog.some((v) => v.language === catalogLang)) {
          const de = catalog.find((v) => v.language === "de_DE") || catalog.find((v) => v.language.startsWith("de_"))
          if (de) {
            catalogLang = de.language
            try {
              catalogFilterEditor.SetText(catalogLang)
            } catch {}
          }
        }
      } catch (e) {
        catalogError = t("settings.catalog.unreadable", { error: String((e && e.message) || e) })
      }
    } else {
      catalogError = r.err || t("settings.catalog.fetchFailed")
    }
    catalogBusy = false
    refreshUI()
  }

  async function installVoice(v) {
    if (installBusy) return
    installBusy = v.id
    refreshUI()
    const targetBase = voicesDir + "\\" + v.id
    const r = await runVoicesPs(
      ["-Mode", "install", "-ModelUrl", v.modelUrl, "-ConfigUrl", v.configUrl, "-TargetBase", targetBase],
      700,
    )
    installBusy = ""
    if (r.code === 0) {
      Toast.Success(voiceName, t("toast.voiceInstalled", { voice: v.label }))
      await refreshInstalled()
    } else {
      Toast.Error(t("app.errorTitle", { name: voiceName }), r.err || t("toast.installFailed"))
      refreshUI()
    }
  }

  // Vorschau: kleines Beispiel-WAV (piperhub-Samples auf Hugging Face) laden und abspielen,
  // ohne das Modell herunterzuladen. WAV wird im Plugin-Datenordner gecacht.
  async function previewVoice(v) {
    if (previewBusy || installBusy) return
    previewBusy = v.id
    refreshUI()
    let ok = false
    try {
      const dir = dataDir() + "\\samples"
      const file = dir + "\\" + v.id.replace(/[^A-Za-z0-9_.-]/g, "_") + ".wav"
      const r = await runVoicesPs(["-Mode", "sample", "-SampleUrl", v.sampleUrl, "-TargetFile", file], 60)
      if (r.code === 0) ok = true
      else Toast.Info(voiceName, t("settings.catalog.noPreview"))
    } finally {
      previewBusy = ""
      refreshUI()
    }
    if (!ok) return
    try {
      autoQueue.length = 0
      const routed = Sessions.Routed()
      const sid = routed ? routed.id : "preview"
      const file2 = dataDir() + "\\samples\\" + v.id.replace(/[^A-Za-z0-9_.-]/g, "_") + ".wav"
      await player.playFileNow({ sessionId: sid, messageId: "preview:" + v.id, path: file2 })
    } catch {}
  }

  function buildSettingsPage() {
    try {
      const sp = speechSettings()
      const installedPaths = installedVoices.map((v) => v.path)
      const fmtX = (v) => v.toFixed(2).replace(/0$/, "") + "×" + (v === SPEECH_DEFAULTS.lengthScale ? t("settings.params.defaultInParens") : "")
      const sections = []

      const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v * 1000) / 1000))
      const stepper = (id, title, desc, value, min, max, step, fmt, setter) =>
        ui.settingsRow(
          { id, title, description: desc },
          ui.row({ gap: 6, align: "center" }, [
            ui.button({
              text: "−",
              size: "small",
              variant: "ghost",
              help: t("settings.params.decrease"),
              onPress: () => setter(clamp(value - step, min, max)),
            }),
            ui.text(fmt(value), { size: 12, tabular: true, w: 90, textAlign: "center" }),
            ui.button({
              text: "+",
              size: "small",
              variant: "ghost",
              help: t("settings.params.increase"),
              onPress: () => setter(clamp(value + step, min, max)),
            }),
          ]),
        )

      sections.push(
        ui.settingsList({ title: t("settings.section.status") }, [
          ui.settingsRow({ id: "speech-status-voice", title: t("settings.voice.title"), description: sp.modelPath }, ui.text(voiceName)),
          ui.settingsRow({ id: "speech-status-piper", title: t("settings.status.piper.title"), description: voicesDir }, ui.text(piper, { size: 11, color: "text-weak" })),
        ]),
      )

      // Installierte Stimmen als Zeilen (kein Dropdown-Popup)
      const installedRows = installedVoices.map((v) => {
        const active = v.path === sp.modelPath
        const meta = (v.size ? (v.size / 1048576).toFixed(0) + " MB" : "") + (v.language ? " · " + v.language : "")
        return ui.settingsRow(
          {
            id: "speech-installed-" + v.base,
            title: v.label + (v.quality ? " (" + v.quality + ")" : ""),
            description: meta,
          },
          active
            ? ui.text(t("settings.voice.active"), { size: 12, color: "text-weak" })
            : ui.button({
                text: t("settings.voice.choose"),
                size: "small",
                variant: "ghost",
                onPress: () => {
                  updateSpeech({ modelPath: v.path })
                  Toast.Info(voiceName, t("toast.activeVoice", { name: voiceName }))
                },
              }),
        )
      })
      if (!installedPaths.includes(sp.modelPath)) {
        installedRows.unshift(
          ui.settingsRow(
            { id: "speech-installed-current", title: voiceName, description: sp.modelPath },
            ui.text(t("settings.voice.active"), { size: 12, color: "text-weak" }),
          ),
        )
      }
      sections.push(
        ui.settingsList({ title: t("settings.section.installed") }, [
          ...installedRows,
          ui.settingsRow(
            { id: "speech-voices-refresh", title: t("settings.refresh.title"), description: installedError || voicesDir },
            ui.button({ text: t("settings.refresh.button"), size: "small", variant: "ghost", onPress: () => { void refreshInstalled() } }),
          ),
        ]),
      )

      // Katalog
      const installedIds = new Set(installedVoices.map((v) => v.base))
      if (!catalog) {
        sections.push(
          ui.settingsList({ title: t("settings.catalog.title") }, [
            ui.settingsRow(
              { id: "speech-catalog-load", title: catalogBusy ? t("settings.catalog.loading") : t("settings.catalog.notLoaded"), description: catalogError || t("settings.catalog.desc") },
              ui.button({ text: catalogBusy ? t("settings.catalog.loadingShort") : t("settings.catalog.load"), size: "small", variant: "ghost", disabled: catalogBusy, onPress: () => { void loadCatalog(true) } }),
            ),
          ]),
        )
      } else {
        const filterText = String((catalogFilterEditor && catalogFilterEditor.Text()) || catalogLang || "").trim()
        const fl = filterText.toLowerCase()
        const avail = catalog.filter(
          (v) =>
            (!fl ||
              v.language.toLowerCase().includes(fl) ||
              String(v.languageName || "").toLowerCase().includes(fl)) &&
            !installedIds.has(v.id),
        )
        const catRows = [
          ui.settingsRow(
            { id: "speech-catalog-lang", title: t("settings.catalog.language"), description: t("settings.catalog.count", { count: catalog.length }) },
            ui.row({ gap: 8, align: "center" }, [
              ui.field({
                editor: catalogFilterEditor,
                placeholder: t("settings.catalog.filterPlaceholder"),
                size: "small",
                w: 130,
              }),
              ui.button({ text: catalogBusy ? t("settings.catalog.loadingShort") : t("settings.catalog.refresh"), size: "small", variant: "ghost", disabled: catalogBusy, onPress: () => { void loadCatalog(true) } }),
            ]),
          ),
        ]
        if (avail.length === 0) {
          catRows.push(ui.settingsRow({ id: "speech-catalog-empty", title: t("settings.catalog.allInstalled") }))
        } else {
          for (const v of avail.slice(0, 40)) {
            catRows.push(
              ui.settingsRow(
                {
                  id: "speech-catalog-" + v.id,
                  title: v.label,
                  description: v.speakers > 1 ? t("settings.catalog.voiceMeta", { mb: (v.size / 1048576).toFixed(0), speakers: v.speakers }) : t("settings.catalog.voiceMetaOne", { mb: (v.size / 1048576).toFixed(0) }),
                },
                ui.row({ gap: 6, align: "center" }, [
                  ui.button({
                    text: previewBusy === v.id ? t("settings.catalog.previewLoading") : t("settings.catalog.preview"),
                    icon: "outline-audio",
                    size: "small",
                    variant: "ghost",
                    disabled: !!previewBusy || !!installBusy,
                    onPress: () => {
                      void previewVoice(v)
                    },
                  }),
                  ui.button({
                    text: installBusy === v.id ? t("settings.catalog.installing") : t("settings.catalog.install"),
                    size: "small",
                    variant: "ghost",
                    disabled: !!installBusy || !!previewBusy,
                    onPress: () => {
                      void installVoice(v)
                    },
                  }),
                ]),
              ),
            )
          }
        }
        sections.push(
          ui.settingsList(
            { title: t("settings.catalog.availableTitle", { lang: filterText || t("settings.catalog.allLanguages") }) },
            catRows,
          ),
        )
      }

      sections.push(
        ui.settingsList({ title: t("settings.params.title") }, [
          stepper(
            "speech-tempo",
            t("settings.params.tempo"),
            t("settings.params.tempoDesc"),
            sp.lengthScale,
            0.6,
            1.5,
            0.1,
            fmtX,
            (v) => updateSpeech({ lengthScale: v }),
          ),
          stepper(
            "speech-noise",
            t("settings.params.noise"),
            t("settings.params.noiseDesc"),
            sp.noiseScale,
            0.2,
            1.0,
            0.1,
            (v) => String(v),
            (v) => updateSpeech({ noiseScale: v }),
          ),
          stepper(
            "speech-noisew",
            t("settings.params.noiseW"),
            t("settings.params.noiseWDesc"),
            sp.noiseW,
            0.4,
            1.2,
            0.1,
            (v) => String(v),
            (v) => updateSpeech({ noiseW: v }),
          ),
          stepper(
            "speech-silence",
            t("settings.params.silence"),
            t("settings.params.silenceDesc"),
            sp.sentenceSilence,
            0,
            1.0,
            0.1,
            (v) => String(v),
            (v) => updateSpeech({ sentenceSilence: v }),
          ),
          ui.settingsRow(
            { id: "speech-test", title: t("settings.test.title"), description: t("settings.test.desc") },
            ui.row({ gap: 8, align: "center" }, [
              ui.button({
                text: t("settings.test.button"),
                size: "small",
                variant: "ghost",
                onPress: () => {
                  autoQueue.length = 0
                  const routed = Sessions.Routed()
                  const sid = routed ? routed.id : "test"
                  void speakText(sid, "test", t("settings.test.text", { name: voiceName }))
                },
              }),
              ui.button({
                text: t("settings.reset.button"),
                size: "small",
                variant: "ghost",
                onPress: () => {
                  resetSpeech()
                  Toast.Info(voiceName, t("toast.settingsReset"))
                },
              }),
            ]),
          ),
        ]),
      )

      return ui.col({ gap: 12, pad: 16, w: "full", scrollY: true }, [
        ui.text(t("settings.heading"), { size: 18, weight: "semibold" }),
        ui.text(t("settings.subtitle"), { size: 12, color: "text-weak" }),
        ...sections,
      ])
    } catch (err) {
      return ui.text(t("settings.errorPage", { error: String((err && err.message) || err) }), { color: "text-weak" })
    }
  }

  const settingsHandle = ctx.AddSettingsPage({
    id: "speech",
    title: t("panel.title"),
    description: t("panel.description"),
    icon: "outline-audio",
    render: (view) => {
      try {
        return view.Memo(
          "speech-settings",
          `${changed.Version()}|${localeId()}|${catalogBusy ? 1 : 0}|${installBusy}|${previewBusy}|${catalogLang}|${installedVoices.length}|${catalog ? catalog.length : 0}`,
          () => buildSettingsPage(),
        )
      } catch {
        return null
      }
    },
  })

  // ---- Zahnrad-Pill rechts neben dem Modus-Pill: öffnet die Einstellungsseite ----
  try {
    ctx.AddComposerPill({
      id: "speech-settings",
      order: 6,
      run: () => {
        try {
          Layout.OpenSettings("speech")
        } catch {}
      },
      show: () => {
        try {
          return {
            label: "⚙",
            title: t("pill.settingsTitle"),
          }
        } catch {
          return null
        }
      },
    })
  } catch {}

  // ---- Side-Panel + Befehle zum Öffnen der Oberfläche ----
  const panelHandle = ctx.AddPanel({
    id: "speech",
    title: t("panel.title"),
    description: t("panel.description"),
    icon: "outline-audio",
    render: (view) => {
      try {
        return view.Memo(
          "speech-panel",
          `${changed.Version()}|${localeId()}|${catalogBusy ? 1 : 0}|${installBusy}|${previewBusy}|${catalogLang}|${installedVoices.length}|${catalog ? catalog.length : 0}`,
          () => buildSettingsPage(),
        )
      } catch {
        return null
      }
    },
  })

  ctx.AddCommand({
    id: "settings",
    title: t("cmd.settings", { name: voiceName }),
    group: "Voice",
    slash: { name: "voice-settings" },
    run: () => {
      try {
        Layout.OpenPanel("speech")
      } catch {}
    },
  })
  ctx.AddCommand({
    id: "settings-page",
    title: t("cmd.settingsPage", { name: voiceName }),
    group: "Voice",
    run: () => {
      try {
        Layout.OpenSettings("speech")
      } catch {}
    },
  })

  // ---- Start-Sweep: liegengebliebene Temp-WAVs (älter als 1 h) löschen ----
  try {
    Process.Spawn({
      program: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-ChildItem -LiteralPath @($env:TEMP, '" +
          speechTempDir().replace(/'/g, "''") +
          "') -Filter 'piper-voice-*.wav' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddHours(-1) } | Remove-Item -Force -ErrorAction SilentlyContinue",
      ],
      timeout: 15,
    })
  } catch {}

  // ---- Abhängigkeiten (Piper + Stimme) automatisch installieren ----
  let setupRunning = false
  function checkDepsReady() {
    return new Promise((resolve) => {
      let handle = null
      try {
        const sp = speechSettings()
        const q = (s) => String(s).replace(/'/g, "''")
        const cmd =
          "if ((Test-Path -LiteralPath '" +
          q(piper) +
          "') -and (Test-Path -LiteralPath '" +
          q(sp.modelPath) +
          "')) { exit 0 } else { exit 1 }"
        handle = Process.Spawn({
          program: "powershell.exe",
          args: ["-NoProfile", "-NonInteractive", "-Command", cmd],
          timeout: 15,
        })
      } catch {
        resolve(false)
        return
      }
      let done = false
      handle.Exited.Connect((e) => {
        if (done) return
        done = true
        resolve(!!e && e.code === 0)
      })
    })
  }

  function runSetupProcess(modelPath) {
    return new Promise((resolve) => {
      let handle = null
      const setupScript = dirOf(script) + "\\setup.ps1"
      try {
        handle = Process.Spawn({
          program: "powershell.exe",
          args: [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            setupScript,
            "-Piper",
            piper,
            "-Model",
            modelPath,
          ],
          timeout: 900,
        })
      } catch (err) {
        resolve({ code: -1, err: String((err && err.message) || err) })
        return
      }
      const errParts = []
      let done = false
      const finish = (r) => {
        if (done) return
        done = true
        resolve(r)
      }
      handle.Output.Connect((stream, chunk) => {
        try {
          if (stream === "stderr" && errParts.length < 100) errParts.push(chunk)
        } catch {}
      })
      handle.Exited.Connect((e) => {
        finish({
          code: e && typeof e.code === "number" ? e.code : -1,
          err: errParts.join("").trim() || (e && e.error) || "",
        })
      })
    })
  }

  async function setupNow() {
    if (setupRunning) return
    setupRunning = true
    try {
      Toast.Info(voiceName, t("toast.setupStart"))
      const r = await runSetupProcess(speechSettings().modelPath)
      if (r.code === 0) {
        Toast.Success(voiceName, t("toast.setupDone"))
        await refreshInstalled()
      } else {
        Toast.Error(t("app.errorTitle", { name: voiceName }), r.err || t("toast.installFailed"))
      }
    } finally {
      setupRunning = false
    }
  }

  async function autoSetupCheck() {
    if (options.autoSetup === false) return
    try {
      const ready = await checkDepsReady()
      if (!ready) await setupNow()
    } catch {}
  }

  ctx.AddCommand({
    id: "setup",
    title: t("cmd.setup"),
    group: "Voice",
    slash: { name: "voice-setup" },
    run: () => {
      void setupNow()
    },
  })

  // Stimmenliste und Katalog im Hintergrund laden, fehlende Abhängigkeiten einrichten
  void refreshInstalled()
  void loadCatalog(false)
  void autoSetupCheck()
})
