DeskPanels.mountAppNav(document.getElementById("app-nav"), { current: "receiver" });

DeskPanels.mountRadio(document.getElementById("radio-host"), {
  apiBase: "",
  ownEvents: false,
  open: true,
  calibrate: true,
  onError: (message) => showError(message),
  onCalibrated: (body) => {
    if (body?.message) showError("");
    const ppmInput = document.querySelector("#radio-ppm");
    if (ppmInput && Number.isFinite(Number(body?.ppm)))
      ppmInput.value = String(Math.round(Number(body.ppm)));
    radioSignature = "";
    loadRadios().catch(() => {});
    refreshStatus();
  }
});

const promptPanel = AgentPanels.mountPrompt(document.getElementById("prompt-host"), {
  apiBase: "",
  onError: (message) => showError(message),
  foldNote: "Tell the agent what to do with the radio.",
  placeholder: "Scan 2 m and tell me what you hear.",
  emptyText: "Nothing asked yet. Try “Scan 2 m and tell me what you hear.”",
  canAsk: () => {
    if (busy && !liveAbort) {
      showError("The radio is busy. Press Stop, then send the prompt again.");
      return false;
    }
    return true;
  },
  beforeAsk: () => {
    if (!liveAbort) setBusy(true);
    showError("");
    return true;
  },
  onReply: async (reply) => {
    if (reply.antenna) {
      antennaUnit.value = "m";
      antennaLength.value = reply.antenna.lengthMeters;
      antennaOrientation.value = reply.antenna.orientation;
      if (reply.antenna.azimuthDegrees != null)
        antennaAzimuth.value = String(Math.round(reply.antenna.azimuthDegrees));
      syncAzimuth();
      antennaNote.textContent = reply.antenna.summary;
      await loadBands();
      paintFoldSummaries();
    }
    if (reply.scan) renderHits(reply.scan);
  },
  onSettled: () => {
    if (liveAbort) setBusy(true);
    else {
      setBusy(false);
      if (busyPanel?.open) busyPanel.close();
    }
    refreshStatus();
  }
});

AgentPanels.mountModel(document.getElementById("model-host"), {
  apiBase: "",
  onError: (message) => showError(message),
  onChange: () => paintFoldSummaries()
});

const band = document.querySelector("#band");
const hits = document.querySelector("#hits");
const empty = document.querySelector("#empty");
const error = document.querySelector("#error");
const statusLine = document.querySelector("#status-line");
const deviceName = document.querySelector("#device-name");
const led = document.querySelector("#led");
const busyPanel = document.querySelector("#busy-panel");
const busyTitle = document.querySelector("#busy-title");
const busyDetail = document.querySelector("#busy-detail");
const busyBar = document.querySelector("#busy-bar");
const busyPercent = document.querySelector("#busy-percent");
const busyProgress = document.querySelector("#busy-progress");
const analyzeResult = document.querySelector("#analyze-result");
const analyzeSummary = document.querySelector("#analyze-summary");
let lastScanReport = null;
let analyzeResultOpen = false;
let pendingAnalyzeReport = null;
const scanNote = document.querySelector("#scan-note");
const readout = document.querySelector("#readout");
const source = document.querySelector("#source");
const morse = document.querySelector("#morse");
const liveState = document.querySelector("#live-state");
const liveStop = document.querySelector("#live-stop");
const mhz = document.querySelector("#mhz");
const campFreq = document.querySelector("#camp-freq");
const mode = document.querySelector("#mode");

function syncTuneFrequency(text) {
  const value = text ?? mhz.value;
  mhz.value = value;
  if (campFreq) campFreq.value = value;
}

function campFrequencyHz() {
  return Number((campFreq?.value || mhz.value)) * 1e6;
}
const antennaLength = document.querySelector("#antenna-length");
const antennaUnit = document.querySelector("#antenna-unit");
const antennaOrientation = document.querySelector("#antenna-orientation");
const antennaAzimuth = document.querySelector("#antenna-azimuth");
const antennaNote = document.querySelector("#antenna-note");
const radioSelect = document.querySelector("#radio");

let busy = false;
let liveAbort = null;
let liveAudio = null;
let recording = null;
let recordingFileId = null;
let recordingStarting = false;
let transcriptSpans = [];
let listeningHz = null;
let listeningMode = "";
let liveSampleRate = 48000;
let listenToken = 0;
let switching = false;
let operatingMode = "explore";
let processorCatalog = [];
let pipelineIds = [];
let pipelineDirty = false;
let statusPipeline = [];
/** True from Listen click until live audio headers arrive (busy modal stays open). */
let liveStarting = false;
let campActivity = false;
let campPlayKey = "";
let campConnecting = false;
let campRevision = -1;
let scheduleView = null;
let editingId = null;
let liveGain = null;
/** Page playback level 0..1. Kept even when no AudioContext is open yet. */
let pageVolume01 = 0.8;
const mp3Frame = 1152;
let operatingRadio = false;
let deviceOpen = false;
let openIndex = null;
let radioSignature = "";

async function api(path, options) {
  const response = await fetch(path, options);
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(body?.error || response.statusText);
  return body;
}

function showError(message) {
  error.hidden = !message;
  error.textContent = message || "";
}

function mhzText(hz) {
  return (hz / 1e6).toFixed(6);
}

async function copyText(text, el) {
  const value = String(text || "").trim();
  if (!value)
    return;
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  if (!el)
    return;
  const previous = el.dataset.copyLabel || el.textContent;
  el.dataset.copyLabel = previous;
  el.textContent = "Copied";
  el.classList.add("copied");
  clearTimeout(el._copyTimer);
  el._copyTimer = setTimeout(() => {
    el.textContent = el.dataset.copyLabel || previous;
    el.classList.remove("copied");
  }, 900);
}

function setBusy(value) {
  busy = value;
  const live = liveAbort !== null;
  document.querySelectorAll("button").forEach((button) => {
    if (button.closest("dialog")) return;
    if (button.id === "stop" || button.id === "radio-stop" || button.id === "live-stop" || button.id === "camp-stop") return;
    if (button.id === "record" || button.id === "record-transcript"
      || button.classList.contains("row-listen") || button.classList.contains("row-analyze")
      || button.classList.contains("freq-copy")) return;
    // Prompts stay usable while live audio plays (get_transcript, questions about what you hear).
    if (button.id === "llm-send") return;
    // Map chrome is read-only UI — stay clickable while listening so you can pop out / fit / set home.
    if (button.id === "station-map-popout" || button.id === "station-map-fit" || button.id === "map-home-save") return;
    if (live && (button.id === "listen" || button.id === "camp-go" || button.id === "noaa" || button.classList.contains("channel-tune"))) return;
    button.disabled = value;
  });
  applyRadioControls();
  syncSignalButtons();
  paintCampControls();
}

function busyHeading(phase) {
  switch (phase) {
    case "scanning": return "Scanning";
    case "listening": return "Listening";
    case "inspecting": return "Inspecting";
    case "analyzing": return "Analyzing";
    case "camping": return "Camping";
    default: return phase && phase !== "idle" ? phase.charAt(0).toUpperCase() + phase.slice(1) : "Working";
  }
}

function busyBlurb(phase) {
  switch (phase) {
    case "scanning":
      return "The radio is sweeping the band for strong signals. This can take a little while on a wide band.";
    case "listening":
      if (liveStarting) {
        return "Nothing is wrong — live audio starts after the radio is ready.\n"
          + "This step can include waiting for the radio lock, classifying the signal, "
          + "looking up a repeater name, or tuning.";
      }
      return "The radio is tuned and capturing audio. Digimode text still follows UTC slots while the tones play.";
    case "inspecting":
      return "Measuring that frequency for mode, bandwidth, and strength.";
    case "analyzing":
      return "Re-capturing the signal and ranking known modulations that fit the measured envelope (±10%). Digital modes try a short decode for confirmation.";
    default:
      return "The radio is busy. Wait for this step to finish, or stop it.";
  }
}

function otherDialogOpen() {
  return [...document.querySelectorAll("dialog")].some((dialog) => dialog.open && dialog !== busyPanel);
}

function paintBusyModal(phase, message, progress) {
  if (!busyPanel) return;
  if (analyzeResultOpen) {
    if (!busyPanel.open) busyPanel.showModal();
    return;
  }
  // Live explore/camp streaming keeps phase "listening" for the whole tune —
  // show the modal for finite work, and also while live audio is still starting.
  const liveStream = liveAbort !== null && !liveStarting;
  const campWatch = operatingMode === "camp" && phase === "listening" && !liveStarting;
  const active = !!(liveStarting || (phase && phase !== "idle" && !liveStream && !campWatch));
  if (!active) {
    if (busyPanel.open) busyPanel.close();
    return;
  }

  if (busyProgress) busyProgress.hidden = false;
  if (analyzeResult) analyzeResult.hidden = true;
  busyTitle.textContent = liveStarting ? "Starting listen" : busyHeading(phase);
  const detail = (message || "").trim();
  const blurb = busyBlurb(liveStarting ? "listening" : phase);
  busyDetail.textContent = detail && detail !== phase ? `${blurb}\n\n${detail}` : blurb;
  busyDetail.style.whiteSpace = "pre-wrap";
  const pct = Math.max(0, Math.min(100, progress || 0));
  busyBar.style.width = `${pct}%`;
  busyPercent.textContent = pct > 0 ? `${pct}%` : "Starting…";

  if (!busyPanel.open && !otherDialogOpen()) {
    try { busyPanel.showModal(); } catch { /* Nested modal not supported. */ }
  }
}

function beginLiveStartup(message) {
  liveStarting = true;
  paintBusyModal("listening", message || "Opening the live stream…", 3);
}

function endLiveStartup() {
  liveStarting = false;
  if (busyPanel?.open) busyPanel.close();
}

function applyRadioControls() {
  const hasRadio = [...radioSelect.options].some((option) => !option.disabled && option.value !== "");
  const selectedIsOpen = deviceOpen && openIndex !== null && Number(radioSelect.value) === openIndex;
  document.querySelector("#radio-start").disabled = busy || selectedIsOpen || !hasRadio;
  document.querySelector("#radio-stop").disabled = !deviceOpen;
  document.querySelector("#radio-details").disabled = busy || !hasRadio;
  const calibrate = document.querySelector("#radio-calibrate");
  if (calibrate)
    calibrate.disabled = busy || !deviceOpen;
  const ppmInput = document.querySelector("#radio-ppm");
  if (ppmInput)
    ppmInput.disabled = !hasRadio || busy;
  document.querySelector("#antenna-guess").disabled = busy || !deviceOpen;
  const live = liveAbort !== null;
  document.querySelector("#scan").disabled = busy || !deviceOpen;
  document.querySelector("#listen").disabled = !deviceOpen || (busy && !live);
  document.querySelector("#camp-go").disabled = !deviceOpen || (busy && !live);
  document.querySelector("#noaa").disabled = !deviceOpen || (busy && !live);
  document.querySelectorAll(".channel-tune").forEach((button) => {
    button.disabled = !deviceOpen || (busy && !live);
  });
  document.querySelector("#stop").disabled = operatingRadio || !busy;
}

async function loadRadios() {
  const devices = await api("/api/devices");
  const signature = devices.map((device) => `${device.index}:${device.name}:${device.serial || ""}:${device.ppm ?? ""}`).join("|");
  if (signature !== radioSignature) {
    const previous = radioSelect.value;
    radioSelect.innerHTML = "";
    if (devices.length === 0) {
      const option = document.createElement("option");
      option.textContent = "No radio found";
      option.disabled = true;
      radioSelect.append(option);
    } else {
      for (const device of devices) {
        const option = document.createElement("option");
        option.value = String(device.index);
        option.textContent = device.serial ? `${device.name} · ${device.serial}` : device.name;
        radioSelect.append(option);
      }
      let preferred = "";
      try {
        const saved = await api("/api/radio/preference");
        if (saved && saved.index != null) preferred = String(saved.index);
      } catch { /* Keep the previous selection when preference is unavailable. */ }
      const keep = openIndex !== null && devices.some((device) => device.index === openIndex)
        ? String(openIndex)
        : (preferred || previous);
      if ([...radioSelect.options].some((option) => option.value === keep))
        radioSelect.value = keep;
    }
    radioSignature = signature;
  }
  const ppmInput = document.querySelector("#radio-ppm");
  if (ppmInput) {
    const selected = devices.find((device) => String(device.index) === radioSelect.value);
    if (selected && Number.isFinite(Number(selected.ppm)))
      ppmInput.value = String(Math.round(Number(selected.ppm)));
  }
  applyRadioControls();
  paintFoldSummaries();
}

async function startRadio() {
  showError("");
  operatingRadio = true;
  setBusy(true);
  try {
    await api("/api/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: Number(radioSelect.value) })
    });
    radioSignature = "";
    await loadRadios();
  } catch (ex) {
    showError(ex.message);
  } finally {
    operatingRadio = false;
    setBusy(false);
    refreshStatus();
  }
}

async function calibrateRadio() {
  showError("");
  operatingRadio = true;
  setBusy(true);
  try {
    const body = await api("/api/radio/calibrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    const ppmInput = document.querySelector("#radio-ppm");
    if (ppmInput && Number.isFinite(Number(body?.ppm)))
      ppmInput.value = String(Math.round(Number(body.ppm)));
    radioSignature = "";
    await loadRadios();
    if (body?.message)
      document.querySelector("#status-line").textContent = body.message;
  } catch (ex) {
    showError(ex.message);
  } finally {
    operatingRadio = false;
    setBusy(false);
    refreshStatus();
  }
}

async function showRadioDetails() {
  const panel = document.querySelector("#radio-details-panel");
  const list = document.querySelector("#radio-details-list");
  const title = document.querySelector("#radio-details-title");
  const button = document.querySelector("#radio-details");
  if (panel.open && panel.dataset.index === radioSelect.value) {
    panel.close();
    return;
  }

  showError("");
  panel.dataset.index = radioSelect.value;
  title.textContent = "Reading radio details…";
  list.replaceChildren();
  if (!panel.open) panel.showModal();
  button.disabled = true;
  try {
    const report = await api(`/api/radio-details?index=${encodeURIComponent(radioSelect.value)}`);
    title.textContent = report.title || "Radio details";
    for (const fact of report.facts || []) {
      const label = document.createElement("dt");
      label.textContent = fact.label;
      const value = document.createElement("dd");
      value.textContent = fact.value;
      list.append(label, value);
    }
  } catch (ex) {
    panel.close();
    showError(ex.message);
  } finally {
    applyRadioControls();
  }
}

async function stopRadio() {
  showError("");
  operatingRadio = true;
  setBusy(true);
  await api("/api/stop", { method: "POST" }).catch(() => {});
  try {
    await api("/api/close", { method: "POST" });
  } catch (ex) {
    showError(ex.message);
  } finally {
    operatingRadio = false;
    setBusy(false);
    radioSignature = "";
    await refreshStatus();
    await loadRadios().catch((ex) => showError(ex.message));
  }
}

let transcriptKey = "";

function transcriptSource(span) {
  if (span?.source) return span.source;
  const kind = typeof span === "string" ? span : span?.kind;
  if (kind === "morse") return "Morse";
  if (kind === "ft8") return "FT8";
  if (kind === "js8") return "JS8";
  if (kind === "olivia") return "Olivia";
  if (kind === "jtty") return "JTTY";
  if (kind === "wspr") return "WSPR";
  if (kind === "varac") return "VarAC";
  if (kind === "packet") return "Packet";
  if (kind === "ribbit") return "Ribbit";
  if (kind === "speech") return "Speech";
  if (kind === "rds") return "RDS";
  if (kind === "note") return "receiver note";
  return kind || "receiver";
}

function stampTranscript(spans) {
  const next = [];
  let cursor = 0;
  for (const span of spans) {
    let match = -1;
    for (let i = cursor; i < transcriptSpans.length; i++) {
      const previous = transcriptSpans[i];
      if (previous.kind !== span.kind) continue;
      const same = previous.text === span.text;
      const grown = span.kind === "morse" && (span.text.startsWith(previous.text) || previous.text.startsWith(span.text));
      if (same || grown) {
        match = i;
        break;
      }
    }
    next.push({
      kind: span.kind,
      text: span.text,
      source: span.source || transcriptSource(span),
      utc: match >= 0 ? transcriptSpans[match].utc : new Date().toISOString()
    });
    if (match >= 0) cursor = match + 1;
  }
  transcriptSpans = next;
}

function renderTranscript(spans) {
  const key = JSON.stringify(spans);
  if (key === transcriptKey) return;
  const nearBottom = morse.scrollHeight - morse.scrollTop - morse.clientHeight < 32;
  transcriptKey = key;
  stampTranscript(spans);
  updateTranscriptButton();
  morse.replaceChildren();
  if (spans.length === 0) {
    morse.textContent = "Morse, FT8, JS8, WSPR, Olivia, JTTY, VarAC, packet, Ribbit, RDS, and speech appear here.";
    return;
  }

  spans.forEach((span, index) => {
    if (index > 0) morse.append("\n");
    const block = document.createElement("span");
    block.className = span.kind === "morse" ? "morse"
      : span.kind === "packet" ? "packet"
      : span.kind === "ribbit" ? "ribbit"
      : span.kind === "ft8" || span.kind === "js8" || span.kind === "olivia" || span.kind === "jtty" || span.kind === "wspr" || span.kind === "varac" ? "ft8"
      : span.kind === "rds" ? "rds"
      : span.kind === "note" ? "note"
      : "speech";
    const src = document.createElement("span");
    src.className = "src";
    src.textContent = transcriptSource(span);
    block.append(src);
    block.append(span.text);
    morse.append(block);
  });
  if (nearBottom) morse.scrollTop = morse.scrollHeight;
}

function processorName(id) {
  const hit = processorCatalog.find((p) => p.id === id);
  return hit?.name || id;
}

function renderPipelineEditor() {
  const empty = document.querySelector("#pipeline-empty");
  const list = document.querySelector("#pipeline-stages");
  if (!list) return;
  list.replaceChildren();
  const ids = pipelineIds;
  if (empty) empty.hidden = ids.length > 0;
  ids.forEach((id, index) => {
    if (index > 0) {
      const pipe = document.createElement("li");
      pipe.className = "pipe";
      pipe.textContent = "→";
      list.append(pipe);
    }
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = processorName(id);
    item.append(label);
    const up = document.createElement("button");
    up.type = "button";
    up.className = "ghost";
    up.textContent = "↑";
    up.disabled = index === 0;
    up.addEventListener("click", () => movePipeline(index, -1));
    const down = document.createElement("button");
    down.type = "button";
    down.className = "ghost";
    down.textContent = "↓";
    down.disabled = index === ids.length - 1;
    down.addEventListener("click", () => movePipeline(index, 1));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ghost";
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      pipelineIds = pipelineIds.filter((_, i) => i !== index);
      applyPipelineEdit();
    });
    item.append(up, down, remove);
    list.append(item);
  });
}

function movePipeline(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= pipelineIds.length) return;
  const copy = pipelineIds.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(next, 0, item);
  pipelineIds = copy;
  applyPipelineEdit();
}

/** Keep the live listen chain in sync when the editor changes mid-listen. */
function applyPipelineEdit() {
  pipelineDirty = true;
  renderPipelineEditor();
  if (!liveAbort)
    return;
  api("/api/live/pipeline", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pipeline: pipelineIds.slice() })
  }).catch((ex) => showError(ex.message || String(ex)));
}

async function loadProcessorCatalog() {
  try {
    processorCatalog = await api("/api/processors");
    const select = document.querySelector("#pipeline-add");
    if (select) {
      select.replaceChildren();
      for (const proc of processorCatalog) {
        const option = document.createElement("option");
        option.value = proc.id;
        option.textContent = `${proc.name} (${proc.kind})`;
        select.append(option);
      }
    }
  } catch {
    processorCatalog = [];
  }
}

async function loadDefaultPipeline(modeName) {
  if (pipelineDirty) {
    renderPipelineEditor();
    return;
  }
  try {
    const body = await api(`/api/pipelines/default?mode=${encodeURIComponent(modeName || "auto")}`);
    pipelineIds = Array.isArray(body.pipeline) ? body.pipeline.slice() : [];
  } catch {
    pipelineIds = [];
  }
  renderPipelineEditor();
}

/** Reload the mode-default pipeline unless the user has edited it. */
function syncPipelineToMode(modeName) {
  pipelineDirty = false;
  return loadDefaultPipeline(modeName || document.querySelector("#listen-mode")?.value || "nbfm");
}

function paintStatusPipeline(pipeline) {
  statusPipeline = Array.isArray(pipeline) ? pipeline : [];
  if (pipelineDirty) return;
  // While live, always mirror the session pipeline — including empty defaults (DMR / D-STAR / Raw).
  // Otherwise an empty report left the previous mode's stages on screen.
  if (liveAbort !== null) {
    pipelineIds = statusPipeline.map((stage) => stage.id);
    renderPipelineEditor();
    return;
  }
  if (statusPipeline.length > 0) {
    pipelineIds = statusPipeline.map((stage) => stage.id);
    renderPipelineEditor();
  }
}

async function refreshStatus() {
  try {
    const status = await api("/api/status");
    deviceOpen = status.deviceOpen;
    openIndex = status.deviceIndex;
    led.classList.toggle("on", status.deviceOpen);
    deviceName.textContent = status.deviceOpen
      ? (status.deviceName || "SDR")
      : "No radio";
    operatingMode = status.operatingMode === "camp" ? "camp" : "explore";
    campActivity = !!(status.campActivity || (status.camp && status.camp.activity));
    paintModeSwitch();
    paintWorkspace();
    paintCampControls(status);
    paintCampSnr(status);
    applyVolume();
    applyRadioControls();
    const progress = Math.round((status.progress || 0) * 100);
    statusLine.textContent = status.message || status.phase;
    if (Array.isArray(status.transcript))
      renderTranscript(status.transcript);
    if (Array.isArray(status.pipeline))
      paintStatusPipeline(status.pipeline);
    if (status.error) showError(status.error);
    if (status.campRevision !== campRevision) {
      campRevision = status.campRevision;
      api("/api/camp").then(renderSchedule).catch(() => {});
    }
    followCamp(status);
    paintBusyModal(status.phase, status.message, progress);
    paintWeatherMap(status.weatherStations, status.mapLatitude, status.mapLongitude);
    if (Number.isFinite(status.mapLatitude) && Number.isFinite(status.mapLongitude))
      fillMapHomeFields(status.mapLatitude, status.mapLongitude, document.querySelector("#map-home-grid")?.value);
    paintFoldSummaries();
  } catch (ex) {
    statusLine.textContent = ex.message;
  }
}

async function loadBands() {
  const bands = await api("/api/bands");
  const previous = band.value;
  band.innerHTML = "";
  const preferred = bands.find((item) => item.recommended && item.tunable);
  for (const item of bands) {
    const option = document.createElement("option");
    option.value = item.id;
    const marks = [item.recommended ? "best" : "", item.directSampling ? "HF" : ""].filter(Boolean).join(" · ");
    option.textContent = marks ? `${item.name} · ${marks}` : item.name;
    option.disabled = !item.tunable;
    band.append(option);
  }
  const keep = bands.find((item) => item.id === previous && item.tunable);
  const fallback = bands.find((item) => item.id === "2m" && item.tunable) || bands.find((item) => item.tunable);
  band.value = (preferred || keep || fallback)?.id || "";
  paintFoldSummaries();
}

async function loadKnownChannels() {
  const groups = await api("/api/channels");
  const root = document.querySelector("#known-channel-groups");
  if (!root) return;
  root.innerHTML = "";
  for (const group of groups || []) {
    const block = document.createElement("details");
    block.className = "known-group";
    const summary = document.createElement("summary");
    summary.textContent = `${group.name} · ${group.channels.length}`;
    const grid = document.createElement("div");
    grid.className = "channel-grid";
    for (const channel of group.channels) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "channel-tune ghost";
      button.title = `${channel.name} · ${mhzText(channel.frequencyHz)} MHz`;
      button.textContent = `${channel.label} · ${compactNumber(channel.frequencyHz / 1e6, 4)}`;
      button.addEventListener("click", () => {
        tuneKnownChannel(channel.frequencyHz, channel.mode, group.id).catch((ex) => showError(ex.message));
      });
      grid.append(button);
    }
    block.append(summary, grid);
    root.append(block);
  }
  applyRadioControls();
}

function bandIdForFrequency(frequencyHz) {
  const available = new Set([...band.options].map((option) => option.value).filter(Boolean));
  const picks = [
    [1.8e6, 2.0e6, "160m"],
    [3.5e6, 4.0e6, "80m"],
    [5.3e6, 5.5e6, "60m"],
    [7.0e6, 7.3e6, "40m"],
    [10.1e6, 10.15e6, "30m"],
    [14.0e6, 14.35e6, "20m"],
    [18.068e6, 18.168e6, "17m"],
    [21.0e6, 21.45e6, "15m"],
    [24.89e6, 24.99e6, "12m"],
    [28.0e6, 29.7e6, "10m"],
    [50.0e6, 54.0e6, "6m"],
    [144.0e6, 148.0e6, "2m"],
    [222.0e6, 225.0e6, "1.25m"],
    [420.0e6, 450.0e6, "70cm"],
    [1240.0e6, 1300.0e6, "23cm"]
  ];
  for (const [lo, hi, id] of picks) {
    if (frequencyHz >= lo && frequencyHz <= hi && available.has(id))
      return id;
  }
  return null;
}

async function tuneKnownChannel(frequencyHz, heard, bandId) {
  showError("");
  syncTuneFrequency(mhzText(frequencyHz));
  const digiGroups = new Set(["ft8", "js8", "olivia", "jtty", "wspr", "varac", "packet", "iss"]);
  const bandChoice = digiGroups.has(bandId) ? (bandIdForFrequency(frequencyHz) || bandId) : bandId;
  if ([...band.options].some((option) => option.value === bandChoice))
    band.value = bandChoice;
  if ([...mode.options].some((option) => option.value === heard))
    mode.value = heard;
  suggestedMode = heard;
  fillHearModes();
  const hear = document.querySelector("#listen-mode");
  if ([...hear.options].some((option) => option.value === heard))
    hear.value = heard;
  syncDmrFields();
  paintFoldSummaries();
  await syncPipelineToMode(heard).catch(() => {});
  await listen(heard);
}

function compactNumber(value, places) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return String(parseFloat(n.toFixed(places)));
}

/** Coarse listen elapsed: seconds, then minutes, then hours, then days. */
function formatListenElapsed(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 60) {
    const n = Math.floor(s);
    return n === 1 ? "1 s" : `${n} s`;
  }
  if (s < 3600) {
    const n = Math.floor(s / 60);
    return n === 1 ? "1 min" : `${n} min`;
  }
  if (s < 86400) {
    const n = Math.floor(s / 3600);
    return n === 1 ? "1 hr" : `${n} hr`;
  }
  const n = Math.floor(s / 86400);
  return n === 1 ? "1 day" : `${n} days`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paintFoldSummaries() {
  const option = radioSelect.selectedOptions[0];
  const radioLabel = option && option.value !== "" ? option.textContent.split(" · ")[0] : "No radio";
  const selectedIsOpen = deviceOpen && openIndex !== null && Number(radioSelect.value) === openIndex;
  document.querySelector("#radio-summary").textContent = radioLabel === "No radio"
    ? "No radio"
    : `${radioLabel}, ${selectedIsOpen ? "open" : "stopped"}`;

  const length = compactNumber(antennaLength.value, 2);
  const unit = antennaUnit.value === "ft" ? "ft" : "m";
  const antennaSummary = document.querySelector("#antenna-summary");
  if (!length) antennaSummary.textContent = "";
  else if (antennaOrientation.value === "horizontal") {
    const degrees = Math.round(Number(antennaAzimuth.value) || 0);
    antennaSummary.textContent = `${length}${unit}, horizontal (${degrees} degrees TN)`;
  } else {
    antennaSummary.textContent = `${length}${unit}, vertical`;
  }

  const bandName = band.selectedOptions[0]?.textContent.split(" · ")[0] || "";
  const freq = compactNumber(mhz.value, 6);
  const modeName = mode.selectedOptions[0]?.textContent || "";
  document.querySelector("#tune-summary").textContent = [bandName, freq ? `${freq} MHz` : "", modeName].filter(Boolean).join(", ");

  if (!scanNote.textContent) scanNote.textContent = "None yet";

  const saved = scheduleView?.entries?.length || 0;
  const active = scheduleView?.active;
  document.querySelector("#schedule-summary").textContent = active
    ? `${compactNumber(active.frequencyHz / 1e6, 4)} MHz, ${modeLabel(active.mode)}`
    : saved ? `${saved} saved` : "None";

  paintChannelWidth();
  const raw = readout.textContent.replace(/\s+/g, " ").trim();
  let selected = "None";
  if (raw && raw !== "—") {
    const match = raw.match(/^([0-9.]+)\s*MHz/);
    const heard = selectedModeName();
    const width = formatBandwidth(channelWidthHz(heard));
    selected = match
      ? `${compactNumber(match[1], 6)} MHz, ${modeLabel(heard)}, ${width}`
      : raw;
    if (recording) selected += ", recording";
    else if (!liveState.hidden) selected += ", playing";
  } else {
    const heard = document.querySelector("#listen-mode")?.value;
    const width = channelWidthHz(heard);
    if (heard && heard !== "auto" && width)
      selected = `${modeLabel(heard)}, ${formatBandwidth(width)}`;
  }
  document.querySelector("#selected-summary").textContent = selected;
}

function syncAzimuth() {
  const horizontal = antennaOrientation.value === "horizontal";
  antennaAzimuth.disabled = !horizontal;
  paintFoldSummaries();
}

async function applyAntenna() {
  showError("");
  const body = {
    length: Number(antennaLength.value),
    unit: antennaUnit.value,
    orientation: antennaOrientation.value,
    azimuthDegrees: antennaOrientation.value === "horizontal" ? Number(antennaAzimuth.value) : null
  };
  const advice = await api("/api/antenna", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  antennaNote.textContent = advice.summary;
  await loadBands();
  paintFoldSummaries();
}

async function guessAntenna() {
  showError("");
  setBusy(true);
  antennaNote.textContent = "Listening across the dial for where the antenna is strongest.";
  try {
    const advice = await api("/api/antenna/guess", { method: "POST" });
    antennaUnit.value = "m";
    antennaLength.value = advice.lengthMeters;
    antennaOrientation.value = advice.orientation;
    if (advice.azimuthDegrees != null)
      antennaAzimuth.value = String(Math.round(advice.azimuthDegrees));
    syncAzimuth();
    antennaNote.textContent = advice.summary;
    await loadBands();
    paintFoldSummaries();
  } catch (ex) {
    showError(ex.message);
  } finally {
    setBusy(false);
    refreshStatus();
  }
}

function renderHits(report) {
  if (report) lastScanReport = report;
  hits.innerHTML = "";
  const rows = report?.hits || [];
  empty.hidden = rows.length > 0;
  scanNote.textContent = report?.warning || (report ? `${rows.length} signal${rows.length === 1 ? "" : "s"}` : "None yet");
  for (const hit of rows) {
    const freq = mhzText(hit.frequencyHz);
    const row = document.createElement("tr");
    row.dataset.frequencyHz = String(hit.frequencyHz);
    row.innerHTML = `
      <td class="num"><button type="button" class="freq-copy" title="Copy ${freq} MHz">${freq}</button></td>
      <td>${hit.mode}</td>
      <td class="num">${Math.round(hit.confidence * 100)}%</td>
      <td class="num">${(hit.bandwidthHz / 1000).toFixed(1)}</td>
      <td class="num">${hit.snrDb.toFixed(0)}</td>
      <td>${hit.source}</td>
      <td class="row-actions">
        <button type="button" class="ghost row-analyze">Analyze</button>
        <button type="button" class="ghost row-listen">Listen</button>
      </td>`;
    const copyBtn = row.querySelector(".freq-copy");
    copyBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      copyText(freq, copyBtn).catch(() => showError("Could not copy the frequency."));
    });
    row.querySelector(".row-analyze").addEventListener("click", () => {
      analyzeHit(hit).catch((ex) => showError(ex.message));
    });
    row.querySelector(".row-listen").addEventListener("click", () => {
      document.querySelectorAll("tr").forEach((tr) => tr.classList.remove("selected"));
      row.classList.add("selected");
      syncTuneFrequency(freq);
      mode.value = hit.mode.toLowerCase();
      suggestedMode = mode.value;
      fillHearModes();
      document.querySelector("#listen-mode").value = suggestedMode;
      syncDmrFields();
      syncPipelineToMode(suggestedMode)
        .catch(() => {})
        .finally(() => listen().catch((ex) => showError(ex.message)));
    });
    hits.append(row);
  }
  syncSignalButtons();
  paintFoldSummaries();
}

function patchHitFromAnalyze(report) {
  if (!lastScanReport?.hits?.length) return;
  const prior = (report.priorMode || "").toLowerCase();
  const idx = lastScanReport.hits.findIndex((hit) => {
    if (Math.abs(hit.frequencyHz - report.frequencyHz) > 50) return false;
    if (!prior) return true;
    return String(hit.mode).toLowerCase() === prior;
  });
  const at = idx >= 0 ? idx : lastScanReport.hits.findIndex((hit) => Math.abs(hit.frequencyHz - report.frequencyHz) <= 50);
  if (at < 0) return;
  const old = lastScanReport.hits[at];
  const source = /analyzed/i.test(old.source || "") ? old.source : `${old.source || "signal"} · analyzed`;
  lastScanReport.hits[at] = {
    ...old,
    frequencyHz: report.recommendedTuneHz,
    mode: report.recommendedMode,
    confidence: report.confidence,
    bandwidthHz: report.recommendedBandwidthHz,
    snrDb: report.snrDb ?? old.snrDb,
    source
  };
  renderHits(lastScanReport);
}

function showAnalyzeResult(report) {
  pendingAnalyzeReport = report;
  analyzeResultOpen = true;
  if (report.changed)
    patchHitFromAnalyze(report);
  if (busyProgress) busyProgress.hidden = true;
  if (analyzeResult) analyzeResult.hidden = false;
  const tune = mhzText(report.recommendedTuneHz);
  const conf = Math.round((report.confidence || 0) * 100);
  busyTitle.textContent = report.changed ? "Analyze recommendation" : "Analyze confirmed";
  busyDetail.textContent = "";
  analyzeSummary.textContent =
    `${report.recommendedMode} at ${tune} MHz (${conf}%)\n`
    + `Channel ~${((report.recommendedBandwidthHz || 0) / 1000).toFixed(1)} kHz\n\n`
    + (report.explanation || "");
  analyzeSummary.style.whiteSpace = "pre-wrap";
  if (busyPanel && !busyPanel.open) busyPanel.showModal();
}

function closeAnalyzeResult() {
  analyzeResultOpen = false;
  pendingAnalyzeReport = null;
  if (analyzeResult) analyzeResult.hidden = true;
  if (busyProgress) busyProgress.hidden = false;
  if (busyPanel?.open) busyPanel.close();
}

async function analyzeHit(hit) {
  showError("");
  setBusy(true);
  try {
    const report = await api("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frequencyHz: hit.frequencyHz, mode: hit.mode })
    });
    showAnalyzeResult(report);
  } catch (ex) {
    showError(ex.message);
  } finally {
    setBusy(false);
  }
}

async function scan() {
  showError("");
  setBusy(true);
  try {
    const report = await api("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bandId: band.value })
    });
    renderHits(report);
  } catch (ex) {
    showError(ex.message);
  } finally {
    setBusy(false);
    refreshStatus();
  }
}

function stopLivePlayback() {
  liveAbort?.abort();
  liveAbort = null;
  liveStarting = false;
  listeningHz = null;
  listeningMode = "";
  if (liveGain) {
    try { liveGain.disconnect(); } catch { /* already gone */ }
    liveGain = null;
  }
  if (liveAudio) {
    liveAudio.close().catch(() => {});
    liveAudio = null;
  }
  liveState.hidden = true;
  liveStop.hidden = true;
  syncSignalButtons();
  paintFoldSummaries();
}

function syncSignalButtons() {
  const live = liveAbort !== null;
  document.querySelectorAll(".row-listen").forEach((button) => {
    button.disabled = !live && busy;
  });
  document.querySelectorAll(".row-analyze").forEach((button) => {
    button.disabled = busy || live;
  });
  document.querySelector("#record").disabled = !live && !recording;
  updateTranscriptButton();
}

function updateTranscriptButton() {
  document.querySelector("#record-transcript").disabled = transcriptSpans.length === 0;
}

function unixBase36(date) {
  const seconds = Math.floor(new Date(date).getTime() / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "0";
  return seconds.toString(36);
}

function modeToken(value) {
  const names = {
    nbfm: "FMNB",
    wbfm: "FMWB",
    am: "AM",
    usb: "SSBUSB",
    lsb: "SSBLSB",
    raw: "Raw",
    cw: "CW",
    ft8: "FT8",
    js8: "JS8",
    olivia: "Olivia",
    jtty: "JTTY",
    wspr: "WSPR",
    varac: "VarAC",
    dmr: "DMR",
    dstar: "D-STAR",
    m17: "M17",
    packet: "PKT",
    ribbit: "Ribbit"
  };
  return names[String(value || "").toLowerCase()] || "Audio";
}

/** e.g. 146.52MHz_FMNB_lxk3a9-lxk3b2.mp3 — compact MHz, mode, unix range in base36. */
function captureFileName(frequencyHz, heard, started, ended, ext) {
  const mhz = compactNumber(frequencyHz / 1e6, 6) || "0";
  return `${mhz}MHz_${modeToken(heard)}_${unixBase36(started)}-${unixBase36(ended)}.${ext}`;
}

function recordingName(frequencyHz, started, ended, heard) {
  return captureFileName(frequencyHz, heard, started, ended, "mp3");
}

async function startRecording() {
  const created = await api("/api/recording", { method: "POST" });
  if (!liveAbort) {
    await removeRecordingFile(created.id);
    showError("Listen to a signal before recording.");
    return;
  }
  const rate = liveSampleRate || 48000;
  recording = {
    frequencyHz: listeningHz ?? Number(mhz.value) * 1e6,
    mode: listeningMode,
    started: new Date(),
    encoder: new lamejs.Mp3Encoder(1, rate, 64),
    pending: new Int16Array(0),
    id: created.id,
    queue: Promise.resolve(),
    batch: [],
    bytes: 0,
    discarded: false,
    failed: null
  };
  recordingFileId = created.id;
  const button = document.querySelector("#record");
  button.textContent = "Stop recording";
  button.classList.add("recording");
  paintFoldSummaries();
}

function pcmChunkHasSignal(samples) {
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] !== 0)
      return true;
  }
  return false;
}

function encodeMp3Frame(encoder, samples) {
  // lamejs wants a standalone Int16Array of exactly one granule (1152 mono samples).
  // Short tails and TypedArray subviews otherwise yield MP3s some Windows players reject.
  const frame = new Int16Array(mp3Frame);
  if (samples && samples.length)
    frame.set(samples.subarray(0, Math.min(samples.length, mp3Frame)));
  return encoder.encodeBuffer(frame);
}

function appendRecording(samples) {
  if (!recording || samples.length === 0) return;
  // Camp sends exact digital silence while squelch is closed — skip those gaps.
  if (operatingMode === "camp" && !pcmChunkHasSignal(samples))
    return;
  const merged = new Int16Array(recording.pending.length + samples.length);
  merged.set(recording.pending, 0);
  merged.set(samples, recording.pending.length);
  let offset = 0;
  while (merged.length - offset >= mp3Frame) {
    const mp3 = encodeMp3Frame(recording.encoder, merged.subarray(offset, offset + mp3Frame));
    if (mp3.length) queueMp3(recording, mp3);
    offset += mp3Frame;
  }
  recording.pending = new Int16Array(merged.subarray(offset));
}

function queueMp3(rec, data) {
  if (!data || data.length === 0) return;
  const copy = new Uint8Array(data.length);
  copy.set(data);
  rec.bytes += copy.byteLength;
  rec.batch.push(copy);
  let pending = 0;
  for (const part of rec.batch) pending += part.byteLength;
  if (pending < 16384) return;
  flushRecording(rec);
}

function flushRecording(rec) {
  if (rec.batch.length === 0) return;
  const parts = rec.batch;
  rec.batch = [];
  let length = 0;
  for (const part of parts) length += part.byteLength;
  const body = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  rec.queue = rec.queue.then(async () => {
    if (rec.discarded || rec.failed) return;
    await api(`/api/recording/${rec.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body
    });
  }).catch((ex) => {
    rec.failed = ex;
  });
}

async function endRecording(discard) {
  const rec = recording;
  recording = null;
  const button = document.querySelector("#record");
  button.textContent = "Record";
  button.classList.remove("recording");
  syncSignalButtons();
  paintFoldSummaries();
  if (!rec) return null;
  rec.discarded = !!discard;
  if (!discard) {
    // Zero-pad the final granule so lamejs emits a complete last frame.
    if (rec.pending.length) {
      const mp3 = encodeMp3Frame(rec.encoder, rec.pending);
      if (mp3.length) queueMp3(rec, mp3);
      rec.pending = new Int16Array(0);
    }
    const tail = rec.encoder.flush();
    if (tail && tail.length) queueMp3(rec, tail);
    flushRecording(rec);
  }
  try {
    await rec.queue;
  } catch (ex) {
    rec.failed = ex;
  }
  if (discard || rec.failed || rec.bytes === 0) {
    await removeRecordingFile(rec.id);
    if (rec.failed && !discard) showError(rec.failed.message);
    return null;
  }
  return { id: rec.id, name: recordingName(rec.frequencyHz, rec.started, new Date(), rec.mode) };
}

async function removeRecordingFile(id) {
  if (!id) return;
  if (recordingFileId === id) recordingFileId = null;
  try {
    await fetch(`/api/recording/${id}`, { method: "DELETE", keepalive: true });
  } catch {
    /* The host is already gone, and the next start clears the temp directory. */
  }
}

async function releaseRecording(file, download) {
  if (!file) return;
  try {
    if (!download) return;
    const response = await fetch(`/api/recording/${file.id}`);
    if (!response.ok) throw new Error("Could not read the recording.");
    const raw = await response.arrayBuffer();
    if (!raw.byteLength) {
      showError("The recording was too short to save.");
      return;
    }
    const blob = new Blob([raw], { type: "audio/mpeg" });
    downloadFile({ blob, name: file.name });
  } finally {
    await removeRecordingFile(file.id);
  }
}

async function offerRecording(file) {
  if (!file) return;
  const choice = await askDownload("Download the recording?", "Download the recording?");
  await releaseRecording(file, choice === "yes");
}

function xmlEscape(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function transcriptFile() {
  const started = transcriptSpans[0].utc;
  const ended = transcriptSpans[transcriptSpans.length - 1].utc;
  const frequencyHz = listeningHz ?? Number(mhz.value) * 1e6;
  const lines = transcriptSpans.map((span) =>
    `  <text utc="${xmlEscape(span.utc)}" source="${xmlEscape(transcriptSource(span))}">${xmlEscape(span.text)}</text>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<transcript>\n${lines.join("\n")}\n</transcript>\n`;
  return {
    blob: new Blob([xml], { type: "text/xml" }),
    name: captureFileName(frequencyHz, listeningMode, started, ended, "xml")
  };
}

function closePrompt() {
  const leave = document.querySelector("#leave-recording");
  if (leave.open) leave.close("stay");
}

function askDownload(heading, message) {
  const dialog = document.querySelector("#leave-recording");
  document.querySelector("#recording-question-title").textContent = heading;
  document.querySelector("#recording-question").textContent = message;
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue || "stay"), { once: true });
    dialog.showModal();
  });
}

function downloadFile(file) {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const hearModes = RadioListener.HEAR_MODES;
let suggestedMode = "nbfm";
let listeningDmrKey = "";
let listeningWbfmProgram = "main";

/** Typical occupied channel width after demod filters (matches ModeBandwidth.WidthHz). */
function channelWidthHz(mode) {
  switch (String(mode || "").toLowerCase()) {
    case "cw": return 400;
    case "usb":
    case "lsb": return 2_700;
    case "ft8":
    case "js8": return 2_700;
    case "olivia": return 250;
    case "jtty": return 127; // occupied BW; 4×31.25 Hz tones (~94 Hz tone span)
    case "wspr": return 6;
    case "varac": return 2_300;
    case "am": return 10_000;
    case "nbfm":
    case "dmr":
    case "dstar":
    case "m17":
    case "packet":
    case "ribbit": return 12_500;
    case "wbfm": return 200_000;
    case "raw": return 20_000;
    default: return null;
  }
}

function formatBandwidth(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return "—";
  if (hz >= 1_000) {
    const khz = hz / 1_000;
    return `${compactNumber(khz, khz >= 10 ? 0 : 1)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

function selectedModeName() {
  return listeningMode || document.querySelector("#listen-mode")?.value || mode.value || "";
}

function paintChannelWidth(modeName) {
  const el = document.querySelector("#channel-width");
  if (!el) return null;
  const name = modeName || selectedModeName();
  const hz = channelWidthHz(name);
  el.textContent = hz
    ? `Channel width ${formatBandwidth(hz)} (${modeLabel(name)})`
    : "Channel width — (pick a mode)";
  return hz;
}

function formatReadout(hz, modeName) {
  const width = channelWidthHz(modeName);
  const widthPart = width ? ` · ${formatBandwidth(width)}` : "";
  return `${mhzText(hz)} MHz  ${modeLabel(modeName)}${widthPart}`;
}

function modeLabel(value) {
  return RadioListener.modeLabel(value) || modeToken(value);
}

function fillHearModes() {
  const hear = document.querySelector("#listen-mode");
  const current = hear.value || suggestedMode;
  hear.innerHTML = "";
  const add = (value, label) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    hear.append(option);
  };
  add(suggestedMode, `${modeLabel(suggestedMode)} · suggested`);
  for (const [value, label] of hearModes) {
    if (value !== suggestedMode) add(value, label);
  }
  hear.value = [...hear.options].some((option) => option.value === current) ? current : suggestedMode;
  syncModeExtraFields();
}

function dmrKey() {
  const color = document.querySelector("#dmr-color").value;
  const slot = document.querySelector("#dmr-slot").value;
  const talkgroup = document.querySelector("#dmr-tg").value.trim();
  return `${color}|${slot}|${talkgroup}`;
}

function wbfmProgram() {
  return document.querySelector("#wbfm-program")?.value || "main";
}

function syncModeExtraFields() {
  const hear = document.querySelector("#listen-mode").value;
  const scan = document.querySelector("#mode").value;
  document.querySelector("#dmr-fields").hidden = hear !== "dmr" && scan !== "dmr";
  const wbfm = hear === "wbfm" || scan === "wbfm" || listeningMode === "wbfm";
  document.querySelector("#wbfm-fields").hidden = !wbfm;
}

function syncDmrFields() {
  syncModeExtraFields();
}

function fillColorCodes() {
  for (const id of ["#dmr-color", "#camp-color"]) {
    const select = document.querySelector(id);
    for (let code = 0; code <= 15; code++) {
      const option = document.createElement("option");
      option.value = String(code);
      option.textContent = String(code);
      select.append(option);
    }
  }
}

async function listen(explicitMode) {
  const frequencyHz = Number(mhz.value) * 1e6;
  const hear = document.querySelector("#listen-mode").value;
  const sendMode = explicitMode || hear || mode.value;
  const nextDmr = dmrKey();
  const nextWbfm = wbfmProgram();
  const modeChanged = !!liveAbort && sendMode !== "auto" && sendMode !== listeningMode;
  const dmrChanged = !!liveAbort && (sendMode === "dmr" || listeningMode === "dmr") && nextDmr !== listeningDmrKey;
  const wbfmChanged = !!liveAbort && (sendMode === "wbfm" || listeningMode === "wbfm") && nextWbfm !== listeningWbfmProgram;
  const leaving = liveAbort && recording && Math.abs(frequencyHz - recording.frequencyHz) > 100;
  if ((modeChanged || dmrChanged || wbfmChanged) && recording && !leaving) {
    if (switching) return;
    switching = true;
    const epoch = listenToken;
    let choice = "stay";
    try {
      choice = await askDownload("Download the recording?", "Download the recording?");
      if (choice === "stay" || listenToken !== epoch) {
        const hear = document.querySelector("#listen-mode");
        hear.value = listeningMode || suggestedMode;
        if ([...mode.options].some((option) => option.value === hear.value)) mode.value = hear.value;
        const [color, slot, talkgroup] = listeningDmrKey.split("|");
        document.querySelector("#dmr-color").value = color || "";
        document.querySelector("#dmr-slot").value = slot || "";
        document.querySelector("#dmr-tg").value = talkgroup || "";
        document.querySelector("#wbfm-program").value = listeningWbfmProgram || "main";
        syncModeExtraFields();
        return;
      }
      await releaseRecording(await endRecording(choice !== "yes"), choice === "yes");
    } finally {
      switching = false;
    }
  }
  if (leaving) {
    if (switching) return;
    switching = true;
    const epoch = listenToken;
    let choice = "stay";
    try {
      choice = await askDownload("Leave this frequency?", "Download the recording before leaving this frequency?");
      if (choice === "yes" && listenToken === epoch) {
        await releaseRecording(await endRecording(), true);
      } else if (choice === "no" && listenToken === epoch) {
        await endRecording(true);
      }
    } finally {
      switching = false;
    }
    if (choice === "stay" || listenToken !== epoch) return;
  } else if (liveAbort && !modeChanged && !dmrChanged && !wbfmChanged && Math.abs(frequencyHz - (listeningHz ?? frequencyHz)) <= 100) {
    return;
  }

  const token = ++listenToken;
  stopLivePlayback();
  showError("");
  setBusy(true);
  const controller = new AbortController();
  liveAbort = controller;
  beginLiveStartup(`Preparing ${mhzText(frequencyHz)} MHz (${modeLabel(sendMode)})…`);
  listeningHz = frequencyHz;
  listeningMode = sendMode === "auto" ? listeningMode : sendMode;
  listeningDmrKey = nextDmr;
  listeningWbfmProgram = nextWbfm;
  applyRadioControls();
  syncSignalButtons();
  const params = new URLSearchParams({ frequencyHz: String(frequencyHz), mode: sendMode });
  if (sendMode === "dmr" || document.querySelector("#listen-mode").value === "dmr") {
    const color = document.querySelector("#dmr-color").value;
    const slot = document.querySelector("#dmr-slot").value;
    const talkgroup = document.querySelector("#dmr-tg").value.trim();
    if (color !== "") params.set("colorCode", color);
    if (slot !== "") params.set("slot", slot);
    if (talkgroup !== "") params.set("talkgroup", talkgroup);
  }
  if (sendMode === "wbfm" || document.querySelector("#listen-mode").value === "wbfm" || nextWbfm !== "main") {
    params.set("wbfmProgram", nextWbfm);
  }
  if (pipelineDirty) {
    params.set("pipeline", pipelineIds.join(","));
    params.set("pipelineSet", "true");
  }
  try {
    const response = await fetch(`/api/live?${params}`, { signal: controller.signal });
    if (token !== listenToken) return;
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error || response.statusText);
    }
    endLiveStartup();

    const rate = Number(response.headers.get("X-Audio-Rate")) || 48000;
    liveSampleRate = rate;
    const tuneHz = Number(response.headers.get("X-Tune-Hz"));
    if (Number.isFinite(tuneHz)) listeningHz = tuneHz;
    const reported = (response.headers.get("X-Mode") || sendMode).toLowerCase();
    if (reported) {
      listeningMode = reported;
      if (sendMode === "auto") {
        suggestedMode = reported;
        fillHearModes();
        document.querySelector("#listen-mode").value = reported;
      }
      if (!pipelineDirty)
        syncPipelineToMode(reported).catch(() => {});
    }
    syncModeExtraFields();
    const program = (response.headers.get("X-Wbfm-Program") || nextWbfm || "main").toLowerCase();
    listeningWbfmProgram = program;
    if (document.querySelector("#wbfm-program")) document.querySelector("#wbfm-program").value = program;
    const channels = audioChannelsFromHeaders(response.headers, reported || sendMode, program);
    readout.textContent = formatReadout(listeningHz, listeningMode);
    paintChannelWidth(listeningMode);
    source.textContent = response.headers.get("X-Source") || "";
    liveState.hidden = false;
    liveStop.hidden = operatingMode === "camp";
    liveState.textContent = channels > 1
      ? "Playing stereo as the signal arrives."
      : "Playing as the signal arrives.";
    syncSignalButtons();
    paintFoldSummaries();

    const context = new AudioContext({ sampleRate: rate });
    liveAudio = context;
    ensureGain(context);
    await context.resume();
    await playPcmStream(response.body, context, rate, controller.signal, channels);
  } catch (ex) {
    if (ex.name !== "AbortError") showError(ex.message);
  } finally {
    endLiveStartup();
    if (token !== listenToken) return;
    const file = recording ? await endRecording() : null;
    stopLivePlayback();
    setBusy(false);
    refreshStatus();
    await offerRecording(file);
  }
}

function audioChannelsFromHeaders(headers, mode, program) {
  return RadioListener.channelsFromHeaders(headers, mode, program);
}

async function playPcmStream(body, context, rate, signal, channels = 1) {
  await RadioListener.playPcmStream(
    body,
    context,
    rate,
    signal,
    channels,
    liveGain,
    (played, ch) => {
      applyVolume();
      liveState.textContent = operatingMode === "camp" && !campActivity
        ? "Waiting for activity."
        : `Playing${ch > 1 ? " stereo" : ""} · ${formatListenElapsed(played)}.`;
    },
    recording ? appendRecording : null,
    () => pageVolume01
  );
}

function ensureGain(context) {
  if (liveGain) {
    try { liveGain.disconnect(); } catch { /* already gone */ }
  }
  liveGain = context.createGain();
  applyVolume();
  return liveGain;
}

function readVolumeSlider() {
  const slider = document.querySelector("#volume");
  const raw = Number(slider?.value);
  if (!Number.isFinite(raw))
    return pageVolume01;
  return Math.max(0, Math.min(1, raw / 100));
}

function applyVolume() {
  pageVolume01 = readVolumeSlider();
  if (!liveGain)
    return;
  const ctx = liveGain.context;
  try {
    const t = ctx.currentTime;
    liveGain.gain.cancelScheduledValues(t);
    liveGain.gain.setValueAtTime(pageVolume01, t);
  } catch {
    try { liveGain.gain.value = pageVolume01; } catch { /* context closed */ }
  }
  // Disconnect from speakers when muted so open squelch cannot leak through the graph.
  try { liveGain.disconnect(); } catch { /* already disconnected */ }
  if (pageVolume01 > 0) {
    try { liveGain.connect(ctx.destination); } catch { /* context closed */ }
  }
}

function loadVolume() {
  const raw = localStorage.getItem("agentic-sdr-volume");
  const saved = raw == null ? NaN : Number(raw);
  const slider = document.querySelector("#volume");
  if (Number.isFinite(saved) && saved >= 0 && saved <= 100) slider.value = String(saved);
  applyVolume();
  if (window.DeskPanels?.loadUiPrefs) {
    DeskPanels.loadUiPrefs().then((prefs) => {
      if (prefs.volume == null || !Number.isFinite(Number(prefs.volume))) return;
      // localStorage already has a choice for this browser — don't clobber a mute with a desk default.
      if (raw != null) return;
      slider.value = String(Math.max(0, Math.min(100, Number(prefs.volume))));
      try { localStorage.setItem("agentic-sdr-volume", slider.value); } catch { /* ignore */ }
      applyVolume();
    }).catch(() => {});
  }
}

function paintModeSwitch() {
  document.querySelector("#mode-explore").setAttribute("aria-pressed", String(operatingMode !== "camp"));
  document.querySelector("#mode-camp").setAttribute("aria-pressed", String(operatingMode === "camp"));
}

function paintWorkspace() {
  document.body.classList.toggle("workspace-camp", operatingMode === "camp");
  document.body.classList.toggle("workspace-explore", operatingMode !== "camp");
  const selectedTitle = document.querySelector('[data-fold="selected"] .fold-title');
  if (selectedTitle)
    selectedTitle.textContent = operatingMode === "camp" ? "Camp" : "Selected signal";
}

function campingActive(status) {
  if (status?.camp) return true;
  if (scheduleView?.active) return true;
  if (scheduleView?.now) return true;
  return false;
}

function paintCampControls(status) {
  const camping = campingActive(status);
  const go = document.querySelector("#camp-go");
  const stop = document.querySelector("#camp-stop");
  const policyRow = document.querySelector("#camp-policy-row");
  const snr = document.querySelector("#camp-snr");
  if (!go || !stop) return;
  go.hidden = operatingMode !== "camp" || camping;
  stop.hidden = operatingMode !== "camp" || !camping;
  if (policyRow) policyRow.hidden = !(operatingMode === "camp" && camping);
  if (snr) snr.hidden = !(operatingMode === "camp" && camping);
  if (operatingMode === "camp") {
    liveStop.hidden = true;
    if (camping)
      liveState.textContent = campActivity ? "Activity." : "Waiting for activity.";
  }
}

const snrMeterMin = -10;
const snrMeterMax = 40;
const campSnrHistoryMax = 240;
/** @type {number[]} smoothed SNR samples from the host (~10 Hz) */
let campSnrHistory = [];

function squelchThresholdDb(squelch) {
  const level = Math.max(0, Math.min(100, Number(squelch) || 0));
  if (level <= 0) return -40;
  return 10 * Math.log10(1.5 * Math.pow(32, level / 100));
}

function snrNorm(db) {
  return Math.max(0, Math.min(1, (db - snrMeterMin) / (snrMeterMax - snrMeterMin)));
}

function clearCampSnrCanvas() {
  const canvas = document.querySelector("#camp-snr-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#1a1612";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

/** Build a smooth path through SNR points (midpoint quadratic curve). */
function campSnrCurvePath(ctx, points, w, h) {
  if (points.length === 0) return;
  const n = Math.max(points.length - 1, 1);
  const yAt = (i) => h - snrNorm(points[i]) * (h - 2);
  const xAt = (i) => (i / n) * (w - 1);
  ctx.moveTo(xAt(0), yAt(0));
  if (points.length === 1) {
    ctx.lineTo(xAt(0), yAt(0));
    return;
  }
  for (let i = 1; i < points.length; i++) {
    const x0 = xAt(i - 1);
    const y0 = yAt(i - 1);
    const x1 = xAt(i);
    const y1 = yAt(i);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    ctx.quadraticCurveTo(x0, y0, mx, my);
  }
  const last = points.length - 1;
  ctx.quadraticCurveTo(xAt(last), yAt(last), xAt(last), yAt(last));
}

function drawCampSnrWaterfall(thresholdDb) {
  const canvas = document.querySelector("#camp-snr-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#1a1612";
  ctx.fillRect(0, 0, w, h);

  const threshold = Number.isFinite(thresholdDb)
    ? thresholdDb
    : squelchThresholdDb(document.querySelector("#camp-squelch")?.value);
  const ty = h - snrNorm(threshold) * (h - 2);

  // Soft band above the squelch mark.
  ctx.fillStyle = "rgba(198, 222, 122, 0.05)";
  ctx.fillRect(0, 0, w, Math.max(0, ty));

  if (campSnrHistory.length > 0) {
    const latest = campSnrHistory[campSnrHistory.length - 1];
    const above = latest >= threshold;
    ctx.beginPath();
    campSnrCurvePath(ctx, campSnrHistory, w, h);
    const lastX = w - 1;
    ctx.lineTo(lastX, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = above ? "rgba(198, 222, 122, 0.22)" : "rgba(230, 160, 74, 0.16)";
    ctx.fill();

    ctx.beginPath();
    campSnrCurvePath(ctx, campSnrHistory, w, h);
    ctx.strokeStyle = above ? "rgba(198, 222, 122, 0.95)" : "rgba(230, 160, 74, 0.85)";
    ctx.lineWidth = 1.75;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  }

  ctx.save();
  ctx.strokeStyle = "rgba(244, 236, 223, 0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, ty);
  ctx.lineTo(w, ty);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = "rgba(230, 160, 74, 0.35)";
  ctx.beginPath();
  ctx.moveTo(w - 0.5, 0);
  ctx.lineTo(w - 0.5, h);
  ctx.stroke();
}

function paintCampSnr(status) {
  const meter = document.querySelector("#camp-snr");
  const label = document.querySelector("#camp-snr-label");
  if (!meter || !label) return;
  const camping = operatingMode === "camp" && campingActive(status);
  meter.hidden = !camping;
  if (!camping) {
    campSnrHistory = [];
    label.textContent = "— dB";
    clearCampSnrCanvas();
    return;
  }

  const snr = Number(status.campSnrDb);
  const squelchLevel = Number.isFinite(Number(status.campSquelch))
    ? Number(status.campSquelch)
    : Number(document.querySelector("#camp-squelch")?.value);
  const threshold = squelchThresholdDb(squelchLevel);
  const above = Number.isFinite(snr) && snr >= threshold;

  // Prefer the host's ~10 Hz history; fall back to one point per status poll.
  const remote = Array.isArray(status.campSnrHistory)
    ? status.campSnrHistory.map(Number).filter(Number.isFinite)
    : null;
  if (remote && remote.length) {
    campSnrHistory = remote.slice(-campSnrHistoryMax);
  } else if (Number.isFinite(snr)) {
    campSnrHistory.push(snr);
    if (campSnrHistory.length > campSnrHistoryMax)
      campSnrHistory.splice(0, campSnrHistory.length - campSnrHistoryMax);
  }

  label.textContent = Number.isFinite(snr)
    ? `${snr.toFixed(0)} dB${status.campActivity ? (above ? "" : " · hang") : " · quiet"}`
    : "— dB";
  drawCampSnrWaterfall(threshold);
}

let stationMapController = null;

function ensureStationMapController() {
  if (stationMapController)
    return stationMapController;
  if (typeof StationMap === "undefined")
    return null;
  const mapEl = document.querySelector("#weather-map");
  if (!mapEl)
    return null;
  stationMapController = StationMap.create({
    mapEl,
    emptyEl: document.querySelector("#weather-map-empty"),
    legendEl: document.querySelector("#weather-map-legend"),
    asideEl: document.querySelector("#station-map-aside"),
    foldEl: document.querySelector('[data-fold="station-map"]'),
    dayNightEl: document.querySelector("#map-daynight")
  });
  return stationMapController;
}

function paintWeatherMap(stations, mapLatitude, mapLongitude) {
  const controller = ensureStationMapController();
  if (!controller) {
    const empty = document.querySelector("#weather-map-empty");
    if (empty) {
      empty.hidden = false;
      empty.textContent = "Map library did not load. Check the network and refresh.";
    }
    return;
  }
  controller.paint(stations, mapLatitude, mapLongitude);
}

function fillMapHomeFields(lat, lon, grid) {
  const latEl = document.querySelector("#map-home-lat");
  const lonEl = document.querySelector("#map-home-lon");
  const gridEl = document.querySelector("#map-home-grid");
  if (latEl && Number.isFinite(lat) && document.activeElement !== latEl)
    latEl.value = Number(lat).toFixed(5);
  if (lonEl && Number.isFinite(lon) && document.activeElement !== lonEl)
    lonEl.value = Number(lon).toFixed(5);
  if (gridEl && grid && document.activeElement !== gridEl)
    gridEl.value = String(grid).toUpperCase();
}

async function saveMapHome() {
  const latEl = document.querySelector("#map-home-lat");
  const lonEl = document.querySelector("#map-home-lon");
  const gridEl = document.querySelector("#map-home-grid");
  const grid = (gridEl?.value || "").trim().toUpperCase();
  const lat = Number(latEl?.value);
  const lon = Number(lonEl?.value);
  const patch = {};
  if (grid)
    patch.homeGrid = grid;
  else if (Number.isFinite(lat) && Number.isFinite(lon)) {
    patch.homeLatitude = lat;
    patch.homeLongitude = lon;
    patch.homeGrid = "";
  } else {
    showError("Enter home latitude and longitude, or a Maidenhead grid.");
    return;
  }
  showError("");
  const prefs = await api("/api/ui-prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
  fillMapHomeFields(prefs.homeLatitude, prefs.homeLongitude, prefs.homeGrid);
  refreshStatus();
}

function wireStationMapChrome() {
  const pop = document.querySelector("#station-map-popout");
  const fit = document.querySelector("#station-map-fit");
  const save = document.querySelector("#map-home-save");
  if (pop) {
    pop.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (typeof StationMap !== "undefined")
        StationMap.openPopout();
      else
        window.open("/map.html", "agentic-sdr-station-map", "noopener,noreferrer,width=1100,height=800");
    });
  }
  if (fit) {
    fit.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      ensureStationMapController()?.fitAll();
    });
  }
  if (save) {
    save.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      saveMapHome().catch((ex) => showError(ex.message));
    });
  }
  api("/api/ui-prefs").then((prefs) => {
    fillMapHomeFields(prefs.homeLatitude, prefs.homeLongitude, prefs.homeGrid);
  }).catch(() => {});
}

function listenCampBody(frequencyHz, heard) {
  const body = { frequencyHz, mode: heard || "nbfm" };
  if (body.mode === "dmr") {
    const color = document.querySelector("#dmr-color").value;
    const slot = document.querySelector("#dmr-slot").value;
    const talkgroup = document.querySelector("#dmr-tg").value.trim();
    if (color !== "") body.colorCode = Number(color);
    if (slot !== "") body.slot = Number(slot);
    if (talkgroup !== "") body.talkgroup = Number(talkgroup);
  }
  return body;
}

async function startCamp() {
  const frequencyHz = campFrequencyHz();
  const heard = document.querySelector("#listen-mode").value || "nbfm";
  if (heard === "auto") {
    showError("Pick a mode to camp on. Camp does not guess.");
    return;
  }
  showError("");
  const view = await api("/api/camp/now", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(listenCampBody(frequencyHz, heard))
  });
  renderSchedule(view);
  paintCampControls({ camp: view.active ? { frequencyHz: view.active.frequencyHz } : null });
}

async function stopCamping() {
  listenToken++;
  campPlayKey = "";
  const file = recording ? await endRecording() : null;
  stopLivePlayback();
  setBusy(false);
  try {
    await api("/api/camp/now", { method: "DELETE" });
  } catch { /* Clearing an empty camp is fine. */ }
  try {
    await api("/api/camp/pause", { method: "POST" });
  } catch { /* Pause keeps a due schedule from taking the radio again. */ }
  await api("/api/stop", { method: "POST" });
  const view = await api("/api/camp");
  renderSchedule(view);
  paintCampControls(null);
  refreshStatus();
  await offerRecording(file);
}

function followCamp(status) {
  const tune = status.operatingMode === "camp" ? status.camp : null;
  if (!tune) {
    if (campPlayKey) {
      campPlayKey = "";
      listenToken += 1;
      stopLivePlayback();
    }
    return;
  }
  if (campConnecting) return;
  const key = `${tune.frequencyHz}|${tune.mode}`;
  if (key === campPlayKey && liveAbort) return;
  campPlayKey = key;
  campConnecting = true;
  playCamp(tune).finally(() => {
    campConnecting = false;
  });
}

async function playCamp(tune) {
  const token = ++listenToken;
  const pendingFile = recording ? endRecording() : Promise.resolve(null);
  stopLivePlayback();
  if (token !== listenToken) return;
  const controller = new AbortController();
  liveAbort = controller;
  if (busyPanel?.open) busyPanel.close();
  listeningHz = tune.frequencyHz;
  listeningMode = tune.mode;
  applyRadioControls();
  syncSignalButtons();
  let missing = false;
  try {
    const file = await pendingFile;
    if (token !== listenToken) {
      if (file) offerRecording(file);
      return;
    }
    if (file) await offerRecording(file);
    if (token !== listenToken) return;
    const response = await fetch("/api/camp/audio", { signal: controller.signal });
    if (token !== listenToken) return;
    if (response.status === 404) {
      missing = true;
      campPlayKey = "";
      return;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error || response.statusText);
    }
    const rate = Number(response.headers.get("X-Audio-Rate")) || tune.sampleRate || 48000;
    const channels = audioChannelsFromHeaders(response.headers, tune.mode, "main");
    liveSampleRate = rate;
    readout.textContent = formatReadout(tune.frequencyHz, tune.mode);
    paintChannelWidth(tune.mode);
    syncTuneFrequency(mhzText(tune.frequencyHz));
    if ([...document.querySelector("#listen-mode").options].some((option) => option.value === tune.mode))
      document.querySelector("#listen-mode").value = tune.mode;
    syncModeExtraFields();
    liveState.hidden = false;
    liveStop.hidden = true;
    liveState.textContent = campActivity ? "Activity." : "Waiting for activity.";
    paintCampControls({ camp: tune });
    paintFoldSummaries();
    setBusy(true);
    const context = new AudioContext({ sampleRate: rate });
    liveAudio = context;
    ensureGain(context);
    await context.resume();
    await playPcmStream(response.body, context, rate, controller.signal, channels);
  } catch (ex) {
    if (ex.name !== "AbortError" && token === listenToken) showError(ex.message);
  } finally {
    if (token !== listenToken) return;
    if (missing) {
      if (liveAbort === controller) liveAbort = null;
      setBusy(false);
      return;
    }
    const file = recording ? await endRecording() : null;
    stopLivePlayback();
    campPlayKey = "";
    setBusy(false);
    await offerRecording(file);
  }
}

antennaOrientation.addEventListener("change", syncAzimuth);
for (const id of ["#antenna-length", "#antenna-unit", "#antenna-azimuth", "#radio", "#band", "#mhz", "#camp-freq", "#mode"]) {
  document.querySelector(id).addEventListener("input", paintFoldSummaries);
  document.querySelector(id).addEventListener("change", paintFoldSummaries);
}
mhz.addEventListener("input", () => syncTuneFrequency(mhz.value));
campFreq?.addEventListener("input", () => syncTuneFrequency(campFreq.value));
document.querySelector("#antenna-apply").addEventListener("click", () => {
  applyAntenna().catch((ex) => showError(ex.message));
});
document.querySelector("#antenna-guess").addEventListener("click", guessAntenna);
document.querySelector("#radio-start").addEventListener("click", startRadio);
document.querySelector("#radio-calibrate")?.addEventListener("click", () => {
  calibrateRadio().catch((ex) => showError(ex.message));
});
document.querySelector("#radio-stop").addEventListener("click", () => {
  stopRadio().catch((ex) => showError(ex.message));
});
radioSelect.addEventListener("change", () => {
  const details = document.querySelector("#radio-details-panel");
  if (details.open) details.close();
  applyRadioControls();
});
document.querySelector("#radio-details").addEventListener("click", () => {
  showRadioDetails().catch((ex) => showError(ex.message));
});
document.querySelector("#radio-details-close").addEventListener("click", () => {
  document.querySelector("#radio-details-panel").close();
});
radioSelect.addEventListener("focus", () => {
  loadRadios().catch((ex) => showError(ex.message));
});
document.querySelector("#scan").addEventListener("click", scan);
document.querySelector("#listen").addEventListener("click", () => {
  listen().catch((ex) => showError(ex.message));
});
document.querySelector("#mode").addEventListener("change", () => {
  const value = mode.value;
  syncDmrFields();
  const hear = document.querySelector("#listen-mode");
  if (value && value !== "auto" && [...hear.options].some((option) => option.value === value)) {
    hear.value = value;
    suggestedMode = value;
  }
  paintChannelWidth(hear.value || value);
  paintFoldSummaries();
  syncPipelineToMode(value === "auto" ? hear.value : value).catch(() => {});
});
document.querySelector("#listen-mode").addEventListener("change", () => {
  const hear = document.querySelector("#listen-mode").value;
  if ([...mode.options].some((option) => option.value === hear)) mode.value = hear;
  syncDmrFields();
  paintChannelWidth(hear);
  if (listeningHz != null && hear && hear !== "auto")
    readout.textContent = formatReadout(listeningHz, hear);
  paintFoldSummaries();
  syncPipelineToMode(hear)
    .catch(() => {})
    .finally(() => {
      if (operatingMode === "camp") {
        if (scheduleView?.now || scheduleView?.active)
          startCamp().catch((ex) => showError(ex.message));
        return;
      }
      if (liveAbort) listen(hear).catch((ex) => showError(ex.message));
    });
});
document.querySelector("#pipeline-add-btn")?.addEventListener("click", () => {
  const id = document.querySelector("#pipeline-add")?.value;
  if (!id) return;
  pipelineIds = pipelineIds.concat(id);
  applyPipelineEdit();
});
document.querySelector("#pipeline-reset")?.addEventListener("click", async () => {
  const hear = document.querySelector("#listen-mode")?.value || mode.value || "auto";
  await syncPipelineToMode(hear).catch(() => {});
  if (liveAbort)
    applyPipelineEdit();
});
for (const id of ["#dmr-color", "#dmr-slot", "#dmr-tg"]) {
  document.querySelector(id).addEventListener("change", () => {
    if (operatingMode === "camp") {
      if (document.querySelector("#listen-mode").value === "dmr"
          && (scheduleView?.now || scheduleView?.active))
        startCamp().catch((ex) => showError(ex.message));
      return;
    }
    if (document.querySelector("#listen-mode").value === "dmr" && liveAbort)
      listen("dmr").catch((ex) => showError(ex.message));
  });
}
document.querySelector("#wbfm-program").addEventListener("change", () => {
  if (operatingMode === "camp") return;
  if (liveAbort) listen().catch((ex) => showError(ex.message));
});
document.querySelector("#record").addEventListener("click", () => {
  if (recordingStarting) return;
  if (recording) {
    endRecording()
      .then((file) => {
        if (!file) {
          showError("The recording was too short to save.");
          return;
        }
        return offerRecording(file);
      })
      .catch((ex) => showError(ex.message));
    return;
  }
  if (!liveAbort) {
    showError("Listen to a signal before recording.");
    return;
  }
  recordingStarting = true;
  startRecording()
    .catch((ex) => showError(ex.message))
    .finally(() => {
      recordingStarting = false;
    });
});
document.querySelector("#record-transcript").addEventListener("click", () => {
  if (transcriptSpans.length === 0) return;
  downloadFile(transcriptFile());
});
document.querySelector("#leave-yes").addEventListener("click", () => {
  document.querySelector("#leave-recording").close("yes");
});
document.querySelector("#leave-no").addEventListener("click", () => {
  document.querySelector("#leave-recording").close("no");
});
document.querySelector("#busy-stop")?.addEventListener("click", () => {
  stopWork().catch((ex) => showError(ex.message));
});
document.querySelector("#analyze-apply")?.addEventListener("click", () => {
  if (pendingAnalyzeReport) {
    const report = pendingAnalyzeReport;
    patchHitFromAnalyze(report);
    syncTuneFrequency(mhzText(report.recommendedTuneHz));
    const nextMode = String(report.recommendedMode || "").toLowerCase();
    if (nextMode) {
      mode.value = nextMode;
      suggestedMode = nextMode;
      fillHearModes();
      document.querySelector("#listen-mode").value = suggestedMode;
      syncDmrFields();
      syncPipelineToMode(nextMode).catch(() => {});
    }
  }
  closeAnalyzeResult();
});
document.querySelector("#analyze-dismiss")?.addEventListener("click", () => {
  closeAnalyzeResult();
});
busyPanel?.addEventListener("cancel", (event) => {
  event.preventDefault();
  if (analyzeResultOpen) {
    closeAnalyzeResult();
    return;
  }
  stopWork().catch((ex) => showError(ex.message));
});
async function stopWork() {
  listenToken++;
  campPlayKey = "";
  const file = recording ? await endRecording() : null;
  analyzeResultOpen = false;
  pendingAnalyzeReport = null;
  if (analyzeResult) analyzeResult.hidden = true;
  if (busyProgress) busyProgress.hidden = false;
  if (busyPanel?.open) busyPanel.close();
  closePrompt();
  stopLivePlayback();
  promptPanel.abort();
  setBusy(false);
  if (operatingMode === "camp") {
    try { await api("/api/camp/pause", { method: "POST" }); } catch { /* The watch also stops when the page disconnects. */ }
  }
  await api("/api/stop", { method: "POST" });
  refreshStatus();
  await offerRecording(file);
}
window.addEventListener("pagehide", () => {
  const id = recording?.id || recordingFileId;
  if (id) navigator.sendBeacon(`/api/recording/${id}/discard`, "");
});
document.querySelector("#stop").addEventListener("click", stopWork);
liveStop.addEventListener("click", stopWork);
document.querySelector("#noaa").addEventListener("click", () => {
  syncTuneFrequency("162.550000");
  mode.value = "nbfm";
  listen().catch((ex) => showError(ex.message));
});

restoreAntenna()
  .then(loadBands)
  .then(loadKnownChannels)
  .then(loadRadios)
  .catch((ex) => showError(ex.message));

async function restoreAntenna() {
  const advice = await api("/api/antenna");
  if (!advice.configured) return;
  const feet = /^\s*[\d.]+\s*ft\b/i.test(advice.summary || "");
  if (feet) {
    antennaUnit.value = "ft";
    antennaLength.value = compactNumber(advice.lengthMeters / 0.3048, 2);
  } else {
    antennaUnit.value = "m";
    antennaLength.value = compactNumber(advice.lengthMeters, 2);
  }
  antennaOrientation.value = advice.orientation;
  if (advice.azimuthDegrees != null) antennaAzimuth.value = String(Math.round(advice.azimuthDegrees));
  syncAzimuth();
  antennaNote.textContent = advice.summary;
  paintFoldSummaries();
}
function rememberFolds() {
  if (window.DeskPanels?.rememberFolds) {
    DeskPanels.rememberFolds(document);
    return;
  }
  const folds = document.querySelectorAll("details.fold");
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem("agentic-sdr-folds") || "{}");
  } catch {
    saved = {};
  }
  folds.forEach((details) => {
    const id = details.dataset.fold;
    if (id && Object.hasOwn(saved, id)) details.open = saved[id];
    details.addEventListener("toggle", () => {
      const state = {};
      folds.forEach((item) => {
        if (item.dataset.fold) state[item.dataset.fold] = item.open;
      });
      try {
        localStorage.setItem("agentic-sdr-folds", JSON.stringify(state));
      } catch {
        /* The sections still collapse when the browser will not store the choice. */
      }
    });
  });
}
function wiki(page, label) {
  return `<a href="https://en.wikipedia.org/wiki/${page}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

const tips = {
  receive: "This program only receives. It does not transmit.",
  "device-name": "The radio that is open.",
  status: "What the radio is doing right now. While a scan or listen runs, a panel explains the step and shows progress.",
  radio: "Open or close the USB radio this page tunes. Each radio keeps its own ppm crystal correction.",
  device: `The connected ${wiki("Software-defined_radio", "software-defined radio")}. It captures a slice of spectrum, and this program decides what the signal is.`,
  ppm: `Crystal correction in ${wiki("Parts-per_notation", "parts per million")} for the selected radio. Positive means the oscillator runs high. Saved per serial and used on every tune. Use Calibrate to measure it from NOAA weather carriers.`,
  calibrate: `Measures published ${wiki("NOAA_Weather_Radio", "NOAA weather")} carriers, compares them to the radio’s reported frequency, and saves the resulting ppm for this stick. Needs the radio open and an antenna that can hear a local WX channel.`,
  start: "Opens the selected radio.",
  "stop-radio": "Releases the radio. A scan that is running stops too.",
  details: "Shows the tuning range, sample rate, and versions.",
  antenna: "How long the antenna is, and which way it points. Matching bands move to the top.",
  length: `A vertical antenna is treated as a quarter-wave ${wiki("Monopole_antenna", "monopole")}. A horizontal wire is treated as a half-wave ${wiki("Dipole_antenna", "dipole")}.`,
  unit: "Meters or feet. The length is converted when the antenna is saved.",
  orientation: `Vertical stands up. Horizontal runs sideways. See ${wiki("Monopole_antenna", "monopole")} and ${wiki("Dipole_antenna", "dipole")}.`,
  azimuth: `Degrees clockwise from true north for a horizontal wire. 0 is north and 90 is east. The wire hears best at right angles to its ${wiki("Azimuth", "azimuth")}.`,
  apply: "Saves this length and orientation. Bands near that length move to the top.",
  guess: "Listens at several spots and treats the loudest noise floor as the antenna’s natural frequency. Strength does not show which way a wire points.",
  model: `An ${wiki("Large_language_model", "instruct model")} that can run the same actions as these buttons.`,
  endpoint: "OpenAI-compatible chat root. For Ollama you can enter http://host:11434; /v1 is added for you. Cloud APIs usually end in /v1.",
  "model-name": "The model name on that server. List models fills this from the endpoint.",
  key: "Stored on this computer and sent only to that endpoint. Ollama usually needs none.",
  "save-model": "Stores the endpoint, model, and key without listing.",
  "list-models": "Saves the endpoint, then asks it for models (OpenAI /v1/models, then Ollama /api/tags).",
  forget: "Clears the saved API key.",
  prompt: "Ask the model to scan, listen, or change the antenna. Stop cancels that work.",
  ask: "The sentence for the model, such as “Scan 2 m and tell me what you hear.”",
  send: "Sends that sentence. The model asks this program to do the work.",
  tune: "Pick a band or a frequency and listen.",
  band: `A named range of ${wiki("Radio_frequency", "frequencies")}. Amateur bands follow the ${wiki("Amateur_radio_frequency_allocations", "amateur allocations")}. Below 24 MHz on an RTL-SDR the tuner steps aside and the chip samples the antenna more directly (${wiki("High_frequency", "HF")}). Also listed: ${wiki("Citizens_band_radio", "CB")}, ${wiki("General_Mobile_Radio_Service", "GMRS")}, ${wiki("Digital_mobile_radio", "DMR")}, Marine VHF, and ${wiki("NOAA_Weather_Radio", "NOAA weather")}.`,
  scan: `Hops across the band and lists peaks that stand out from the noise. A steady whistle with no voice or data is skipped as a ${wiki("Spurious_emission", "local spur")}.`,
  stop: "Stops a scan, a listen, or a model request.",
  freq: `The frequency to tune, in megahertz. 146.520 is the 2 m FM calling spot. See ${wiki("Radio_frequency", "radio frequency")}.`,
  mode: `How the voice or data was put on the wave. Auto guesses. ${wiki("Amplitude_modulation", "AM")}, ${wiki("Frequency_modulation", "narrow and wide FM")}, ${wiki("Single-sideband_modulation", "USB and LSB")}, ${wiki("Continuous_wave", "CW")} Morse, ${wiki("FT8", "FT8")}, ${wiki("WSPR", "WSPR")} (120 s Type-1 beacons), Olivia (use mode Olivia on a calling dial, not plain USB), ${wiki("Digital_mobile_radio", "DMR")}, ${wiki("D-STAR", "D-STAR")} (callsigns only; AMBE not decoded), ${wiki("M17_(amateur_radio)", "M17")}, ${wiki("Packet_radio", "packet radio (AX.25 / APRS)")}, and Ribbit (Rattlegram OFDM).`,
  hear: "The mode to play this signal as. The suggested mode is first. Changing it while a recording is running stops that recording and asks whether to download it.",
  "channel-width": "How wide the demodulator listens for this mode after the radio samples arrive (CW narrow, broadcast FM wide).",
  "dmr-color": "The DMR color code, 0 through 15. Any accepts every color code on the channel.",
  "dmr-slot": "DMR timeslot 1 or 2. Any accepts both slots.",
  "dmr-tg": "The talkgroup to write down. Leave this blank to accept every talkgroup.",
  "wbfm-program": `Broadcast FM main program (stereo when a ${wiki("FM_broadcasting", "19 kHz pilot")} is present), or an ${wiki("Subsidiary_communications_authority", "SCA")} secondary subcarrier at 67 or 92 kHz. RDS station text appears in Decoded text.`,
  listen: "Tunes and plays as the signal arrives.",
  "camp-go": "Start camping on this frequency and mode. The speaker stays quiet until the channel is active.",
  "camp-stop": "Stop camping. A due schedule stays paused until you Camp again or leave and return to Camp.",
  hear: "Mode to demodulate. Camp needs an explicit mode; it does not guess.",
  freq: "Frequency to listen to or camp on.",
  noaa: `Listens to one ${wiki("NOAA_Weather_Radio", "NOAA weather radio")} channel so you can tell the radio is working.`,
  "known-channels": `Fixed ${wiki("Citizens_band_radio", "CB")}, ${wiki("General_Mobile_Radio_Service", "GMRS")}, ${wiki("NOAA_Weather_Radio", "NOAA weather")}, Marine VHF/HF, ${wiki("International_Space_Station", "ISS")} downlinks, ${wiki("Automatic_Packet_Reporting_System", "APRS")} / packet simplex, and ${wiki("FT8", "FT8")} / ${wiki("WSPR", "WSPR")} dial frequencies. Start with NOAA to check a new SDR. Open Packet for 2 m · 144.39 APRS or the 145.01 cluster, ISS for voice or APRS during a pass, Marine for channel 16, or FT8 / WSPR when you want that mode without scanning.`,
  signals: "Peaks from the last scan. Analyze re-scores a row with envelope-fitting codecs; Listen plays the current mode and frequency.",
  "col-mhz": `Frequency in megahertz. Click a value to copy it. See ${wiki("Radio_frequency", "radio frequency")}.`,
  "col-mode": "The kind of signal the scan guessed.",
  "col-conf": "How sure that mode guess is. Listening is the check.",
  "col-khz": `How wide the signal is, in kilohertz. See ${wiki("Bandwidth_(signal_processing)", "bandwidth")}.`,
  "col-snr": `How far the signal stands above the noise, in decibels. Bigger is cleaner. See ${wiki("Signal-to-noise_ratio", "signal-to-noise ratio")}.`,
  "col-source": `A ${wiki("Band_plan", "band plan")} label, such as a calling frequency or “FM broadcast.” It is not a station’s name.`,
  selected: "The frequency you are hearing or camping on, with live audio and decoded text.",
  "weather-map": `RF-only map of heard stations: ${wiki("Automatic_Packet_Reporting_System", "APRS")} weather and positions, plus digimode Maidenhead grids (FT8, JS8, WSPR, and free-text modes when a call sends a grid). Basemap is local Natural Earth land, lakes, rivers, and state/province lines (no internet tiles). Optional Day/night shade is estimated from solar geometry on this machine (offline). Set Home so pins show distance. Stale pins drop after about an hour.`,
  "map-daynight": `Shades the night side of Earth from the ${wiki("Solar_terminator", "solar terminator")}, computed locally from the clock (declination and equation of time). No internet required. The sun mark is the subsolar point. Handy for HF grey-line planning.`,
  "station-map-popout": `Opens a full-window station map you can drag to another screen. Same local basemap and RF-heard station list — no internet tiles.`,
  "station-map-home": `Your house location for the station map. Enter latitude/longitude or a Maidenhead grid (for example DM62). Pins and the legend show distance from this point.`,
  record: "Records the audio you are hearing. In Camp, only open-squelch audio is kept (quiet gaps are skipped). Stopping asks whether to download the MP3, then the temporary file is removed.",
  transcript: `Downloads ${wiki("Morse_code", "Morse")}, ${wiki("FT8", "FT8")}, ${wiki("Radio_Data_System", "RDS")}, and ${wiki("Speech_recognition", "speech")} text as XML, with the time and which decoder wrote each line.`,
  decoded: `Letters from ${wiki("Morse_code", "Morse")}, messages from ${wiki("FT8", "FT8")} / JS8 / ${wiki("WSPR", "WSPR")} / Olivia / JTTY / VarAC (xara/zara monitor), ${wiki("Speech_recognition", "speech")}, DMR talkgroup / radio ID / alias text, D-STAR callsigns / slow-data text, and broadcast-FM ${wiki("Radio_Data_System", "RDS")} name and radio text.`,
  "operating-mode": "Explore scans and listens with the audio on. Camp is the camping workspace: camping starts when you press Camp, or when a schedule window is due.",
  volume: "How loud this page plays the radio. Zero is mute — even when Camp squelch opens. Camping stays silent until there is activity, then uses this level.",
  squelch: "How strong a station must be before Camp opens the speaker on phone and CW (and Morse/speech with it). Digital modes ignore squelch so decode keeps running. Low is open; high stays quiet until a clear signal. Opens only after SNR clears the dashed line for a moment; closes soon after it falls back.",
  "camp-snr": `Scrolling ${wiki("Signal-to-noise_ratio", "SNR")} history for the camped channel (~10 samples/s, smoothed). Newer samples are on the right. The curve fills above the dashed squelch line when the gate would open.`,
  schedule: "Optional times to camp on. A due window can start camping while you are in Camp. You can also press Camp on a frequency and leave this empty.",
  "schedule-label": "A short name for this watch, such as NOAA.",
  "schedule-freq": "The frequency to tune when this entry is on.",
  "schedule-mode": "The mode to hear that frequency as. Camp does not guess.",
  "schedule-start": "Local start time. Leave this and the end empty to listen only when nothing else is scheduled.",
  "schedule-end": "Local end time. An end earlier than the start continues past midnight.",
  "schedule-days": "Leave every day unchecked to use this entry every day.",
  "schedule-save": "Saves this entry. A time that overlaps another entry is refused.",
  "schedule-policy": "While camping on a frequency you chose with Camp: stay there when a schedule starts, or switch to that schedule."
};
function placeTip(target) {
  const text = tips[target.dataset.tip];
  const tip = document.querySelector("#tip");
  if (!text || !tip) return;
  tip.innerHTML = text;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  let left = Math.min(Math.max(8, box.left), window.innerWidth - width - 8);
  let top = box.bottom + 8;
  if (top + height > window.innerHeight - 8) top = Math.max(8, box.top - height - 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function bindTips() {
  const tip = document.querySelector("#tip");
  if (!tip) return;
  const hoverDelayMs = 750;
  let hideTimer = 0;
  let showTimer = 0;
  let pending = null;
  const clearShow = () => {
    clearTimeout(showTimer);
    showTimer = 0;
    pending = null;
  };
  const hideSoon = () => {
    clearShow();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      tip.hidden = true;
    }, 160);
  };
  const showNow = (target) => {
    if (!target || !tips[target.dataset.tip]) return;
    clearTimeout(hideTimer);
    clearShow();
    placeTip(target);
  };
  const showAfterHover = (target) => {
    if (!target || !tips[target.dataset.tip]) return;
    if (pending === target && showTimer) return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    pending = target;
    showTimer = setTimeout(() => {
      showTimer = 0;
      pending = null;
      if (!tips[target.dataset.tip]) return;
      placeTip(target);
    }, hoverDelayMs);
  };
  document.addEventListener("mouseover", (event) => {
    const target = event.target.closest("[data-tip]");
    if (target) showAfterHover(target);
    else if (event.target.closest("#tip")) {
      clearTimeout(hideTimer);
      clearShow();
    }
  });
  document.addEventListener("mouseout", (event) => {
    const leaving = event.target.closest("[data-tip], #tip");
    const next = event.relatedTarget && event.relatedTarget.closest ? event.relatedTarget.closest("[data-tip], #tip") : null;
    if (leaving && leaving !== next) hideSoon();
  });
  document.addEventListener("focusin", (event) => showNow(event.target.closest("[data-tip]")));
  document.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (next && next.closest && next.closest("[data-tip], #tip")) return;
    hideSoon();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      clearShow();
      tip.hidden = true;
    }
  });
  window.addEventListener("scroll", () => {
    clearShow();
    tip.hidden = true;
  }, true);
}

function dayNames(days) {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  if (!days || days.length === 0 || days.length === 7) return "Every day";
  return days.map((day) => names[day] || "").filter(Boolean).join(" ");
}

function whenText(entry) {
  if (!entry.start) return "Any time";
  return `${entry.start}–${entry.end} · ${dayNames(entry.days)}`;
}

function renderSchedule(view) {
  scheduleView = view;
  if (view?.mode) operatingMode = view.mode === "camp" ? "camp" : "explore";
  paintModeSwitch();
  paintWorkspace();
  paintCampControls(view?.active ? { camp: { frequencyHz: view.active.frequencyHz } } : null);
  const note = document.querySelector("#schedule-note");
  note.hidden = !view?.note;
  note.textContent = view?.note || "";
  const policy = document.querySelector("#camp-policy");
  if (policy) policy.value = view?.yieldToSchedule ? "yield" : "hold";
  const squelch = document.querySelector("#camp-squelch");
  if (squelch && view && Number.isFinite(view.squelch) && document.activeElement !== squelch)
    squelch.value = String(view.squelch);
  const now = document.querySelector("#camp-now");
  const actions = document.querySelector("#camp-actions");
  const follow = document.querySelector("#camp-follow");
  const ignore = document.querySelector("#camp-ignore");
  const inCamp = operatingMode === "camp";
  if (inCamp && view?.now) {
    now.hidden = false;
    actions.hidden = false;
    const activeIsNow = view.active && view.active.id === "now";
    now.textContent = activeIsNow
      ? `Camping on ${mhzText(view.now.frequencyHz)} MHz ${modeLabel(view.now.mode)}`
      : `Returns to ${mhzText(view.now.frequencyHz)} MHz ${modeLabel(view.now.mode)} after the schedule`;
    follow.hidden = !view.due;
    ignore.hidden = !(view.active && view.active.id !== "now" && view.now);
  } else {
    now.hidden = true;
    actions.hidden = !(inCamp && (view?.due || view?.active || view?.now));
    follow.hidden = !(inCamp && view?.due);
    ignore.hidden = true;
  }
  const rows = document.querySelector("#schedule-rows");
  rows.innerHTML = "";
  const entries = view?.entries || [];
  document.querySelector("#schedule-empty").hidden = entries.length > 0;
  for (const entry of entries) {
    const row = document.createElement("tr");
    if (view.active && view.active.id === entry.id) row.className = "camp-on";
    row.innerHTML = `<td>${whenText(entry)}</td><td class="num">${mhzText(entry.frequencyHz)}</td><td>${modeLabel(entry.mode)}</td><td>${entry.label || ""}</td><td></td>`;
    const actions = row.lastElementChild;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "ghost";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => fillScheduleForm(entry));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ghost";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      api(`/api/camp/entries/${entry.id}`, { method: "DELETE" })
        .then((view) => {
          showError("");
          renderSchedule(view);
        })
        .catch((ex) => showError(ex.message));
    });
    actions.append(edit, document.createTextNode(" "), remove);
    rows.append(row);
  }
  paintFoldSummaries();
}

function fillScheduleForm(entry) {
  editingId = entry.id;
  document.querySelector("#camp-label").value = entry.label || "";
  document.querySelector("#camp-mhz").value = mhzText(entry.frequencyHz);
  document.querySelector("#camp-mode").value = entry.mode;
  document.querySelector("#camp-start").value = entry.start || "";
  document.querySelector("#camp-end").value = entry.end || "";
  document.querySelectorAll("#schedule-form .day-row input").forEach((box) => {
    box.checked = Array.isArray(entry.days) && entry.days.includes(Number(box.value));
  });
  document.querySelector("#camp-color").value = entry.colorCode == null ? "" : String(entry.colorCode);
  document.querySelector("#camp-slot").value = entry.slot == null ? "" : String(entry.slot);
  document.querySelector("#camp-tg").value = entry.talkgroup == null ? "" : String(entry.talkgroup);
  syncCampDmr();
  document.querySelector("#camp-save").textContent = "Save";
  document.querySelector("#camp-cancel").hidden = false;
}

function clearScheduleForm() {
  editingId = null;
  document.querySelector("#schedule-form").reset();
  document.querySelector("#camp-mhz").value = "162.550000";
  document.querySelector("#camp-mode").value = "nbfm";
  syncCampDmr();
  document.querySelector("#camp-save").textContent = "Add to schedule";
  document.querySelector("#camp-cancel").hidden = true;
}

function syncCampDmr() {
  document.querySelector("#camp-dmr").hidden = document.querySelector("#camp-mode").value !== "dmr";
}

function scheduleDraft() {
  const frequencyHz = Number(document.querySelector("#camp-mhz").value) * 1e6;
  const days = [...document.querySelectorAll("#schedule-form .day-row input:checked")].map((box) => Number(box.value));
  const body = {
    label: document.querySelector("#camp-label").value.trim(),
    frequencyHz,
    mode: document.querySelector("#camp-mode").value,
    start: document.querySelector("#camp-start").value,
    end: document.querySelector("#camp-end").value,
    days: days.length ? days : null
  };
  if (body.mode === "dmr") {
    const color = document.querySelector("#camp-color").value;
    const slot = document.querySelector("#camp-slot").value;
    const talkgroup = document.querySelector("#camp-tg").value.trim();
    if (color !== "") body.colorCode = Number(color);
    if (slot !== "") body.slot = Number(slot);
    if (talkgroup !== "") body.talkgroup = Number(talkgroup);
  }
  return body;
}

async function chooseMode(mode) {
  const view = await api("/api/camp/mode", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode })
  });
  showError("");
  renderSchedule(view);
  if (mode === "explore") {
    listenToken++;
    campPlayKey = "";
    stopLivePlayback();
    await api("/api/stop", { method: "POST" }).catch(() => {});
  }
  refreshStatus();
}

document.querySelector("#mode-explore").addEventListener("click", () => {
  chooseMode("explore").catch((ex) => showError(ex.message));
});
document.querySelector("#mode-camp").addEventListener("click", () => {
  chooseMode("camp").catch((ex) => showError(ex.message));
});
document.querySelector("#camp-go").addEventListener("click", () => {
  startCamp().catch((ex) => showError(ex.message));
});
document.querySelector("#camp-stop").addEventListener("click", () => {
  stopCamping().catch((ex) => showError(ex.message));
});
document.querySelector("#volume").addEventListener("input", () => {
  const value = document.querySelector("#volume").value;
  try { localStorage.setItem("agentic-sdr-volume", value); } catch { /* The slider still changes the level for this visit. */ }
  applyVolume();
  if (window.DeskPanels?.saveUiPrefs)
    DeskPanels.saveUiPrefs({ volume: Number(value) }).catch(() => {});
});
document.querySelector("#camp-squelch").addEventListener("input", () => {
  const value = Number(document.querySelector("#camp-squelch").value);
  if (campSnrHistory.length)
    drawCampSnrWaterfall(squelchThresholdDb(value));
  api("/api/camp/squelch", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ squelch: value })
  }).then((view) => {
    showError("");
    renderSchedule(view);
  }).catch((ex) => showError(ex.message));
});
document.querySelector("#camp-mode").addEventListener("change", syncCampDmr);
document.querySelector("#camp-cancel").addEventListener("click", clearScheduleForm);
document.querySelector("#camp-clear").addEventListener("click", () => {
  api("/api/camp/now", { method: "DELETE" })
    .then((view) => {
      showError("");
      renderSchedule(view);
    })
    .catch((ex) => showError(ex.message));
});
document.querySelector("#camp-policy").addEventListener("change", () => {
  const yieldToSchedule = document.querySelector("#camp-policy").value === "yield";
  api("/api/camp/policy", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ yieldToSchedule })
  }).then((view) => {
    showError("");
    renderSchedule(view);
  }).catch((ex) => showError(ex.message));
});
document.querySelector("#camp-follow").addEventListener("click", () => {
  api("/api/camp/follow-schedule", { method: "POST" })
    .then((view) => {
      showError("");
      renderSchedule(view);
    })
    .catch((ex) => showError(ex.message));
});
document.querySelector("#camp-ignore").addEventListener("click", () => {
  api("/api/camp/ignore-schedule", { method: "POST" })
    .then((view) => {
      showError("");
      renderSchedule(view);
    })
    .catch((ex) => showError(ex.message));
});
document.querySelector("#schedule-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const path = editingId ? `/api/camp/entries/${editingId}` : "/api/camp/entries";
  api(path, {
    method: editingId ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scheduleDraft())
  }).then((view) => {
    showError("");
    clearScheduleForm();
    renderSchedule(view);
  }).catch((ex) => showError(ex.message));
});

fillColorCodes();
fillHearModes();
loadVolume();
syncCampDmr();
paintWorkspace();
paintChannelWidth();
paintFoldSummaries();
bindTips();
rememberFolds();
wireStationMapChrome();
loadProcessorCatalog()
  .then(() => loadDefaultPipeline(document.querySelector("#listen-mode")?.value || "nbfm"))
  .catch(() => {});
refreshStatus();
loadRadios().catch((ex) => showError(ex.message));
setInterval(refreshStatus, 800);
