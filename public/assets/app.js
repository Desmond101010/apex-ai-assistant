import { renderKnowledgeSource } from "./knowledge-source-url.js";
import { escapeHtml } from "./html-escape.js";
import { canAutoStartMicrophone } from "./microphone-startup-policy.js";
import { createMediaStreamRegistry, createVoiceCaptureGuard } from "./voice-capture-guard.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const AWAKE_WINDOW_MS = 12_000;
const VAD_START_LEVEL = 0.028;
const VAD_SILENCE_MS = 520;
const VAD_MIN_RECORD_MS = 380;
const VAD_MAX_RECORD_MS = 5_000;
const KOKORO_VOICES = [
  ["bm_george", "British Male - George"],
  ["bm_lewis", "British Male - Lewis"],
  ["bm_daniel", "British Male - Daniel"],
  ["bm_fable", "British Male - Fable"],
  ["bf_alice", "British Female - Alice"],
  ["bf_emma", "British Female - Emma"],
  ["bf_isabella", "British Female - Isabella"],
  ["bf_lily", "British Female - Lily"],
  ["am_fenrir", "American Male - Fenrir"],
  ["am_michael", "American Male - Michael"],
  ["am_adam", "American Male - Adam"],
  ["am_onyx", "American Male - Onyx"],
  ["am_echo", "American Male - Echo"],
  ["am_eric", "American Male - Eric"],
  ["am_liam", "American Male - Liam"],
  ["af_bella", "American Female - Bella"],
  ["af_nicole", "American Female - Nicole"],
  ["af_sarah", "American Female - Sarah"],
  ["af_nova", "American Female - Nova"],
  ["af_river", "American Female - River"]
];
const voiceCaptureGuard = createVoiceCaptureGuard();
const microphoneStreams = createMediaStreamRegistry();
const VOICE_PRESETS = {
  "uk-deep": { kokoroVoice: "bm_george", kokoroSpeed: 0.92, voiceLang: "en-GB" },
  "uk-natural": { kokoroVoice: "bm_lewis", kokoroSpeed: 1, voiceLang: "en-GB" },
  "us-deep": { kokoroVoice: "am_fenrir", kokoroSpeed: 0.9, voiceLang: "en-US" },
  "us-natural": { kokoroVoice: "am_michael", kokoroSpeed: 1, voiceLang: "en-US" },
  commanding: { kokoroVoice: "am_onyx", kokoroSpeed: 0.88, voiceLang: "en-US" }
};
const SKILL_LIBRARY = [
  {
    title: "Open App",
    detail: "Launch approved desktop apps",
    category: "Tools",
    command: "open Chrome",
    sample: "Open Chrome"
  },
  {
    title: "Open Gmail",
    detail: "Launch Gmail in the browser",
    category: "Tools",
    command: "open Gmail",
    sample: "Open Gmail"
  },
  {
    title: "Check Mail",
    detail: "Recognize inbox and unread-mail commands",
    category: "Tools",
    command: "check my unread Gmail",
    sample: "Check my unread Gmail"
  },
  {
    title: "Draft Mail",
    detail: "Prepare email replies and messages",
    category: "Tools",
    command: "draft an email",
    sample: "Draft an email"
  },
  {
    title: "Open WhatsApp",
    detail: "Launch WhatsApp Web",
    category: "Tools",
    command: "open WhatsApp",
    sample: "Open WhatsApp"
  },
  {
    title: "Open Social Tools",
    detail: "Launch Facebook, Instagram, TikTok, and more",
    category: "Tools",
    command: "open Instagram",
    sample: "Open Instagram"
  },
  {
    title: "Copy Text",
    detail: "Prepare text for typing or sending",
    category: "Tools",
    command: "copy this: Hello, I will reply soon.",
    sample: "Copy this: Hello, I will reply soon."
  },
  {
    title: "Create Task",
    detail: "Add a task to your list",
    category: "Productivity",
    view: "tasks",
    sample: "Add a task to review the API"
  },
  {
    title: "Save Note",
    detail: "Store useful memory",
    category: "Memory",
    view: "notes",
    sample: "Remember that APEX can route commands"
  },
  {
    title: "Learn Knowledge",
    detail: "Save supervised facts and research targets",
    category: "Memory",
    command: "learn about battery health",
    sample: "Learn about battery health"
  },
  {
    title: "Set Reminder",
    detail: "Schedule a reminder",
    category: "Time",
    view: "reminders",
    sample: "Remind me tomorrow to test APEX"
  },
  {
    title: "Search Memory",
    detail: "Find tasks, notes, reminders, and chats",
    category: "Memory",
    command: "what was I working on?",
    sample: "What was I working on?"
  },
  {
    title: "Search Files",
    detail: "Look through project files",
    category: "Project",
    command: "find the file with server code",
    sample: "Find the file with server code"
  },
  {
    title: "Start Planner",
    detail: "Break a goal into steps",
    category: "Agent",
    command: "I want to organize my project",
    sample: "I want to organize my project"
  },
  {
    title: "Run Plan Step",
    detail: "Execute the active plan safely",
    category: "Agent",
    command: "start the plan",
    sample: "Start the plan"
  },
  {
    title: "Show Activity",
    detail: "Review what APEX has done",
    category: "Control",
    view: "activity",
    sample: "Show activity"
  },
  {
    title: "Voice Mode",
    detail: "Open voice command interface",
    category: "Voice",
    view: "voice",
    sample: "APEX wake up"
  },
  {
    title: "Training",
    detail: "Debug wake words and phrases",
    category: "Voice",
    view: "training",
    sample: "hello APEX"
  },
  {
    title: "Work Mode",
    detail: "Open coding setup and tasks",
    category: "Routine",
    command: "work mode",
    sample: "Work mode"
  }
];
const state = {
  settings: {
    assistantName: "APEX",
    userName: "You",
    theme: "dark",
    voiceRepliesEnabled: true,
    voiceResponseMode: "full",
    voiceName: "",
    voiceLang: "",
    voiceRate: 1,
    voicePitch: 1,
    voiceShowDetails: false,
    voiceStayOnPage: true,
    voiceOrbSize: 1,
    voiceOrbSensitivity: 1,
    agentEnabled: true,
    apexBrainEnabled: true,
    selfLearningEnabled: false,
    selfLearningAutoSave: false,
    selfLearningTopics: ["AI assistants", "Windows automation", "programming", "voice recognition"],
    selfLearningIntervalMinutes: 720,
    lastSelfLearningAt: null,
    aiProvider: "openai",
    aiModel: "gpt-5",
    autoApproveTools: true,
    allowedComputerActions: [],
    availableComputerActions: [],
    availableAiProviders: [],
    availableAiModels: [],
    availablePluginSlots: [],
    pluginSlots: [],
    accentCorrections: [],
    ttsProvider: "system",
    kokoroUrl: "http://127.0.0.1:8880",
    kokoroVoice: "bm_george",
    kokoroSpeed: 1,
    requireWakeWord: true,
    wakeName: "APEX",
    wakeAliases: ["apex", "a pecs", "a pecks", "apecs", "a pax"],
    addressNames: ["Boss", "Master,", "Sir",  "Director", "userName"]
  },
  tasks: [],
  notes: [],
  reminders: [],
  knowledge: [],
  history: [],
  activity: [],
  metrics: null,
  metricsError: null,
  learningStatus: null,
  planner: {
    active: false,
    goal: "",
    domain: "general",
    status: "idle",
    steps: [],
    needs: []
  },
  voices: [],
  recognition: null,
  recognitionGeneration: null,
  mediaStream: null,
  mediaRecorder: null,
  interruptRecorder: null,
  mediaChunks: [],
  interruptChunks: [],
  audioContext: null,
  audioSource: null,
  analyser: null,
  analyserData: null,
  speechAudio: null,
  speechAudioUrl: "",
  speechPlaybackContext: null,
  speechPlaybackFrame: null,
  voiceDiagnostics: {
    mic: "ready",
    transcription: "ready",
    kokoro: "standby",
    lastError: ""
  },
  voiceContext: {
    topic: "",
    lastUser: "",
    lastAssistant: "",
    updatedAt: 0
  },
  voiceDebug: {
    heard: "Waiting...",
    wake: "none",
    intent: "none",
    action: "none",
    status: "idle"
  },
  listening: false,
  microphoneConsent: false,
  microphoneMuted: true,
  microphoneStartupSafe: false,
  microphoneGeneration: 0,
  microphoneError: "",
  awake: false,
  speaking: false,
  resumeVoiceAfterSpeech: false,
  restartingVoice: false,
  voiceRestartTimer: null,
  voiceCaptureTimer: null,
  voiceActivityFrame: null,
  voiceDisabledByTyping: false,
  transcribingVoice: false,
  checkingInterrupt: false,
  interruptTimer: null,
  interruptedSpeech: false,
  speechStartedAt: 0,
  lastSpeechAt: 0,
  awakeTimer: null,
  speechPulseTimer: null,
  voiceOrbPosition: { x: 0, y: 0 },
  voiceOrbDrag: null,
  knowledgeQuery: "",
  knowledgeFilter: "all",
  currentView: "home"
};

const icons = {
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>',
  trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
  doc: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  bell: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/></svg>',
  mic: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/></svg>'
};

const ORB_VERTEX_SHADER = `
  attribute vec2 aPosition;
  varying vec2 vUv;

  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const ORB_FRAGMENT_SHADER = `
  precision highp float;

  uniform float uTime;
  uniform float uAmp;
  uniform float uMode;
  uniform vec2 uResolution;
  varying vec2 vUv;

  mat2 rotate2d(float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return mat2(c, -s, s, c);
  }

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
    p3 += dot(p3, p3.yxz + 19.19);
    return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
  }

  float snoise3(vec3 p) {
    const float K1 = 0.333333333;
    const float K2 = 0.166666667;
    vec3 i = floor(p + (p.x + p.y + p.z) * K1);
    vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
    vec3 e = step(vec3(0.0), d0 - d0.yzx);
    vec3 i1 = e * (1.0 - e.zxy);
    vec3 i2 = 1.0 - e.zxy * (1.0 - e);
    vec3 d1 = d0 - (i1 - K2);
    vec3 d2 = d0 - (i2 - K1);
    vec3 d3 = d0 - 0.5;
    vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
    vec4 n = h * h * h * h * vec4(
      dot(d0, hash33(i)),
      dot(d1, hash33(i + i1)),
      dot(d2, hash33(i + i2)),
      dot(d3, hash33(i + 1.0))
    );
    return dot(vec4(31.316), n);
  }

  void main() {
    vec2 center = uResolution * 0.5;
    float size = min(uResolution.x, uResolution.y);
    vec2 uv = (vUv * uResolution - center) / size * 2.0;
    uv *= rotate2d(uTime * (-0.22 - uAmp * 0.42));

    float len = length(uv);
    float noise = snoise3(vec3(uv * (1.05 + uAmp * 0.85), uTime * (0.38 + uAmp * 0.8))) * 0.5 + 0.5;
    float pulse = sin(uTime * 1.5) * 0.018 + uAmp * 0.14;
    float radius = mix(0.22 + pulse, 0.74 + pulse, noise * 0.45);
    float shell = smoothstep(radius + 0.02, radius - 0.04, len);
    float inner = smoothstep(0.12, 0.58 + uAmp * 0.16, len);
    float rim = smoothstep(0.86 + uAmp * 0.08, 0.25, len);

    float angle = atan(uv.y, uv.x);
    float sweep = cos(angle * 2.0 - uTime * (2.2 + uAmp * 3.0)) * 0.5 + 0.5;
    vec3 blue = vec3(0.12, 0.74, 1.0);
    vec3 violet = vec3(0.34, 0.28, 1.0);
    vec3 cyan = vec3(0.0, 1.0, 0.86);
    vec3 amber = vec3(1.0, 0.54, 0.18);
    vec3 color = mix(blue, violet, noise);
    color = mix(color, cyan, sweep * 0.55);
    color = mix(color, amber, uAmp * 0.22);

    vec2 sparkPos = vec2(cos(-uTime * 1.35), sin(-uTime * 1.35)) * (0.34 + uAmp * 0.18);
    float spark = 0.018 / max(distance(uv, sparkPos), 0.018);
    float glow = 0.045 / max(abs(len - (0.48 + uAmp * 0.08)), 0.045);
    float alpha = clamp((shell * inner * rim) + glow * 0.14 + spark * 0.08, 0.0, 1.0);

    color = color * (0.28 + shell * 1.25 + glow * 0.26 + spark * 0.35);
    color += vec3(0.04, 0.7, 1.0) * uAmp * (0.25 + shell);
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), alpha);
  }
`;

const Orb = {
  targets: [],
  amp: 0,
  target: 0,
  mode: "idle",
  tick: 0,
  mount(element) {
    if (!element) return;
    element.replaceChildren();
    const canvas = document.createElement("canvas");
    canvas.className = "orb-canvas";
    element.append(canvas);
    this.targets.push({ element, canvas, renderer: this.createRenderer(canvas) });
  },
  createRenderer(canvas) {
    const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: false });
    if (!gl) return null;

    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.warn(gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vertex = compile(gl.VERTEX_SHADER, ORB_VERTEX_SHADER);
    const fragment = compile(gl.FRAGMENT_SHADER, ORB_FRAGMENT_SHADER);
    if (!vertex || !fragment) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn(gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    return {
      gl,
      program,
      buffer,
      position: gl.getAttribLocation(program, "aPosition"),
      time: gl.getUniformLocation(program, "uTime"),
      amp: gl.getUniformLocation(program, "uAmp"),
      mode: gl.getUniformLocation(program, "uMode"),
      resolution: gl.getUniformLocation(program, "uResolution")
    };
  },
  setMode(mode) {
    this.mode = mode;
  },
  pulse(value) {
    const sensitivity = Number(state.settings.voiceOrbSensitivity) || 1;
    this.target = Math.max(this.target, Math.min(1, value * sensitivity));
  },
  loop() {
    this.tick += 0.03;
    const idle = this.mode === "idle" ? (Math.sin(this.tick) * 0.5 + 0.5) * 0.18 : 0.05;
    this.target = Math.max(this.target * 0.88, idle);
    this.amp += (this.target - this.amp) * 0.24;
    const active = this.mode !== "idle";
    const modeValue = this.mode === "speaking" ? 1 : this.mode === "thinking" ? 0.72 : this.mode === "listening" ? 0.45 : 0.18;

    this.targets.forEach((target) => {
      this.renderTarget(target, modeValue);
      if (target.core) {
        target.core.style.transform = `scale(${1 + this.amp * 0.22})`;
        target.core.style.boxShadow = `0 0 ${50 + this.amp * 80}px rgba(38,198,245,${0.5 + this.amp * 0.4}), 0 0 ${120 + this.amp * 120}px rgba(38,198,245,0.35)`;
      }
      target.element.classList.toggle("orb-active", active);
    });

    requestAnimationFrame(() => this.loop());
  },
  renderTarget(target, modeValue) {
    const renderer = target.renderer;
    if (!renderer) return;
    const { gl, program, buffer, position, time, amp, mode, resolution } = renderer;
    const rect = target.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(rect.width * dpr));
    const height = Math.max(1, Math.floor(rect.height * dpr));
    if (target.canvas.width !== width || target.canvas.height !== height) {
      target.canvas.width = width;
      target.canvas.height = height;
      gl.viewport(0, 0, width, height);
    }

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(time, this.tick * 8);
    gl.uniform1f(amp, Math.min(1, this.amp));
    gl.uniform1f(mode, modeValue);
    gl.uniform2f(resolution, width, height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
};

function setupVoiceOrbDrag() {
  const orb = $("#voiceOrb");
  const stage = orb?.closest(".voice-stage");
  if (!orb || !stage) return;

  loadVoiceOrbPosition();
  applyVoiceOrbPosition();
  orb.setAttribute("title", "Drag to move APEX orb");

  orb.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    orb.setPointerCapture?.(event.pointerId);
    orb.classList.add("dragging");
    state.voiceOrbDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: state.voiceOrbPosition.x,
      originY: state.voiceOrbPosition.y
    };
  });

  orb.addEventListener("pointermove", (event) => {
    const drag = state.voiceOrbDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = {
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY
    };
    state.voiceOrbPosition = clampVoiceOrbPosition(next);
    applyVoiceOrbPosition();
  });

  const finishDrag = (event) => {
    const drag = state.voiceOrbDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    orb.releasePointerCapture?.(event.pointerId);
    orb.classList.remove("dragging");
    state.voiceOrbDrag = null;
    saveVoiceOrbPosition();
  };

  orb.addEventListener("pointerup", finishDrag);
  orb.addEventListener("pointercancel", finishDrag);
  window.addEventListener("resize", () => {
    state.voiceOrbPosition = clampVoiceOrbPosition(state.voiceOrbPosition);
    applyVoiceOrbPosition();
  });
}

function loadVoiceOrbPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem("apexVoiceOrbPosition") || "null");
    if (!saved || typeof saved.x !== "number" || typeof saved.y !== "number") return;
    state.voiceOrbPosition = clampVoiceOrbPosition(saved);
  } catch {}
}

function saveVoiceOrbPosition() {
  localStorage.setItem("apexVoiceOrbPosition", JSON.stringify(state.voiceOrbPosition));
}

function applyVoiceOrbPosition() {
  const orb = $("#voiceOrb");
  if (!orb) return;
  orb.style.transform = `translate(${state.voiceOrbPosition.x}px, ${state.voiceOrbPosition.y}px)`;
}

function resetVoiceOrbPosition() {
  state.voiceOrbPosition = { x: 0, y: 0 };
  applyVoiceOrbPosition();
  saveVoiceOrbPosition();
  toast("Voice orb centered");
}

function applyVoiceOrbSettings() {
  const scale = clampNumber(state.settings.voiceOrbSize ?? 1, 1, 0.7, 1.5);
  document.documentElement.style.setProperty("--voice-orb-scale", String(scale));
  state.voiceOrbPosition = clampVoiceOrbPosition(state.voiceOrbPosition);
  applyVoiceOrbPosition();
}

function clampVoiceOrbPosition(position) {
  const orb = $("#voiceOrb");
  const stage = orb?.closest(".voice-stage");
  if (!orb || !stage) return { x: 0, y: 0 };
  const stageRect = stage.getBoundingClientRect();
  const orbRect = orb.getBoundingClientRect();
  const maxX = Math.max(0, (stageRect.width - orbRect.width) / 2);
  const maxY = Math.max(0, (stageRect.height - orbRect.height) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, position.x)),
    y: Math.max(-maxY, Math.min(maxY, position.y))
  };
}

boot();

async function boot() {
  Orb.mount($("#homeOrb"));
  $("#voiceOrb")?.classList.add("small");
  Orb.mount($("#voiceOrb"));
  setupVoiceOrbDrag();
  Orb.loop();
  setupEvents();
  setupVoice();

  try {
    await loadSettings();
    const micPreferences = await window.zeusWindow?.microphoneState?.();
    if (micPreferences) {
      state.microphoneConsent = micPreferences.consentGranted === true;
      state.microphoneMuted = micPreferences.muted !== false;
      state.microphoneStartupSafe = micPreferences.startupSafe === true;
    } else {
      state.microphoneConsent = localStorage.getItem("apex-microphone-consent") === "granted";
      state.microphoneMuted = localStorage.getItem("apex-microphone-muted") !== "false";
      state.microphoneStartupSafe = false;
    }
    await loadAccentCorrections();
    applySettings();
    await prepareStartupVoice();
    greetOnStartup();
    await Promise.all([refreshData(), loadHistory(), loadActivity(), loadMetrics(), loadLearningStatus()]);
    renderAll();
    toast("APEX online");
  } catch (error) {
    applySettings();
    renderAll();
    toast(error.message || "APEX API is not ready");
  }

  refreshKokoroStatus();
  warmKokoroOnLaunch();
  renderMicrophoneControl();
  if (canAutoStartMicrophone({
    alwaysListen: state.settings.alwaysListen,
    consentGranted: state.microphoneConsent,
    muted: state.microphoneMuted,
    startupSafety: { valid: state.microphoneStartupSafe, autoListenAllowed: state.microphoneStartupSafe }
  }) && !state.listening) {
    voiceCaptureGuard.activate();
    setTimeout(() => startVoiceInput(), 50);
  }
  setInterval(async () => {
    await loadMetrics();
    renderStatus();
  }, 10_000);
}

function greetOnStartup() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const name = addressName();
  const message = conversationalChoice([
    `${greeting}, ${name}. APEX is online. How are you doing today?`,
    `Welcome, ${name}. APEX is online. How are you feeling today?`,
    `Welcome back, ${name}. I am ready. How are you doing?`
  ]);
  addChatMessage("assistant", message);
  setVoiceDebug({ heard: "Startup", wake: "ready", intent: "startup_greeting", action: "greet_user", status: "completed" });
  speak(message);
}

async function prepareStartupVoice() {
  if (state.settings.ttsProvider !== "kokoro") return;
  await Promise.race([
    warmKokoro({ quiet: true }),
    new Promise((resolve) => setTimeout(resolve, 900))
  ]);
}

function conversationalChoice(options) {
  return options[Math.floor(Math.random() * options.length)];
}

function setupEvents() {
  document.addEventListener("click", async (event) => {
    const nav = event.target.closest(".nav-item[data-view], .view-all[data-view], .qa[data-view]");
    if (nav) {
      activateView(nav.dataset.view);
      return;
    }

    const action = event.target.closest("[data-action]");
    if (action) {
      await runAction(action.dataset.action);
      return;
    }

    const add = event.target.closest("[data-add]");
    if (add) {
      await addItem(add.dataset.add);
      return;
    }

    const taskToggle = event.target.closest("[data-toggle-task]");
    if (taskToggle) {
      await updateTask(taskToggle.dataset.toggleTask, { completed: !isTaskDone(taskToggle.dataset.toggleTask) });
      return;
    }

    const taskDelete = event.target.closest("[data-del-task]");
    if (taskDelete) {
      await deleteRecord("tasks", taskDelete.dataset.delTask);
      return;
    }

    const noteDelete = event.target.closest("[data-del-note]");
    if (noteDelete) {
      await deleteRecord("notes", noteDelete.dataset.delNote);
      return;
    }

    const knowledgeApprove = event.target.closest("[data-approve-knowledge]");
    if (knowledgeApprove) {
      await approveKnowledge(knowledgeApprove.dataset.approveKnowledge);
      return;
    }

    const knowledgeImportant = event.target.closest("[data-important-knowledge]");
    if (knowledgeImportant) {
      await toggleImportantKnowledge(knowledgeImportant.dataset.importantKnowledge);
      return;
    }

    const knowledgeEdit = event.target.closest("[data-edit-knowledge]");
    if (knowledgeEdit) {
      await editKnowledge(knowledgeEdit.dataset.editKnowledge);
      return;
    }

    const knowledgeDelete = event.target.closest("[data-del-knowledge]");
    if (knowledgeDelete) {
      await deleteRecord("knowledge", knowledgeDelete.dataset.delKnowledge);
      return;
    }

    const reminderToggle = event.target.closest("[data-toggle-rem]");
    if (reminderToggle) {
      await toggleReminder(reminderToggle.dataset.toggleRem);
      return;
    }

    const reminderDelete = event.target.closest("[data-del-rem]");
    if (reminderDelete) {
      await deleteRecord("reminders", reminderDelete.dataset.delRem);
      return;
    }

    const chip = event.target.closest("[data-prompt]");
    if (chip) {
      $("#homePrompt").value = `${chip.dataset.prompt} `;
      $("#homePrompt").focus();
      return;
    }

    const skillView = event.target.closest("[data-skill-view]");
    if (skillView) {
      activateView(skillView.dataset.skillView);
      return;
    }

    const skillCommand = event.target.closest("[data-skill-command]");
    if (skillCommand) {
      await sendToAPEX(skillCommand.dataset.skillCommand);
      return;
    }

    const skillSample = event.target.closest("[data-skill-sample]");
    if (skillSample) {
      activateView("chat");
      $("#chatPrompt").value = skillSample.dataset.skillSample;
      $("#chatPrompt").focus();
      return;
    }

    const voiceTest = event.target.closest("[data-voice-test]");
    if (voiceTest) {
      runVoiceTrainingPhrase(voiceTest.dataset.voiceTest);
      return;
    }

    const toggle = event.target.closest("[data-toggle]");
    if (toggle) {
      await handleSettingToggle(toggle);
    }
  });

  document.addEventListener("change", async (event) => {
    const toolToggle = event.target.closest("[data-tool-toggle]");
    if (toolToggle) {
      await toggleToolConnection(toolToggle.dataset.toolToggle, toolToggle.checked);
      return;
    }

    const pluginStatus = event.target.closest("[data-plugin-status]");
    if (pluginStatus) {
      await updatePluginSlot(pluginStatus.dataset.pluginStatus, pluginStatus.value);
    }
  });

  $("#homeSend")?.addEventListener("click", () => sendPrompt("#homePrompt"));
  $("#chatSend")?.addEventListener("click", () => sendPrompt("#chatPrompt"));
  $("#clearChat")?.addEventListener("click", clearChat);
  $("#clearActivity")?.addEventListener("click", clearActivity);
  $("#voiceMic")?.addEventListener("click", toggleVoiceInput);
  $("#chatMic")?.addEventListener("click", toggleVoiceInput);
  $("#globalMicToggle")?.addEventListener("click", toggleVoiceInput);
  $("#themeBtn")?.addEventListener("click", () => saveSettings({ theme: isLight() ? "dark" : "light" }));
  $("#bellBtn")?.addEventListener("click", () => activateView("reminders"));
  $("#userBtn")?.addEventListener("click", () => activateView("settings"));
  $("#setName")?.addEventListener("change", (event) => saveSettings({ userName: event.target.value.trim() || "You" }));
  $("#setVoiceResponseMode")?.addEventListener("change", (event) => saveSettings({ voiceResponseMode: event.target.value }));
  $("#voiceSelect")?.addEventListener("change", (event) => {
    if (event.target.value === "__kokoro__") {
      saveSettings({ ttsProvider: "kokoro" });
      return;
    }
    saveSettings({ ttsProvider: "system", voiceName: event.target.value });
  });
  $("#setMode")?.addEventListener("change", (event) => saveSettings({ assistantMode: event.target.value }));
  $("#setAiProvider")?.addEventListener("change", async (event) => {
    const provider = event.target.value || "openai";
    const nextModel = firstModelForProvider(provider)?.id || state.settings.aiModel || "gpt-5";
    await saveSettings({ aiProvider: provider, aiModel: nextModel });
  });
  $("#setAiModel")?.addEventListener("change", (event) => {
    if (event.target.value === "__custom__") {
      $("#setCustomAiModel")?.focus();
      return;
    }
    saveSettings({ aiModel: event.target.value });
  });
  $("#setCustomAiModel")?.addEventListener("change", (event) => {
    const value = event.target.value.trim();
    if (value) saveSettings({ aiModel: value });
  });
  $("#knowledgeSearch")?.addEventListener("input", (event) => {
    state.knowledgeQuery = event.target.value.trim().toLowerCase();
    renderKnowledge();
  });
  $("#knowledgeFilter")?.addEventListener("change", (event) => {
    state.knowledgeFilter = event.target.value || "all";
    renderKnowledge();
  });
  $("#setLearningTopics")?.addEventListener("change", (event) => saveSettings({ selfLearningTopics: splitCsv(event.target.value) }));
  $("#setLearningInterval")?.addEventListener("change", (event) => saveSettings({ selfLearningIntervalMinutes: Number(event.target.value) || 720 }));
  $("#setWakeName")?.addEventListener("change", (event) => saveSettings({ wakeName: event.target.value.trim() || "APEX" }));
  $("#setAddressNames")?.addEventListener("change", (event) => saveSettings({ addressNames: splitCsv(event.target.value) }));
  $("#setVoiceLang")?.addEventListener("change", (event) => saveSettings({ voiceLang: event.target.value }));
  $("#setVoiceRate")?.addEventListener("change", (event) => saveSettings({ voiceRate: clampVoiceNumber(event.target.value, 1) }));
  $("#setVoicePitch")?.addEventListener("change", (event) => saveSettings({ voicePitch: clampVoiceNumber(event.target.value, 1) }));
  $("#setVoiceOrbSize")?.addEventListener("input", (event) => {
    state.settings.voiceOrbSize = clampNumber(event.target.value, 1, 0.7, 1.5);
    applyVoiceOrbSettings();
  });
  $("#setVoiceOrbSize")?.addEventListener("change", (event) => saveSettings({ voiceOrbSize: clampNumber(event.target.value, 1, 0.7, 1.5) }));
  $("#setVoiceOrbSensitivity")?.addEventListener("input", (event) => {
    state.settings.voiceOrbSensitivity = clampNumber(event.target.value, 1, 0.5, 2);
  });
  $("#setVoiceOrbSensitivity")?.addEventListener("change", (event) => saveSettings({ voiceOrbSensitivity: clampNumber(event.target.value, 1, 0.5, 2) }));
  $("#setTtsProvider")?.addEventListener("change", (event) => saveSettings({ ttsProvider: event.target.value }));
  $("#setKokoroUrl")?.addEventListener("change", (event) => saveSettings({ kokoroUrl: event.target.value.trim() || "http://127.0.0.1:8880" }));
  $("#setKokoroVoice")?.addEventListener("change", (event) => saveSettings({ kokoroVoice: event.target.value.trim() || "bm_george" }));
  $("#setKokoroSpeed")?.addEventListener("change", (event) => saveSettings({ kokoroSpeed: clampNumber(event.target.value, 1, 0.5, 2) }));
  $("#setVoicePreset")?.addEventListener("change", (event) => applyVoicePreset(event.target.value));
  $("#minimizeWindow")?.addEventListener("click", () => window.zeusWindow?.minimize());
  $("#maximizeWindow")?.addEventListener("click", () => window.zeusWindow?.maximize());
  $("#closeWindow")?.addEventListener("click", () => window.zeusWindow?.close());

  ["#homePrompt", "#chatPrompt", "#globalSearch", "#taskInput", "#noteInput", "#reminderInput"].forEach((selector) => {
    $(selector)?.addEventListener("keydown", (event) => {
      if (["#homePrompt", "#chatPrompt"].includes(selector) && event.key.length === 1) disableVoiceForTyping();
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (selector === "#taskInput") addItem("tasks");
      else if (selector === "#noteInput") addItem("notes");
      else if (selector === "#reminderInput") addItem("reminders");
      else sendPrompt(selector);
    });
  });

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      $("#globalSearch")?.focus();
    }
  });
}

function setupVoice() {
  loadVoices();
  window.speechSynthesis?.addEventListener("voiceschanged", loadVoices);

  if (!SpeechRecognition) {
    setVoiceStatus(canUseLocalVoice() ? "READY" : "VOICE LIMITED");
    return;
  }
  state.recognition = null;
}

function createSpeechRecognition(generation) {
  if (!SpeechRecognition) return null;
  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = state.settings.voiceLang || navigator.language || "en-US";
  recognition.onresult = (event) => {
    if (state.recognition !== recognition || state.microphoneMuted || !voiceCaptureGuard.isCurrent(generation) || !state.listening) return;
    handleVoiceResult(event, generation);
  };
  recognition.onerror = (event) => {
    if (state.recognition !== recognition || state.microphoneMuted || !voiceCaptureGuard.isCurrent(generation)) return;
    $("#voiceTranscript").textContent = event.error ? `Recognition issue: ${event.error}` : "";
    restartVoiceInput();
  };
  recognition.onend = () => {
    if (state.recognition === recognition && !state.microphoneMuted && voiceCaptureGuard.isCurrent(generation)) restartVoiceInput();
  };
  return recognition;
}

async function loadSettings() {
  const response = await api("/api/settings");
  state.settings = { ...state.settings, ...response.data };
}

async function refreshData() {
  const [tasks, notes, reminders, knowledge] = await Promise.all([
    api("/api/tasks"),
    api("/api/notes"),
    api("/api/reminders"),
    api("/api/knowledge")
  ]);
  state.tasks = tasks.data ?? [];
  state.notes = notes.data ?? [];
  state.reminders = reminders.data ?? [];
  state.knowledge = knowledge.data ?? [];
}

async function loadHistory() {
  const response = await api("/api/assistant/history");
  state.history = response.data ?? [];
}

async function loadActivity() {
  const response = await api("/api/activity");
  state.activity = response.data ?? [];
}

async function loadMetrics() {
  try {
    state.metrics = (await api("/api/metrics")).data;
    state.metricsError = null;
    state.planner = state.metrics?.planner ?? state.planner;
  } catch (error) {
    state.metrics = null;
    const status = Number.isInteger(error?.status) ? error.status : null;
    const code = typeof error?.code === "string" && /^[a-z0-9_]{1,64}$/i.test(error.code)
      ? error.code
      : status === null ? "network_error" : "request_failed";
    state.metricsError = status === null ? "No response" : `HTTP ${status} · ${code}`;
    console.warn("[APEX] Metrics request failed", { status, code });
    renderStatus();
  }
}

async function loadLearningStatus() {
  try {
    state.learningStatus = (await api("/api/learning/status")).data;
  } catch {
    state.learningStatus = null;
  }
}

async function loadAccentCorrections() {
  try {
    const response = await api("/api/language/corrections");
    state.settings.accentCorrections = response.data?.replacements ?? [];
  } catch {
    state.settings.accentCorrections = [];
  }
}

function renderAll() {
  renderNames();
  renderChat();
  renderTasks();
  renderNotes();
  renderReminders();
  renderMemory();
  renderKnowledge();
  renderActivity();
  renderCenter();
  renderSkills();
  renderSettingsPanels();
  renderStatus();
  renderPlanner();
  renderVoiceDiagnostics();
  renderVoiceContext();
  renderVoiceDebug();
  updateBadges();
}

function renderNames() {
  const name = state.settings.userName || "You";
  $("#userName").textContent = name;
  $("#heroName").textContent = `${name}.`;
  $("#setName").value = name;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good Morning" : hour < 18 ? "Good Afternoon" : "Good Evening";
  $(".user-chip .meta small").textContent = greeting;
  const heroTitle = $(".hero-copy h2");
  if (heroTitle?.firstChild) heroTitle.firstChild.textContent = `${greeting},`;
  document.title = `${state.settings.assistantName || "APEX"} - Your AI Assistant`;
}

function renderChat() {
  const chat = $("#chatMessages");
  chat.replaceChildren();
  state.history.forEach((message) => addChatMessage(message.role, message.content ?? message.text ?? "", false));
}

function renderTasks() {
  const full = $("#taskList");
  const mini = $("#todayList");
  full.replaceChildren();
  mini.replaceChildren();

  if (!state.tasks.length) full.append(empty("No tasks yet. Add one above."));
  state.tasks.forEach((task) => full.append(taskNode(task, false)));

  const todayTasks = state.tasks.slice(0, 3);
  if (!todayTasks.length) mini.append(empty("All clear."));
  todayTasks.forEach((task) => mini.append(taskNode(task, true)));
}

function renderNotes() {
  const full = $("#noteList");
  const mini = $("#recentNotes");
  full.replaceChildren();
  mini.replaceChildren();

  if (!state.notes.length) full.append(empty("No notes yet."));
  state.notes.forEach((note) => full.append(noteNode(note, false)));

  const recent = state.notes.slice(0, 3);
  if (!recent.length) mini.append(empty("No notes."));
  recent.forEach((note) => mini.append(noteNode(note, true)));
}

function renderReminders() {
  const full = $("#reminderList");
  const mini = $("#recentReminders");
  full.replaceChildren();
  mini.replaceChildren();

  if (!state.reminders.length) full.append(empty("No reminders yet."));
  state.reminders.forEach((reminder) => full.append(reminderNode(reminder, false)));

  const recent = state.reminders.slice(0, 3);
  if (!recent.length) mini.append(empty("No reminders."));
  recent.forEach((reminder) => mini.append(reminderNode(reminder, true)));
}

function renderMemory() {
  const memory = $("#memoryList");
  const items = [
    ...state.tasks.map((item) => ({ title: item.title, meta: `Task - ${item.priority ?? "normal"}` })),
    ...state.notes.map((item) => ({ title: item.title, meta: item.content })),
    ...state.reminders.map((item) => ({ title: item.title, meta: formatDate(item.dueAt) })),
    ...state.knowledge.map((item) => ({ title: item.title, meta: `Knowledge - ${item.status ?? "approved"}${item.source ? ` - ${item.source}` : ""}` })),
    ...state.history.slice(-8).map((item) => ({ title: item.content ?? item.text, meta: item.role }))
  ];
  memory.replaceChildren();
  if (!items.length) memory.append(empty("APEX memory is empty."));
  items.slice(0, 40).forEach((item) => memory.append(listNode(item.title, item.meta)));
}

function renderKnowledge() {
  const list = $("#knowledgeList");
  if (!list) return;
  const query = state.knowledgeQuery || "";
  const filter = state.knowledgeFilter || "all";
  const items = state.knowledge
    .filter((item) => {
      const text = [item.title, item.summary, item.source, item.status, ...(item.tags ?? [])].join(" ").toLowerCase();
      const source = item.learning?.mode || (item.source ? "web" : "manual");
      const matchesQuery = !query || text.includes(query);
      const matchesFilter =
        filter === "all" ||
        item.status === filter ||
        (filter === "important" && item.important) ||
        (filter === "self" && item.learning?.mode === "self") ||
        (filter === "web" && (source === "web" || Boolean(item.source)));
      return matchesQuery && matchesFilter;
    })
    .sort((a, b) => Number(Boolean(b.important)) - Number(Boolean(a.important)) || new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));

  list.replaceChildren();
  if (!items.length) {
    list.append(empty("No knowledge matches this view."));
    return;
  }
  items.forEach((item) => list.append(knowledgeNode(item)));
}

function renderActivity() {
  const full = $("#activityList");
  const recent = $("#recentActivity");

  if (full) {
    full.replaceChildren();
    if (!state.activity.length) full.append(empty("No activity yet."));
    state.activity.forEach((entry) => full.append(activityNode(entry, false)));
  }

  if (recent) {
    recent.replaceChildren();
    if (!state.activity.length) recent.append(empty("No activity."));
    state.activity.slice(0, 4).forEach((entry) => recent.append(activityNode(entry, true)));
  }
}

function renderCenter() {
  $("#centerGrid").innerHTML = [
    ["Chat", "Talk with APEX", "chat"],
    ["Voice", "Speak to APEX", "voice"],
    ["Tasks", "Manage tasks", "tasks"],
    ["Notes", "Capture ideas", "notes"],
    ["Reminders", "Stay on track", "reminders"],
    ["Memory", "What APEX knows", "memory"],
    ["Knowledge", "Manage learning", "knowledge"],
    ["Activity", "Review actions", "activity"]
  ].map(([title, detail, view]) => `<button class="qa" type="button" data-view="${view}"><b>${title}</b><small>${detail}</small></button>`).join("");
}

function renderSkills() {
  const grid = $("#skillsGrid");
  if (!grid) return;
  grid.innerHTML = SKILL_LIBRARY.map((skill) => {
    const primaryAttr = skill.view
      ? `data-skill-view="${escapeHtml(skill.view)}"`
      : `data-skill-command="${escapeHtml(skill.command)}"`;
    const primaryText = skill.view ? "Open" : "Run";
    return `
      <article class="skill-card">
        <div class="skill-top">
          <span class="skill-kind">${escapeHtml(skill.category)}</span>
          <span class="skill-state">Ready</span>
        </div>
        <b>${escapeHtml(skill.title)}</b>
        <small>${escapeHtml(skill.detail)}</small>
        <code>${escapeHtml(skill.sample)}</code>
        <div class="skill-actions">
          <button class="mini-btn primary" ${primaryAttr}>${primaryText}</button>
          <button class="mini-btn" data-skill-sample="${escapeHtml(skill.sample)}">Try phrase</button>
        </div>
      </article>
    `;
  }).join("");
}

function renderSettingsPanels() {
  renderAiProviderPicker();
  renderAiModelPicker();
  renderAiProviderConnections();
  renderSelfLearningPanel();
  renderToolSettings();
  renderPluginSettings();
}

function renderAiProviderPicker() {
  const select = $("#setAiProvider");
  if (!select) return;
  const providers = state.settings.availableAiProviders?.length
    ? state.settings.availableAiProviders
    : [{ id: "openai", label: "ChatGPT / OpenAI", status: "ready", env: "OPENAI_API_KEY" }];
  const current = state.settings.aiProvider || "openai";
  select.replaceChildren();
  providers.forEach((provider) => {
    const option = document.createElement("option");
    option.value = provider.id;
    const suffix = provider.connected ? "connected" : `needs ${provider.env || "setup"}`;
    option.textContent = `${provider.label} - ${suffix}`;
    select.append(option);
  });
  select.value = providers.some((provider) => provider.id === current) ? current : "openai";
}

function renderAiModelPicker() {
  const select = $("#setAiModel");
  if (!select) return;
  const provider = state.settings.aiProvider || "openai";
  const allModels = state.settings.availableAiModels?.length
    ? state.settings.availableAiModels
    : [
        { id: "gpt-5", provider: "openai", label: "GPT-5", profile: "Best reasoning and precision" },
        { id: "gpt-5-mini", provider: "openai", label: "GPT-5 mini", profile: "Fast everyday assistant" },
        { id: "gpt-5-nano", provider: "openai", label: "GPT-5 nano", profile: "Very fast lightweight commands" }
      ];
  const models = allModels.filter((model) => (model.provider || "openai") === provider);
  const current = state.settings.aiModel || "gpt-5";
  select.replaceChildren();
  models.forEach((model) => {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = `${model.label} - ${model.profile}`;
    select.append(option);
  });
  if (!models.some((model) => model.id === current)) {
    const custom = document.createElement("option");
    custom.value = current;
    custom.textContent = `Custom - ${current}`;
    select.append(custom);
  }
  const customOption = document.createElement("option");
  customOption.value = "__custom__";
  customOption.textContent = "Custom model...";
  select.append(customOption);
  select.value = current;
  if ($("#setCustomAiModel")) $("#setCustomAiModel").value = current;
}

function firstModelForProvider(provider) {
  return (state.settings.availableAiModels ?? []).find((model) => (model.provider || "openai") === provider);
}

function renderAiProviderConnections() {
  const grid = $("#aiProviderGrid");
  if (!grid) return;
  const providers = state.settings.availableAiProviders ?? [];
  if (!providers.length) {
    grid.replaceChildren(empty("No AI providers are registered yet."));
    return;
  }
  const selected = state.settings.aiProvider || "openai";
  grid.innerHTML = providers.map((provider) => {
    const models = (state.settings.availableAiModels ?? []).filter((model) => (model.provider || "openai") === provider.id);
    const status = provider.connected ? "connected" : "needs_connection";
    const statusText = provider.connected ? "Connected" : `Needs ${provider.env || "setup"}`;
    const selectedText = provider.id === selected ? `<span class="provider-selected">Selected</span>` : "";
    return `
      <article class="provider-card ${provider.id === selected ? "selected" : ""}">
        <div class="provider-card-head">
          <div>
            <b>${escapeHtml(provider.label)}</b>
            <small>${escapeHtml(provider.env || "LOCAL_AI_BASE_URL")}</small>
          </div>
          <span class="status-chip ${status}">${escapeHtml(statusText)}</span>
        </div>
        <p>${provider.connected ? "Ready for APEX chat and voice reasoning." : providerConnectionHint(provider)}</p>
        <div class="provider-meta">
          ${selectedText}
          <span>${models.length || 1} model${models.length === 1 ? "" : "s"}</span>
        </div>
      </article>
    `;
  }).join("");
}

function providerConnectionHint(provider) {
  if (provider.id === "local") return "Start a local OpenAI-compatible server and set LOCAL_AI_BASE_URL in .env.";
  return `Add ${provider.env || "the provider key"} to .env, then restart APEX.`;
}

function renderToolSettings() {
  const grid = $("#toolSettingsGrid");
  if (!grid) return;
  const actions = state.settings.availableComputerActions ?? [];
  if (!actions.length) {
    grid.replaceChildren(empty("No local tools are registered yet."));
    return;
  }
  grid.innerHTML = actions.map((tool) => `
    <label class="tool-toggle-card">
      <input type="checkbox" data-tool-toggle="${escapeHtml(tool.key)}" ${tool.enabled ? "checked" : ""} />
      <span>
        <b>${escapeHtml(tool.label)}</b>
        <small>${escapeHtml(tool.kind)} · ${escapeHtml(tool.key)}</small>
      </span>
    </label>
  `).join("");
}

function renderPluginSettings() {
  const grid = $("#pluginSettingsGrid");
  if (!grid) return;
  const plugins = state.settings.availablePluginSlots ?? [];
  if (!plugins.length) {
    grid.replaceChildren(empty("No plugin slots are registered yet."));
    return;
  }
  grid.innerHTML = plugins.map((plugin) => `
    <article class="plugin-card">
      <div>
        <span class="skill-kind">${escapeHtml(plugin.category || "Plugin")}</span>
        <b>${escapeHtml(plugin.label)}</b>
        <small>${escapeHtml(plugin.description || "")}</small>
      </div>
      <select class="field" data-plugin-status="${escapeHtml(plugin.key)}">
        ${["planned", "ready", "connected", "disabled"].map((status) => `<option value="${status}" ${plugin.status === status ? "selected" : ""}>${titleCase(status)}</option>`).join("")}
      </select>
    </article>
  `).join("");
}

function renderSelfLearningPanel() {
  const panel = $("#selfLearningPanel");
  if (!panel) return;
  const status = state.learningStatus;
  const drafts = status?.drafts ?? state.knowledge.filter((item) => item.status === "draft" && item.learning?.mode === "self");
  const nextRun = status?.nextRunAt ? formatDate(status.nextRunAt) : "Waiting";
  const ready = status?.ready ? "Ready" : "Needs OpenAI";
  panel.innerHTML = `
    <div class="learning-summary">
      <span class="status-chip ${status?.ready ? "connected" : "needs_connection"}">${escapeHtml(ready)}</span>
      <span>${state.settings.selfLearningEnabled ? "Automatic learning on" : "Automatic learning off"}</span>
      <span>${state.settings.selfLearningAutoSave ? "Permanent auto-save on" : "Draft approval mode"}</span>
      <span>Next: ${escapeHtml(nextRun)}</span>
      <span>Drafts: ${drafts.length}</span>
      <span>Permanent learned: ${status?.approvedCount ?? 0}</span>
    </div>
    <div class="learning-drafts">
      ${drafts.length ? drafts.map((item) => `
        <article class="learning-draft">
          <div>
            <b>${escapeHtml(item.title)}</b>
            <small>${escapeHtml(item.summary || "")}</small>
          </div>
          <div class="setting-actions">
            <button class="mini-btn primary" data-approve-knowledge="${escapeHtml(item.id)}">Approve</button>
            <button class="mini-btn" data-del-knowledge="${escapeHtml(item.id)}">Delete</button>
          </div>
        </article>
      `).join("") : '<div class="empty compact-empty">No self-learning drafts waiting.</div>'}
    </div>
  `;
}

function renderStatus() {
  const metrics = state.metrics;
  const rows = [
    {
      label: "API",
      value: metrics ? "Online" : state.metricsError ? `Offline · ${state.metricsError}` : "Offline",
      state: metrics ? "online" : "offline"
    },
    {
      label: "AI Core",
      value: state.settings.agentEnabled && metrics?.aiReady ? "Online" : "Offline",
      state: state.settings.agentEnabled && metrics?.aiReady ? "online" : "offline"
    },
    {
      label: "Memory",
      value: metrics ? "Synced" : "Offline",
      state: metrics ? "online" : "offline"
    },
    {
      label: "Tools",
      value: state.settings.availableComputerActions?.some((action) => action.enabled) ? "Ready" : "Offline",
      state: state.settings.availableComputerActions?.some((action) => action.enabled) ? "online" : "offline"
    },
    {
      label: "Planner",
      value: state.planner?.active ? plannerStatusLabel(state.planner.status) : "Idle",
      state: state.planner?.active ? state.planner.status === "needs_input" ? "limited" : "online" : "limited"
    },
    {
      label: "Voice",
      value: voiceSystemReady() ? state.awake ? "Awake" : state.listening ? "Listening" : "Ready" : "Offline",
      state: voiceSystemReady() ? "online" : "offline"
    }
  ];

  $("#statusList").innerHTML = rows
    .map((row) => `<div class="status-line ${row.state}"><span class="l"><span class="d"></span>${escapeHtml(row.label)}</span><span class="v">${escapeHtml(row.value)}</span></div>`)
    .join("");
  renderVoiceDiagnostics();
}

function renderPlanner() {
  const element = $("#plannerStatus");
  if (!element) return;
  const planner = state.planner ?? {};

  if (!planner.active) {
    element.innerHTML = '<div class="planner-empty">No active plan.</div>';
    return;
  }

  const steps = Array.isArray(planner.steps) ? planner.steps : [];
  const needs = Array.isArray(planner.needs) ? planner.needs : [];
  element.innerHTML = `
    <div class="planner-goal">
      <b>${escapeHtml(planner.goal || "Current objective")}</b>
      <small>${escapeHtml(planner.domain || "general")} - ${escapeHtml(plannerStatusLabel(planner.status))}</small>
    </div>
    <div class="planner-steps">
      ${steps.map((step) => `<div class="planner-step ${escapeHtml(step.status || "pending")}"><span></span>${escapeHtml(step.title || "")}</div>`).join("")}
    </div>
    ${needs.length ? `<div class="planner-needs">Needs: ${needs.map(escapeHtml).join(", ")}</div>` : ""}
  `;
}

function plannerStatusLabel(status) {
  return {
    idle: "Idle",
    planning: "Planning",
    needs_input: "Needs input",
    ready: "Ready",
    completed: "Complete"
  }[status] || "Ready";
}

function renderVoiceDiagnostics() {
  const rows = voiceDiagnosticRows();
  const html = rows
    .map((row) => `<div class="diag-pill ${row.state}"><b>${escapeHtml(row.label)}</b><span>${escapeHtml(row.value)}</span></div>`)
    .join("");
  if ($("#voiceDiagnostics")) $("#voiceDiagnostics").innerHTML = html;
  if ($("#settingsVoiceDiagnostics")) $("#settingsVoiceDiagnostics").innerHTML = html;
}

function setVoiceDebug(patch) {
  state.voiceDebug = { ...state.voiceDebug, ...patch };
  renderVoiceDebug();
}

function renderVoiceDebug() {
  const rows = [
    ["Heard", state.voiceDebug.heard || "Waiting..."],
    ["Wake", state.voiceDebug.wake || "none"],
    ["Intent", state.voiceDebug.intent || "none"],
    ["Action", state.voiceDebug.action || "none"],
    ["Status", state.voiceDebug.status || "idle"]
  ];
  const html = rows
    .map(([label, value]) => `<div class="debug-line" data-status="${escapeHtml(String(value))}"><b>${escapeHtml(label)}</b><span>${escapeHtml(String(value))}</span></div>`)
    .join("");
  if ($("#voiceDebugPanel")) $("#voiceDebugPanel").innerHTML = html;
  if ($("#settingsVoiceDebug")) $("#settingsVoiceDebug").innerHTML = html;
  if ($("#voiceTrainingDebug")) $("#voiceTrainingDebug").innerHTML = html;
  renderVoiceDebugReason();
}

function voiceDiagnosticRows() {
  const micReady = Boolean(navigator.mediaDevices?.getUserMedia);
  const streamActive = Boolean(state.mediaStream?.active);
  const ttsReady = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  const localReady = canUseLocalVoice();
  return [
    {
      label: "Mic",
      value: state.voiceDiagnostics.mic === "blocked" ? "Blocked" : streamActive ? "Online" : micReady ? "Ready" : "Offline",
      state: state.voiceDiagnostics.mic === "blocked" || !micReady ? "offline" : streamActive ? "online" : "limited"
    },
    {
      label: "Speech",
      value: ttsReady ? "Online" : "Offline",
      state: ttsReady ? "online" : "offline"
    },
    {
      label: "Recognition",
      value: SpeechRecognition ? "Online" : "Limited",
      state: SpeechRecognition ? "online" : "limited"
    },
    {
      label: "Transcribe",
      value: state.voiceDiagnostics.transcription === "offline" ? "Offline" : localReady ? "Ready" : "Limited",
      state: state.voiceDiagnostics.transcription === "offline" ? "offline" : localReady ? "online" : "limited"
    },
    {
      label: "Kokoro",
      value: kokoroStatusLabel(state.voiceDiagnostics.kokoro),
      state: state.voiceDiagnostics.kokoro === "ready" ? "online" : state.voiceDiagnostics.kokoro === "offline" || state.voiceDiagnostics.kokoro === "error" ? "offline" : "limited"
    }
  ];
}

function voiceSystemReady() {
  return Boolean(SpeechRecognition || canUseLocalVoice());
}

function updateBadges() {
  setBadge("tasks", state.tasks.filter((task) => !task.completed).length);
  setBadge("notes", state.notes.length);
  setBadge("reminders", state.reminders.filter((reminder) => !reminder.completed).length);
  setBadge("knowledge", state.knowledge.length);
}

function setBadge(kind, count) {
  $$(`[data-badge="${kind}"]`).forEach((badge) => {
    badge.textContent = String(count);
    badge.style.display = count ? "grid" : "none";
  });
}

function taskNode(task, compact) {
  const node = document.createElement("div");
  node.className = compact ? "r-item" : `list-item ${task.completed ? "done" : ""}`;
  node.innerHTML = compact
    ? `<button class="rc ${task.completed ? "done" : ""}" data-toggle-task="${escapeHtml(task.id)}" aria-label="Toggle task"></button><div><b>${escapeHtml(task.title)}</b><small>${escapeHtml(task.priority ?? "normal")} priority</small></div><span class="when">${task.dueAt ? escapeHtml(formatDate(task.dueAt)) : "Today"}</span>`
    : `<button class="check ${task.completed ? "done" : ""}" data-toggle-task="${escapeHtml(task.id)}" aria-label="Toggle task">${task.completed ? icons.check : ""}</button><div class="txt"><b>${escapeHtml(task.title)}</b><small>${escapeHtml(task.priority ?? "normal")} priority</small></div><span class="when" style="color:var(--muted);font-size:12px">${task.dueAt ? escapeHtml(formatDate(task.dueAt)) : "Today"}</span><button class="del" data-del-task="${escapeHtml(task.id)}" aria-label="Delete task">${icons.trash}</button>`;
  return node;
}

function noteNode(note, compact) {
  const node = document.createElement("div");
  node.className = compact ? "r-item" : "list-item";
  node.innerHTML = compact
    ? `<span class="ico">${icons.doc}</span><div><b>${escapeHtml(note.title)}</b><small>${escapeHtml(note.content ?? "")}</small></div>`
    : `<span class="ico" style="color:var(--primary)">${icons.doc}</span><div class="txt"><b>${escapeHtml(note.title)}</b><small>${escapeHtml(note.content ?? "")}</small></div><button class="del" data-del-note="${escapeHtml(note.id)}" aria-label="Delete note">${icons.trash}</button>`;
  return node;
}

function reminderNode(reminder, compact) {
  const node = document.createElement("div");
  node.className = compact ? "r-item" : `list-item ${reminder.completed ? "done" : ""}`;
  node.innerHTML = compact
    ? `<span class="ico">${icons.bell}</span><div><b>${escapeHtml(reminder.title)}</b><small>${escapeHtml(formatDate(reminder.dueAt))}</small></div>`
    : `<button class="check ${reminder.completed ? "done" : ""}" data-toggle-rem="${escapeHtml(reminder.id)}" aria-label="Toggle reminder">${reminder.completed ? icons.check : ""}</button><div class="txt"><b>${escapeHtml(reminder.title)}</b><small>${escapeHtml(formatDate(reminder.dueAt))}</small></div><button class="del" data-del-rem="${escapeHtml(reminder.id)}" aria-label="Delete reminder">${icons.trash}</button>`;
  return node;
}

function activityNode(entry, compact) {
  const node = document.createElement("div");
  node.className = compact ? "activity-item compact" : "activity-item";
  node.dataset.kind = entry.kind || "activity";
  node.dataset.status = entry.status || "completed";
  node.innerHTML = `
    <span class="activity-dot"></span>
    <div class="activity-text">
      <b>${escapeHtml(entry.title || entry.actionType || "Activity")}</b>
      <small>${escapeHtml(entry.detail || "")}</small>
    </div>
    <time>${escapeHtml(formatTime(entry.createdAt))}</time>
  `;
  return node;
}

function listNode(title, meta) {
  const node = document.createElement("div");
  node.className = "list-item";
  node.innerHTML = `<div class="txt"><b>${escapeHtml(title ?? "")}</b><small>${escapeHtml(meta ?? "")}</small></div>`;
  return node;
}

function knowledgeNode(item) {
  const node = document.createElement("article");
  const sourceType = item.learning?.mode === "self" ? "Self-learned" : item.source ? "Web learned" : "User taught";
  const status = item.status === "approved" ? "Permanent" : titleCase(item.status || "draft");
  const sources = splitSources(item.source);
  node.className = `knowledge-card ${item.important ? "important" : ""}`;
  node.innerHTML = `
    <div class="knowledge-card-head">
      <div>
        <span class="skill-kind">${escapeHtml(sourceType)}</span>
        <b>${escapeHtml(item.title || "Untitled knowledge")}</b>
      </div>
      <span class="status-chip ${item.status === "approved" ? "connected" : "limited"}">${escapeHtml(status)}</span>
    </div>
    <p>${escapeHtml(item.summary || "No summary saved.")}</p>
    ${item.tags?.length ? `<div class="knowledge-tags">${item.tags.slice(0, 8).map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
    ${sources.length ? `<div class="knowledge-sources">${sources.slice(0, 3).map(renderKnowledgeSource).join("")}</div>` : ""}
    <div class="knowledge-actions">
      ${item.status !== "approved" ? `<button class="mini-btn primary" data-approve-knowledge="${escapeHtml(item.id)}">Approve</button>` : ""}
      <button class="mini-btn" data-important-knowledge="${escapeHtml(item.id)}">${item.important ? "Unmark" : "Important"}</button>
      <button class="mini-btn" data-edit-knowledge="${escapeHtml(item.id)}">Edit</button>
      <button class="mini-btn" data-del-knowledge="${escapeHtml(item.id)}">Delete</button>
    </div>
  `;
  return node;
}

function empty(message) {
  const node = document.createElement("div");
  node.className = "empty";
  node.textContent = message;
  return node;
}

async function runAction(action) {
  if (action === "chat") activateView("chat");
  if (action === "voice") activateView("voice");
  if (action === "voicecheck") await runVoiceCheck();
  if (action === "resetorb") resetVoiceOrbPosition();
  if (action === "enabletools") await enableAllTools();
  if (action === "disabletools") await saveSettings({ allowedComputerActions: [] });
  if (action === "runlearning") await runSelfLearningCheck();
  if (action === "warmkokoro") await warmKokoro();
  if (action === "testvoice") await testVoice();
  if (action === "replayvoice") replayLastVoiceReply();
  if (action === "newtask") {
    activateView("tasks");
    setTimeout(() => $("#taskInput")?.focus(), 50);
  }
  if (action === "newnote") {
    activateView("notes");
    setTimeout(() => $("#noteInput")?.focus(), 50);
  }
}

async function runSelfLearningCheck() {
  toast("APEX is researching...");
  try {
    const response = await api("/api/learning/run", {
      method: "POST",
      body: JSON.stringify({})
    });
    await Promise.all([refreshData(), loadActivity(), loadMetrics(), loadLearningStatus()]);
    renderAll();
    toast(response.data?.title ? `Drafted: ${response.data.title}` : "Learning draft created");
  } catch (error) {
    toast(error.message || "Self-learning is not ready");
  }
}

async function approveKnowledge(id) {
  await api(`/api/knowledge/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "approved" })
  });
  await Promise.all([refreshData(), loadActivity(), loadLearningStatus()]);
  renderAll();
  toast("Knowledge approved");
}

async function toggleImportantKnowledge(id) {
  const item = state.knowledge.find((entry) => entry.id === id);
  if (!item) return;
  await api(`/api/knowledge/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ important: !item.important })
  });
  await Promise.all([refreshData(), loadActivity(), loadLearningStatus()]);
  renderAll();
  toast(item.important ? "Knowledge unmarked" : "Knowledge marked important");
}

async function editKnowledge(id) {
  const item = state.knowledge.find((entry) => entry.id === id);
  if (!item) return;
  const summary = window.prompt("Edit APEX knowledge summary:", item.summary || "");
  if (summary === null) return;
  const trimmed = summary.trim();
  if (!trimmed) {
    toast("Knowledge summary cannot be empty");
    return;
  }
  await api(`/api/knowledge/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ summary: trimmed })
  });
  await Promise.all([refreshData(), loadActivity(), loadLearningStatus()]);
  renderAll();
  toast("Knowledge updated");
}

async function sendPrompt(selector) {
  const element = $(selector);
  const value = applyAccentCorrections(element?.value.trim());
  if (!value) return;
  element.value = "";
  await sendToAPEX(value);
}

async function sendToAPEX(message, { fromVoice = false } = {}) {
  const originalMessage = message;
  if (fromVoice) setVoiceDebug({ heard: originalMessage, intent: "command", action: "assistant_message", status: "thinking" });
  if (!fromVoice || state.settings.voiceStayOnPage === false) activateView("chat");
  addChatMessage("user", originalMessage);
  const typing = addChatMessage("assistant", "", true);
  typing.querySelector(".who")?.insertAdjacentHTML("afterend", '<div class="typing"><span></span><span></span><span></span></div>');

  try {
    Orb.setMode("thinking");
    const response = await api("/api/assistant/message", {
      method: "POST",
      body: JSON.stringify(assistantMessageRequest(originalMessage, { fromVoice, voiceContext: state.voiceContext }))
    });
    typing.remove();
    addChatMessage("assistant", response.reply);
    state.history.push({ role: "user", content: originalMessage }, { role: "assistant", content: response.reply });
    if (fromVoice) updateVoiceContext(originalMessage, response.reply);
    if (response.action?.planner) state.planner = response.action.planner;
    if (fromVoice) {
      const action = response.action ?? {};
      setVoiceDebug({
        intent: action.intent || action.type || "conversation",
        action: action.type || "chat",
        status: action.status || "completed"
      });
    }
    handleAssistantAction(response.action);
    await Promise.all([refreshData(), loadActivity(), loadMetrics()]);
    renderAll();
    const spokenReply = spokenReplyFor(response.reply, response.action, { fromVoice });
    if (spokenReply) speak(spokenReply);
  } catch (error) {
    typing.remove();
    addChatMessage("assistant", error.message);
    if (fromVoice) setVoiceDebug({ intent: "error", action: "assistant_message", status: "error" });
    if (shouldSpeakErrors({ fromVoice })) speak("I could not complete that.");
    toast("APEX could not answer");
  } finally {
    if (!state.speaking) Orb.setMode("idle");
    if (fromVoice && !state.speaking) resumeAwakeListening();
  }
}

function addChatMessage(role, text, returnNode = true) {
  const wrap = $("#chatMessages");
  const node = document.createElement("div");
  const isAssistant = role === "assistant" || role === "ai";
  node.className = `msg ${isAssistant ? "ai" : "user"}`;
  node.innerHTML = isAssistant
    ? `<div class="who"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>APEX</div>${escapeHtml(text)}`
    : escapeHtml(text);
  wrap.append(node);
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  return returnNode ? node : null;
}

function handleAssistantAction(action) {
  if (action?.type === "run_routine" && action.view) activateView(action.view);
  if (action?.type === "switch_mode") toast(`Mode: ${action.mode}`);
  if (action?.type === "planner_create") toast("Plan created");
  if (action?.type === "planner_execute") toast(action.status === "completed" ? "Plan step complete" : "Plan needs input");
  if (action?.type === "planner_step_complete") toast("Plan advanced");
  if (action?.type === "planner_clear") toast("Plan cleared");
  if (action?.type === "permission_update") toast(action.mode === "allow" ? "Permission saved" : "Permission blocked");
}

async function addItem(kind) {
  const inputMap = { tasks: "#taskInput", notes: "#noteInput", reminders: "#reminderInput" };
  const input = $(inputMap[kind]);
  const value = input?.value.trim();
  if (!value) return;

  const config = {
    tasks: { url: "/api/tasks", body: { title: value, priority: "normal" } },
    notes: { url: "/api/notes", body: { title: value.slice(0, 60), content: value } },
    reminders: { url: "/api/reminders", body: { title: value, dueAt: defaultReminderDate() } }
  }[kind];

  await api(config.url, { method: "POST", body: JSON.stringify(config.body) });
  input.value = "";
  await refreshData();
  renderAll();
  toast(`${kind.slice(0, -1)} added`);
}

async function updateTask(id, patch) {
  await api(`/api/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
  await refreshData();
  renderAll();
}

async function toggleReminder(id) {
  const reminder = state.reminders.find((item) => item.id === id);
  if (!reminder) return;
  await api(`/api/reminders/${encodeURIComponent(id)}`, { method: "DELETE" });
  await refreshData();
  renderAll();
  toast(reminder.completed ? "Reminder reopened" : "Reminder cleared");
}

async function deleteRecord(kind, id) {
  await api(`/api/${kind}/${encodeURIComponent(id)}`, { method: "DELETE" });
  await refreshData();
  renderAll();
  toast(`${kind.slice(0, -1)} deleted`);
}

async function clearChat() {
  await api("/api/assistant/history", { method: "DELETE" });
  state.history = [];
  $("#chatMessages").replaceChildren();
  addChatMessage("assistant", `Chat cleared. I am APEX, ${addressName()}.`);
}

async function clearActivity() {
  await api("/api/activity", { method: "DELETE" });
  state.activity = [];
  renderActivity();
  toast("Activity cleared");
}

async function handleSettingToggle(toggle) {
  if (toggle.dataset.toggle === "tts") {
    const next = !toggle.classList.contains("on");
    await saveSettings({ voiceRepliesEnabled: next });
  }
  if (toggle.dataset.toggle === "light") {
    await saveSettings({ theme: isLight() ? "dark" : "light" });
  }
  if (toggle.dataset.toggle === "agent") {
    await saveSettings({ agentEnabled: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "apex-brain") {
    await saveSettings({ apexBrainEnabled: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "self-learning") {
    await saveSettings({ selfLearningEnabled: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "self-learning-autosave") {
    await saveSettings({ selfLearningAutoSave: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "wake") {
    await saveSettings({ requireWakeWord: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "listen") {
    const next = !toggle.classList.contains("on");
    await saveSettings({ alwaysListen: next });
    if (next) {
      state.voiceDisabledByTyping = false;
      await enableMicrophoneListening();
    } else {
      await muteMicrophone();
    }
  }
  if (toggle.dataset.toggle === "voice-details") {
    await saveSettings({ voiceShowDetails: !toggle.classList.contains("on") });
  }
  if (toggle.dataset.toggle === "voice-stay") {
    await saveSettings({ voiceStayOnPage: !toggle.classList.contains("on") });
  }
}

async function enableAllTools() {
  const keys = (state.settings.availableComputerActions ?? []).map((tool) => tool.key);
  await saveSettings({ allowedComputerActions: keys });
}

async function toggleToolConnection(key, enabled) {
  const current = new Set(state.settings.allowedComputerActions ?? []);
  if (enabled) current.add(key);
  else current.delete(key);
  await saveSettings({ allowedComputerActions: [...current] });
}

async function updatePluginSlot(key, status) {
  const slots = state.settings.availablePluginSlots ?? [];
  const next = slots.map((slot) => ({
    key: slot.key,
    label: slot.label,
    status: slot.key === key ? status : slot.status
  }));
  await saveSettings({ pluginSlots: next });
}

async function saveSettings(patch) {
  const response = await api("/api/settings", {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
  state.settings = { ...state.settings, ...response.data };
  if (["selfLearningEnabled", "selfLearningAutoSave", "selfLearningTopics", "selfLearningIntervalMinutes"].some((key) => Object.hasOwn(patch, key))) {
    await loadLearningStatus();
  }
  applySettings();
  renderAll();
  if (["ttsProvider", "kokoroUrl", "kokoroVoice", "kokoroSpeed", "voiceLang"].some((key) => Object.hasOwn(patch, key))) {
    refreshKokoroStatus();
  }
  toast("Settings saved");
}

function applySettings() {
  document.documentElement.classList.toggle("light", isLight());
  $('[data-toggle="light"]')?.classList.toggle("on", isLight());
  $('[data-toggle="tts"]')?.classList.toggle("on", Boolean(state.settings.voiceRepliesEnabled));
  $('[data-toggle="agent"]')?.classList.toggle("on", Boolean(state.settings.agentEnabled));
  $('[data-toggle="apex-brain"]')?.classList.toggle("on", state.settings.apexBrainEnabled !== false);
  $('[data-toggle="self-learning"]')?.classList.toggle("on", Boolean(state.settings.selfLearningEnabled));
  $('[data-toggle="self-learning-autosave"]')?.classList.toggle("on", Boolean(state.settings.selfLearningAutoSave));
  $('[data-toggle="wake"]')?.classList.toggle("on", Boolean(state.settings.requireWakeWord));
  $('[data-toggle="listen"]')?.classList.toggle("on", Boolean(state.settings.alwaysListen));
  $('[data-toggle="voice-details"]')?.classList.toggle("on", Boolean(state.settings.voiceShowDetails));
  $('[data-toggle="voice-stay"]')?.classList.toggle("on", state.settings.voiceStayOnPage !== false);
  if ($("#setVoiceResponseMode")) $("#setVoiceResponseMode").value = state.settings.voiceResponseMode || "full";
  if ($("#voiceSelect")) $("#voiceSelect").value = state.settings.voiceName || "";
  if ($("#setMode")) $("#setMode").value = state.settings.assistantMode || "standard";
  if ($("#setLearningTopics")) $("#setLearningTopics").value = state.settings.selfLearningTopics?.join(", ") ?? "";
  if ($("#setLearningInterval")) $("#setLearningInterval").value = String(state.settings.selfLearningIntervalMinutes ?? 720);
  renderAiProviderPicker();
  renderAiModelPicker();
  if ($("#setWakeName")) $("#setWakeName").value = state.settings.wakeName || "APEX";
  if ($("#setAddressNames")) $("#setAddressNames").value = state.settings.addressNames?.join(", ") ?? "";
  if ($("#setVoiceLang")) $("#setVoiceLang").value = state.settings.voiceLang || "";
  if ($("#setVoiceRate")) $("#setVoiceRate").value = String(state.settings.voiceRate ?? 1);
  if ($("#setVoicePitch")) $("#setVoicePitch").value = String(state.settings.voicePitch ?? 1);
  if ($("#setVoiceOrbSize")) $("#setVoiceOrbSize").value = String(state.settings.voiceOrbSize ?? 1);
  if ($("#setVoiceOrbSensitivity")) $("#setVoiceOrbSensitivity").value = String(state.settings.voiceOrbSensitivity ?? 1);
  if ($("#setTtsProvider")) $("#setTtsProvider").value = state.settings.ttsProvider || "system";
  if ($("#setKokoroUrl")) $("#setKokoroUrl").value = state.settings.kokoroUrl || "http://127.0.0.1:8880";
  renderKokoroVoiceOptions();
  if ($("#setKokoroVoice")) $("#setKokoroVoice").value = state.settings.kokoroVoice || "bm_george";
  if ($("#setKokoroSpeed")) $("#setKokoroSpeed").value = String(state.settings.kokoroSpeed ?? 1);
  if ($("#setVoicePreset")) $("#setVoicePreset").value = state.settings.favoriteVoicePreset || "uk-deep";
  if (state.recognition) state.recognition.lang = state.settings.voiceLang || navigator.language || "en-US";
  $(".voice-view")?.classList.toggle("show-details", Boolean(state.settings.voiceShowDetails));
  applyVoiceOrbSettings();
  loadVoices();
  renderVoiceDiagnostics();
  renderKokoroStatus();
  renderMicrophoneControl();
}

function activateView(view) {
  const target = $$(".main .view").find((section) => section.dataset.view === view);
  if (!target) {
    toast("That APEX panel is not available yet");
    return;
  }

  state.currentView = view;
  document.querySelector(".app")?.classList.add("shell-ready");
  $$(".nav-item[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  $$(".main .view").forEach((section) => section.classList.toggle("active", section === target));
  if (view === "chat") $("#chatPrompt")?.focus();
}

function isVoiceEnabledView(view = state.currentView) {
  return view === "voice" || view === "home";
}

async function toggleVoiceInput() {
  if (!state.microphoneMuted && state.listening) {
    await muteMicrophone();
    return;
  }
  await enableMicrophoneListening();
}

async function disableVoiceForTyping() {
  if (state.voiceDisabledByTyping || !state.settings.alwaysListen) return;
  state.voiceDisabledByTyping = true;
  await muteMicrophone();
  setVoiceStatus("TYPING MODE");
  Orb.setMode("idle");
}

async function enableMicrophoneListening() {
  if (!state.microphoneConsent) {
    let result;
    if (window.zeusWindow?.requestMicrophoneConsent) {
      result = await window.zeusWindow.requestMicrophoneConsent();
      state.microphoneConsent = result?.consentGranted === true;
      state.microphoneMuted = result?.muted !== false;
      state.microphoneStartupSafe = result?.startupSafe === true;
    } else {
      const accepted = window.confirm("Allow APEX to listen for its wake word? APEX records speech segments and sends them to the local transcription service for processing.");
      state.microphoneConsent = accepted;
      state.microphoneMuted = !accepted;
      state.microphoneStartupSafe = false;
      if (accepted) localStorage.setItem("apex-microphone-consent", "granted");
    }
    if (!state.microphoneConsent) {
      state.microphoneMuted = true;
      renderMicrophoneControl();
      setVoiceStatus("MICROPHONE CONSENT NEEDED");
      return;
    }
  }

  state.microphoneMuted = false;
  state.microphoneError = "";
  if (window.zeusWindow?.setMicrophoneMuted) {
    const result = await window.zeusWindow.setMicrophoneMuted(false);
    state.microphoneStartupSafe = result?.startupSafe === true;
    if (!result?.ok || result.muted !== false) {
      state.microphoneMuted = true;
      renderMicrophoneControl();
      if (result?.persistenceFailed) setVoiceStatus("MUTE STATE COULD NOT BE SAVED");
      return;
    }
  } else {
    state.microphoneStartupSafe = false;
    localStorage.setItem("apex-microphone-muted", "false");
  }
  voiceCaptureGuard.activate();
  state.voiceDisabledByTyping = false;
  if (!state.settings.alwaysListen) await saveSettings({ alwaysListen: true });
  startVoiceInput();
}

async function muteMicrophone() {
  state.microphoneMuted = true;
  state.microphoneStartupSafe = false;
  state.microphoneGeneration += 1;
  voiceCaptureGuard.invalidate();
  let persistenceRequest = Promise.resolve({ ok: true });
  if (window.zeusWindow?.setMicrophoneMuted) {
    persistenceRequest = window.zeusWindow.setMicrophoneMuted(true).catch(() => ({ ok: false, persistenceFailed: true }));
  } else {
    try { localStorage.setItem("apex-microphone-muted", "true"); } catch { persistenceRequest = Promise.resolve({ ok: false, persistenceFailed: true }); }
  }
  let autoStartWrite = Promise.resolve(true);
  if (state.settings.alwaysListen) {
    state.settings = { ...state.settings, alwaysListen: false };
    applySettings();
    autoStartWrite = saveSettings({ alwaysListen: false }).then(() => true).catch(() => false);
  }
  state.resumeVoiceAfterSpeech = false;
  stopVoiceInput(false);
  stopInterruptListener();
  state.mediaChunks = [];
  state.interruptChunks = [];
  const previousRecognition = state.recognition;
  state.recognition = null;
  state.recognitionGeneration = null;
  if (previousRecognition) {
    previousRecognition.onresult = null;
    previousRecognition.onerror = null;
    previousRecognition.onend = null;
    try { previousRecognition.stop(); } catch {}
  }
  microphoneStreams.stopAll();
  for (const track of state.mediaStream?.getTracks?.() ?? []) track.stop();
  state.mediaStream = null;
  state.audioSource?.disconnect?.();
  state.audioSource = null;
  state.analyser = null;
  state.analyserData = null;
  state.audioContext?.close?.().catch(() => {});
  state.audioContext = null;
  state.microphoneError = "";
  renderMicrophoneControl();
  if (!state.speaking) setVoiceStatus("MICROPHONE MUTED");
  const [result, autoStartSaved] = await Promise.all([persistenceRequest, autoStartWrite]);
  if (result?.persistenceFailed || !autoStartSaved) {
    const failedStores = [];
    if (!result?.startupSafetyPersisted && result?.persistenceFailed) failedStores.push("startup safety");
    if (!result?.microphonePreferencePersisted && result?.persistenceFailed) failedStores.push("microphone preference");
    if (!autoStartSaved) failedStores.push("auto-listen setting");
    state.microphoneError = result?.durableDeny
      ? `MUTED — SAVE WARNING: ${failedStores.join(", ")}`
      : "MUTED — SAVE FAILED; RESTART MAY LISTEN";
    renderMicrophoneControl();
    setVoiceStatus(state.microphoneError);
  }
}

function renderMicrophoneControl() {
  const control = $("#globalMicToggle")?.closest(".mic-global-control");
  const indicator = $("#microphoneStatus");
  const active = (state.listening || state.mediaStream?.active) && !state.microphoneMuted;
  const needsConsent = !state.microphoneConsent;
  const label = active ? "MUTE" : needsConsent ? "ENABLE" : "UNMUTE";
  if (control) {
    control.dataset.state = active ? "listening" : needsConsent ? "off" : "muted";
    const button = $("#globalMicToggle");
    if (button) {
      button.textContent = label;
      button.setAttribute("aria-pressed", String(active));
      button.setAttribute("aria-label", active ? "Mute microphone" : needsConsent ? "Enable wake-word microphone listening" : "Unmute microphone");
    }
  }
  if (indicator) indicator.querySelector("span").textContent = active
    ? "MIC ON — WAKE WORD ACTIVE"
    : needsConsent ? "MIC OFF — CONSENT REQUIRED" : state.microphoneError || "MICROPHONE MUTED";
  const voiceButton = $("#voiceMic");
  if (voiceButton) {
    voiceButton.classList.toggle("listening", active);
    voiceButton.innerHTML = `${icons.mic} ${active ? "MUTE MICROPHONE" : needsConsent ? "ENABLE WAKE WORD" : "UNMUTE MICROPHONE"}`;
    voiceButton.setAttribute("aria-pressed", String(active));
  }
  $("#chatMic")?.setAttribute("aria-label", active ? "Mute microphone" : needsConsent ? "Enable wake-word microphone listening" : "Unmute microphone");
}

function startVoiceInput() {
  if (state.microphoneMuted || !state.microphoneConsent) return;
  const generation = voiceCaptureGuard.snapshot();
  if (!voiceCaptureGuard.isCurrent(generation)) return;
  if (canUseLocalVoice()) {
    void startLocalVoiceInput();
    return;
  }

  if (!state.recognition || state.recognitionGeneration !== generation) {
    const oldRecognition = state.recognition;
    if (oldRecognition) {
      oldRecognition.onresult = null;
      oldRecognition.onerror = null;
      oldRecognition.onend = null;
      try { oldRecognition.stop(); } catch {}
    }
    state.recognition = createSpeechRecognition(generation);
    state.recognitionGeneration = generation;
  }
  if (!state.recognition) {
    toast("Voice recognition is not available here");
    return;
  }
  clearTimeout(state.voiceRestartTimer);
  state.listening = true;
  state.restartingVoice = false;
  $("#voiceMic")?.classList.add("listening");
  if ($("#voiceMic")) $("#voiceMic").innerHTML = `${icons.mic} STOP LISTENING`;
  setVoiceStatus(currentVoicePrompt());
  Orb.setMode("listening");
  try {
    state.recognition.start();
  } catch {}
  renderMicrophoneControl();
  renderStatus();
  renderVoiceDiagnostics();
}

function stopVoiceInput(resetStatus = true) {
  clearTimeout(state.voiceRestartTimer);
  clearTimeout(state.voiceCaptureTimer);
  cancelVoiceActivityMonitor();
  if (resetStatus) clearAwakeMode();
  state.restartingVoice = false;
  state.listening = false;
  $("#voiceMic")?.classList.remove("listening");
  if ($("#voiceMic")) $("#voiceMic").innerHTML = `${icons.mic} START LISTENING`;
  if (resetStatus && !state.speaking) {
    setVoiceStatus("READY");
    Orb.setMode("idle");
  }
  try {
    state.recognition?.stop();
  } catch {}
  stopLocalRecorder();
  renderMicrophoneControl();
  renderStatus();
}

function restartVoiceInput() {
  if (!state.listening || state.microphoneMuted || !state.microphoneConsent) return;
  if (canUseLocalVoice()) {
    scheduleLocalVoiceCapture();
    return;
  }
  if (!state.settings.alwaysListen && !isVoiceEnabledView()) {
    stopVoiceInput(false);
    return;
  }
  if (state.restartingVoice) return;
  state.restartingVoice = true;
  state.voiceRestartTimer = setTimeout(() => {
    state.restartingVoice = false;
    if (state.listening) startVoiceInput();
  }, 450);
}

function handleVoiceResult(event, generation = voiceCaptureGuard.snapshot()) {
  if (state.microphoneMuted || !state.microphoneConsent || !state.listening || !voiceCaptureGuard.isCurrent(generation)) return;
  let finalText = "";
  let interim = "";
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    const transcript = event.results[index][0].transcript;
    if (event.results[index].isFinal) finalText += transcript;
    else interim += transcript;
  }
  const heard = (finalText || interim).trim();
  $("#voiceTranscript").textContent = heard;
  setVoiceDebug({ heard: heard || "Listening...", wake: wakeDebugValue(heard), intent: "voice", action: "recognition", status: finalText ? "final" : "hearing" });
  Orb.pulse(0.6);
  if (!finalText) return;
  processVoiceText(finalText, generation);
}

function processVoiceText(text, captureGeneration = null) {
  if (captureGeneration !== null && (state.microphoneMuted || !state.microphoneConsent || !voiceCaptureGuard.isCurrent(captureGeneration))) return;
  const rawText = text.trim();
  const finalText = applyAccentCorrections(rawText);
  if (!finalText) {
    restartVoiceInput();
    return;
  }
  $("#voiceTranscript").textContent = finalText;
  if (rawText && finalText !== rawText) {
    setVoiceDebug({ heard: `${rawText} -> ${finalText}`, intent: "accent_correction", action: "normalize_speech", status: "completed" });
  }
  if (state.speaking && isInterruptCommand(finalText)) {
    setVoiceDebug({ heard: finalText, intent: "interrupt", action: "stop_speech", status: "completed" });
    interruptAPEX(finalText);
    return;
  }
  if (isContextResetCommand(finalText)) {
    setVoiceDebug({ heard: finalText, intent: "context_reset", action: "clear_voice_context", status: "completed" });
    clearVoiceContext();
    enterAwakeMode();
    speak("New topic. I am listening.");
    restartVoiceInput();
    return;
  }
  const wakeResult = commandAfterWake(finalText);
  const conversationOpener = isVoiceConversationOpener(finalText);
  if (state.settings.requireWakeWord && !state.awake && !wakeResult.matched) {
    setVoiceDebug({ heard: finalText, wake: "missed", intent: "wake_wait", action: "ignored", status: "waiting_for_apex" });
    setVoiceStatus(currentVoicePrompt());
    restartVoiceInput();
    return;
  }

  if (wakeResult.wakeOnly) {
    enterAwakeMode();
    setVoiceDebug({ heard: finalText, wake: "matched", intent: "wake", action: "wake_only", status: "awake" });
    speak(`Yes, ${addressName()}.`);
    restartVoiceInput();
    return;
  }

  if (wakeResult.matched || conversationOpener || state.awake || !state.settings.requireWakeWord) enterAwakeMode();
  const message = wakeResult.command || finalText;
  setVoiceDebug({ heard: message, wake: wakeResult.matched ? "matched" : conversationOpener ? "opener" : state.awake ? "awake" : "off", intent: wakeResult.matched ? "wake_command" : conversationOpener ? "conversation" : "command", action: "assistant_message", status: "thinking" });
  setVoiceStatus("THINKING");
  state.resumeVoiceAfterSpeech = true;
  stopVoiceInput(false);
  sendToAPEX(message, { fromVoice: true });
}

async function startLocalVoiceInput() {
  if (state.microphoneMuted || !state.microphoneConsent) return;
  clearTimeout(state.voiceRestartTimer);
  clearTimeout(state.voiceCaptureTimer);
  const generation = state.microphoneGeneration;
  state.listening = true;
  state.restartingVoice = false;
  $("#voiceMic")?.classList.add("listening");
  if ($("#voiceMic")) $("#voiceMic").innerHTML = `${icons.mic} STOP LISTENING`;
  setVoiceStatus(currentVoicePrompt());
  $("#voiceTranscript").textContent = "Listening...";
  Orb.setMode("listening");
  renderStatus();

  try {
    const stream = microphoneStreams.getActive(generation) ?? await microphoneStreams.acquire(
      generation,
      (token) => !state.microphoneMuted && state.microphoneConsent && token === state.microphoneGeneration,
      () => navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
    );
    if (state.microphoneMuted || generation !== state.microphoneGeneration || !microphoneStreams.owns(stream)) return;
    state.mediaStream = stream;
    state.voiceDiagnostics.mic = "online";
    state.voiceDiagnostics.lastError = "";
    setupVoiceAnalyser();
    scheduleLocalVoiceCapture();
  } catch (error) {
    if (state.microphoneMuted || generation !== state.microphoneGeneration) return;
    state.voiceDiagnostics.mic = "blocked";
    state.voiceDiagnostics.lastError = error.message || "Microphone access was blocked.";
    state.microphoneError = "MIC ACCESS BLOCKED — TAP TO RETRY";
    setVoiceStatus("MIC BLOCKED");
    $("#voiceTranscript").textContent = error.message || "Microphone access was blocked.";
    state.microphoneMuted = true;
    state.microphoneStartupSafe = false;
    state.microphoneGeneration += 1;
    voiceCaptureGuard.invalidate();
    microphoneStreams.stopAll();
    if (window.zeusWindow?.setMicrophoneMuted) await window.zeusWindow.setMicrophoneMuted(true);
    else localStorage.setItem("apex-microphone-muted", "true");
    stopVoiceInput(false);
  }
  renderMicrophoneControl();
  renderVoiceDiagnostics();
}

function scheduleLocalVoiceCapture() {
  if (!state.listening) return;
  clearTimeout(state.voiceCaptureTimer);
  cancelVoiceActivityMonitor();
  if (state.speaking) {
    state.voiceCaptureTimer = setTimeout(scheduleLocalVoiceCapture, 250);
    return;
  }
  state.voiceCaptureTimer = setTimeout(startVoiceActivityMonitor, 50);
}

function startVoiceActivityMonitor() {
  if (!state.listening || state.speaking || !state.mediaStream || state.transcribingVoice) {
    scheduleLocalVoiceCapture();
    return;
  }
  setupVoiceAnalyser();
  setVoiceStatus(currentVoicePrompt());
  $("#voiceTranscript").textContent = state.awake ? "Awake. Speak your command..." : "Listening for APEX...";

  const monitor = () => {
    if (!state.listening) return;
    if (state.speaking || state.transcribingVoice) {
      scheduleLocalVoiceCapture();
      return;
    }

    const level = readMicLevel();
    const now = Date.now();
    if (level > 0.01) Orb.pulse(Math.min(0.9, level * 8));

    if (level >= VAD_START_LEVEL) {
      state.lastSpeechAt = now;
      if (state.mediaRecorder?.state !== "recording") startVadRecording(now);
    }

    if (state.mediaRecorder?.state === "recording") {
      const duration = now - state.speechStartedAt;
      const silence = now - state.lastSpeechAt;
      if ((duration >= VAD_MIN_RECORD_MS && silence >= VAD_SILENCE_MS) || duration >= VAD_MAX_RECORD_MS) {
        stopLocalRecorder();
        return;
      }
    }

    state.voiceActivityFrame = requestAnimationFrame(monitor);
  };

  state.voiceActivityFrame = requestAnimationFrame(monitor);
}

function startVadRecording(now = Date.now()) {
  if (!state.listening || state.speaking || state.transcribingVoice || !state.mediaStream || state.mediaRecorder?.state === "recording") return;
  const mimeType = preferredAudioMimeType();
  state.mediaChunks = [];
  try {
    state.mediaRecorder = new MediaRecorder(state.mediaStream, mimeType ? { mimeType } : undefined);
  } catch (error) {
    setVoiceStatus("VOICE LIMITED");
    $("#voiceTranscript").textContent = error.message || "This microphone format is not supported.";
    return;
  }
  state.mediaRecorder.ondataavailable = (event) => {
    if (event.data?.size) state.mediaChunks.push(event.data);
  };
  state.mediaRecorder.onerror = () => {
    setVoiceStatus("MIC ERROR");
    scheduleLocalVoiceCapture();
  };
  state.mediaRecorder.onstop = () => transcribeLocalVoiceChunk();
  state.speechStartedAt = now;
  state.lastSpeechAt = now;
  setVoiceStatus(state.awake ? "LISTENING" : currentVoicePrompt());
  $("#voiceTranscript").textContent = "I hear you...";
  Orb.pulse(0.75);
  state.mediaRecorder.start(100);
}

async function transcribeLocalVoiceChunk() {
  if (!state.listening || !state.mediaChunks.length) {
    scheduleLocalVoiceCapture();
    return;
  }
  const captureGeneration = voiceCaptureGuard.snapshot();
  if (!voiceCaptureGuard.isCurrent(captureGeneration)) return;
  const controller = new AbortController();
  const untrack = voiceCaptureGuard.track(controller);
  state.transcribingVoice = true;
  setVoiceStatus("HEARING");
  setVoiceDebug({ intent: "voice", action: "transcribe", status: "hearing" });
  const blob = new Blob(state.mediaChunks, { type: state.mediaChunks[0].type || "audio/webm" });
  state.mediaChunks = [];
  try {
    const response = await fetch("/api/assistant/transcribe", {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "audio/webm"
      },
      body: blob,
      signal: controller.signal
    });
    const body = await response.json();
    if (!voiceCaptureGuard.isCurrent(captureGeneration)) return;
    if (!response.ok) throw new Error(body.error?.message || "Could not transcribe microphone audio.");
    state.voiceDiagnostics.transcription = "ready";
    state.voiceDiagnostics.lastError = "";
    const text = String(body.data || "").trim();
    if (text) {
      setVoiceDebug({ heard: text, intent: "voice", action: "transcribe", status: "final" });
      processVoiceText(text, captureGeneration);
    } else {
      setVoiceDebug({ heard: "No clear speech", intent: "voice", action: "transcribe", status: "no_speech" });
      $("#voiceTranscript").textContent = "Listening...";
      scheduleLocalVoiceCapture();
    }
  } catch (error) {
    if (!voiceCaptureGuard.isCurrent(captureGeneration) || error.name === "AbortError") return;
    state.voiceDiagnostics.transcription = "offline";
    state.voiceDiagnostics.lastError = error.message || "Local transcription is not ready.";
    setVoiceDebug({ intent: "voice", action: "transcribe", status: "error" });
    setVoiceStatus("VOICE SETUP NEEDED");
    $("#voiceTranscript").textContent = error.message || "Local transcription is not ready.";
    scheduleLocalVoiceCapture();
  } finally {
    untrack();
    state.transcribingVoice = false;
  }
  renderVoiceDiagnostics();
}

function stopLocalRecorder() {
  clearTimeout(state.voiceCaptureTimer);
  if (state.mediaRecorder?.state === "recording") {
    try {
      state.mediaRecorder.stop();
    } catch {}
  }
}

function startInterruptListener() {
  stopInterruptListener();
  if (!canUseLocalVoice() || state.microphoneMuted || !state.microphoneConsent) return;
  ensureVoiceStream()
    .then(() => recordInterruptChunk())
    .catch(() => {});
}

function stopInterruptListener() {
  clearTimeout(state.interruptTimer);
  state.interruptTimer = null;
  state.checkingInterrupt = false;
  state.interruptChunks = [];
  if (state.interruptRecorder?.state === "recording") {
    try {
      state.interruptRecorder.stop();
    } catch {}
  }
}

function recordInterruptChunk() {
  if (!state.speaking || state.checkingInterrupt || state.microphoneMuted || !state.microphoneConsent || !state.mediaStream) return;
  const mimeType = preferredAudioMimeType();
  state.interruptChunks = [];
  try {
    state.interruptRecorder = new MediaRecorder(state.mediaStream, mimeType ? { mimeType } : undefined);
  } catch {
    return;
  }
  state.interruptRecorder.ondataavailable = (event) => {
    if (event.data?.size) state.interruptChunks.push(event.data);
  };
  state.interruptRecorder.onstop = () => transcribeInterruptChunk();
  state.interruptRecorder.start(250);
  state.interruptTimer = setTimeout(() => {
    if (state.interruptRecorder?.state === "recording") {
      try {
        state.interruptRecorder.stop();
      } catch {}
    }
  }, 1_700);
}

async function transcribeInterruptChunk() {
  if (!state.speaking || !state.interruptChunks.length || state.microphoneMuted || !state.microphoneConsent) {
    if (state.speaking && !state.microphoneMuted && state.microphoneConsent) recordInterruptChunk();
    return;
  }
  const captureGeneration = voiceCaptureGuard.snapshot();
  if (!voiceCaptureGuard.isCurrent(captureGeneration)) return;
  const controller = new AbortController();
  const untrack = voiceCaptureGuard.track(controller);
  state.checkingInterrupt = true;
  const blob = new Blob(state.interruptChunks, { type: state.interruptChunks[0].type || "audio/webm" });
  state.interruptChunks = [];
  try {
    const response = await fetch("/api/assistant/transcribe", {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "audio/webm"
      },
      body: blob,
      signal: controller.signal
    });
    const body = await response.json();
    if (!voiceCaptureGuard.isCurrent(captureGeneration)) return;
    const text = response.ok ? String(body.data || "").trim() : "";
    if (isInterruptCommand(text)) {
      interruptAPEX(text);
      return;
    }
  } catch {
    // Interrupt listening is best-effort; normal speech should continue.
  } finally {
    untrack();
    state.checkingInterrupt = false;
  }
  if (state.speaking && !state.microphoneMuted && state.microphoneConsent && voiceCaptureGuard.isCurrent(captureGeneration)) recordInterruptChunk();
}

function cancelVoiceActivityMonitor() {
  if (!state.voiceActivityFrame) return;
  cancelAnimationFrame(state.voiceActivityFrame);
  state.voiceActivityFrame = null;
}

function setupVoiceAnalyser() {
  if (state.analyser || !state.mediaStream) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  state.audioContext = new AudioContext();
  state.audioSource = state.audioContext.createMediaStreamSource(state.mediaStream);
  state.analyser = state.audioContext.createAnalyser();
  state.analyser.fftSize = 512;
  state.analyser.smoothingTimeConstant = 0.72;
  state.analyserData = new Uint8Array(state.analyser.fftSize);
  state.audioSource.connect(state.analyser);
  state.audioContext.resume?.().catch(() => {});
}

function readMicLevel() {
  if (!state.analyser || !state.analyserData) return 0;
  state.analyser.getByteTimeDomainData(state.analyserData);
  let sum = 0;
  for (const value of state.analyserData) {
    const sample = (value - 128) / 128;
    sum += sample * sample;
  }
  return Math.sqrt(sum / state.analyserData.length);
}

function canUseLocalVoice() {
  return Boolean(window.zeusWindow && navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

function preferredAudioMimeType() {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
  return types.find((type) => window.MediaRecorder?.isTypeSupported(type)) || "";
}

async function runVoiceCheck() {
  activateView("voice");
  setVoiceStatus("CHECKING");
  setVoiceDebug({ heard: "Voice check", intent: "diagnostic", action: "voice_check", status: "checking" });
  $("#voiceTranscript").textContent = "Checking microphone and voice systems...";
  try {
    if (state.microphoneConsent && !state.microphoneMuted && state.mediaStream?.active) {
      state.voiceDiagnostics.mic = "online";
    } else if (!state.microphoneConsent) {
      state.voiceDiagnostics.mic = "limited";
      $("#voiceTranscript").textContent = "Enable wake-word listening to grant microphone access.";
    } else {
      state.voiceDiagnostics.mic = "muted";
      $("#voiceTranscript").textContent = "Microphone is muted. Use the visible microphone control to unmute.";
    }
    state.voiceDiagnostics.transcription = canUseLocalVoice() ? "ready" : "offline";
    await loadMetrics();
    renderStatus();
    const local = canUseLocalVoice() ? "local transcription is ready" : "local transcription is limited";
    if (state.microphoneConsent && !state.microphoneMuted) {
      $("#voiceTranscript").textContent = `Mic ${state.mediaStream?.active ? "online" : "limited"}; speech ${window.speechSynthesis ? "online" : "offline"}; ${local}.`;
    }
    setVoiceStatus("READY");
    setVoiceDebug({ intent: "diagnostic", action: "voice_check", status: "completed" });
    if (state.microphoneConsent && !state.microphoneMuted) speak("Voice diagnostics complete.");
  } catch (error) {
    state.voiceDiagnostics.mic = "blocked";
    state.voiceDiagnostics.lastError = error.message || "Voice check failed.";
    $("#voiceTranscript").textContent = state.voiceDiagnostics.lastError;
    setVoiceStatus("MIC BLOCKED");
    setVoiceDebug({ intent: "diagnostic", action: "voice_check", status: "error" });
  }
  renderVoiceDiagnostics();
}

async function refreshKokoroStatus() {
  try {
    const response = await api("/api/assistant/speech/status");
    state.voiceDiagnostics.kokoro = response.data?.status || "standby";
    renderKokoroStatus(response.data);
    renderVoiceDiagnostics();
  } catch {
    state.voiceDiagnostics.kokoro = "offline";
    renderKokoroStatus();
    renderVoiceDiagnostics();
  }
}

async function warmKokoroOnLaunch() {
  if (state.settings.ttsProvider !== "kokoro") return;
  if (["warming", "ready"].includes(state.voiceDiagnostics.kokoro)) return;
  warmKokoro({ quiet: true });
}

async function warmKokoro({ quiet = false } = {}) {
  if (state.voiceDiagnostics.kokoro === "warming") return;
  state.voiceDiagnostics.kokoro = "warming";
  renderKokoroStatus();
  renderVoiceDiagnostics();
  if (!quiet) toast("Warming Kokoro voice");

  try {
    const response = await api("/api/assistant/speech/warm", { method: "POST", body: JSON.stringify({}) });
    state.voiceDiagnostics.kokoro = response.data?.status || "ready";
    renderKokoroStatus(response.data);
    renderVoiceDiagnostics();
    if (!quiet) toast("Kokoro ready");
  } catch (error) {
    state.voiceDiagnostics.kokoro = "offline";
    renderKokoroStatus();
    renderVoiceDiagnostics();
    if (!quiet) toast(error.message || "Kokoro could not warm up");
  }
}

async function testVoice() {
  if (state.settings.ttsProvider !== "kokoro") {
    await saveSettings({ ttsProvider: "kokoro" });
  }
  await warmKokoro({ quiet: true });
  speak(`APEX voice test. Kokoro is online using ${state.settings.kokoroVoice || "bm_george"}.`);
}

async function applyVoicePreset(preset) {
  const config = VOICE_PRESETS[preset] || VOICE_PRESETS["uk-deep"];
  await saveSettings({
    favoriteVoicePreset: preset,
    ttsProvider: "kokoro",
    ...config
  });
}

function renderKokoroStatus(details = null) {
  const element = $("#kokoroStatus");
  if (!element) return;
  const status = details?.status || state.voiceDiagnostics.kokoro || "standby";
  element.textContent = kokoroStatusLabel(status);
  element.className = `status-chip ${status}`;
  if (details?.invalidSavedVoice) element.title = "Saved Kokoro voice was invalid, so APEX is using bm_george.";
  else element.removeAttribute("title");
}

function kokoroStatusLabel(status) {
  return {
    ready: "Ready",
    warming: "Warming",
    standby: "Standby",
    offline: "Offline",
    error: "Error"
  }[status] || "Standby";
}

async function ensureVoiceStream() {
  if (!state.microphoneConsent || state.microphoneMuted) throw new Error("Microphone is not enabled.");
  const generation = state.microphoneGeneration;
  const stream = await microphoneStreams.acquire(
    generation,
    (token) => !state.microphoneMuted && state.microphoneConsent && token === state.microphoneGeneration,
    () => navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    })
  );
  if (state.microphoneMuted || generation !== state.microphoneGeneration || !microphoneStreams.owns(stream)) {
    throw new Error("Microphone was muted.");
  }
  state.mediaStream = stream;
  state.voiceDiagnostics.mic = "online";
  setupVoiceAnalyser();
  renderVoiceDiagnostics();
  return state.mediaStream;
}

function commandAfterWake(text) {
  if (!state.settings.requireWakeWord) return { matched: true, wakeOnly: false, command: text };
  if (state.awake && !containsWakeName(text)) return { matched: true, wakeOnly: false, command: text };

  const normalized = normalize(text);
  const names = [state.settings.wakeName, ...(state.settings.wakeAliases ?? [])].filter(Boolean);
  for (const name of names) {
    const normalizedName = normalize(name);
    if (!normalizedName) continue;
    if (normalized === normalizedName || normalized === `wake up ${normalizedName}` || normalized === `${normalizedName} wake up`) {
      return { matched: true, wakeOnly: true, command: "" };
    }

    if (normalized.startsWith(`${normalizedName} `)) {
      return { matched: true, wakeOnly: false, command: stripWakeName(text, name) };
    }

    const wakePrefix = `wake up ${normalizedName} `;
    if (normalized.startsWith(wakePrefix)) {
      return { matched: true, wakeOnly: false, command: stripWakeName(text, name).replace(/^wake up\s+/i, "").trim() };
    }

    if (normalized.endsWith(` ${normalizedName}`)) {
      return { matched: true, wakeOnly: false, command: stripWakeNameSuffix(text, name) };
    }
  }
  return { matched: false, wakeOnly: false, command: "" };
}

function wakeDebugValue(text) {
  if (!text) return "none";
  if (!state.settings.requireWakeWord) return "off";
  if (state.awake) return "awake";
  const wakeResult = commandAfterWake(text);
  if (wakeResult.matched) return "matched";
  return isVoiceConversationOpener(text) ? "opener" : "missed";
}

function isVoiceConversationOpener(text) {
  const normalized = normalize(text);
  return [
    "hi",
    "hello",
    "hey",
    "hey there",
    "yo",
    "good morning",
    "good afternoon",
    "good evening",
    "good night",
    "how are you",
    "how are you doing",
    "are you there",
    "can you hear me",
    "thank you",
    "thanks",
    "sorry",
    "excuse me",
    "one question",
    "i have a question",
    "nice to meet you",
    "are you ready"
  ].some((phrase) => normalized === phrase || normalized.startsWith(`${phrase} `));
}

function runVoiceTrainingPhrase(phrase) {
  activateView("training");
  $("#voiceTranscript").textContent = phrase;
  setVoiceDebug({ heard: phrase, wake: wakeDebugValue(phrase), intent: "training", action: "simulate_phrase", status: "thinking" });
  processVoiceText(phrase);
}

function replayLastVoiceReply() {
  const lastReply = state.voiceContext.lastAssistant
    || [...state.history].reverse().find((message) => message.role === "assistant" || message.role === "ai")?.content
    || "";
  if (!lastReply) {
    toast("No response to replay yet");
    setVoiceDebug({ intent: "replay", action: "replay_last", status: "error" });
    return;
  }
  setVoiceDebug({ heard: "Replay last response", intent: "replay", action: "replay_last", status: "speaking" });
  speak(lastReply);
}

function assistantMessageRequest(message, { fromVoice = false, voiceContext = {} } = {}) {
  return { message, preferFast: fromVoice,
    ...(fromVoice ? { voiceContext: { lastUser: voiceContext.lastUser, lastAssistant: voiceContext.lastAssistant } } : {}) };
}

function updateVoiceContext(userMessage, assistantReply) {
  state.voiceContext = {
    topic: summarizeContextTopic(userMessage),
    lastUser: userMessage,
    lastAssistant: assistantReply,
    updatedAt: Date.now()
  };
  renderVoiceContext();
}

function clearVoiceContext() {
  state.voiceContext = {
    topic: "",
    lastUser: "",
    lastAssistant: "",
    updatedAt: 0
  };
  renderVoiceContext();
}

function renderVoiceContext() {
  const targets = ["#voiceContext", "#voiceTrainingContext"].map((selector) => $(selector)).filter(Boolean);
  if (!targets.length) return;
  if (!state.voiceContext.lastUser) {
    targets.forEach((element) => {
      element.textContent = "No active voice context.";
    });
    return;
  }
  const text = `Context: ${state.voiceContext.topic}. Last: ${state.voiceContext.lastUser}`;
  targets.forEach((element) => {
    element.textContent = text;
  });
}

function renderVoiceDebugReason() {
  const element = $("#voiceDebugReason");
  if (!element) return;
  element.textContent = voiceDebugReason();
}

function voiceDebugReason() {
  const status = state.voiceDebug.status;
  const intent = state.voiceDebug.intent;
  const wake = state.voiceDebug.wake;

  if (status === "waiting_for_apex") return `APEX heard speech, but wake word detection did not match "${state.settings.wakeName || "APEX"}".`;
  if (status === "error") return "APEX hit an error while processing this voice request.";
  if (status === "hearing") return "APEX is hearing audio and waiting for a final transcript.";
  if (status === "thinking") return "APEX accepted the phrase and is deciding what action or reply fits.";
  if (status === "awake") return "APEX matched the wake phrase and is listening for the next command.";
  if (status === "completed") return "APEX completed the matched intent or action.";
  if (wake === "matched") return "Wake word matched. APEX should respond.";
  if (intent === "conversation") return "APEX is treating this as normal conversation.";
  return "Waiting for voice input.";
}

function summarizeContextTopic(text) {
  const cleaned = String(text).replace(/\s+/g, " ").trim();
  if (!cleaned) return "voice session";
  return cleaned.length > 54 ? `${cleaned.slice(0, 51)}...` : cleaned;
}

function isContextResetCommand(text) {
  const normalized = normalize(text);
  return [
    "forget that",
    "clear context",
    "new topic",
    "reset context",
    "drop that",
    "never mind",
    "nevermind"
  ].includes(normalized);
}

function containsWakeName(text) {
  const normalized = normalize(text);
  const names = [state.settings.wakeName, ...(state.settings.wakeAliases ?? [])].filter(Boolean);
  return names.some((name) => {
    const normalizedName = normalize(name);
    return normalizedName && new RegExp(`\\b${escapeRegExp(normalizedName)}\\b`).test(normalized);
  });
}

function enterAwakeMode() {
  state.awake = true;
  clearTimeout(state.awakeTimer);
  setVoiceStatus("AWAKE");
  renderStatus();
  state.awakeTimer = setTimeout(() => {
    state.awake = false;
    if (state.listening && !state.speaking) setVoiceStatus(currentVoicePrompt());
    renderStatus();
  }, AWAKE_WINDOW_MS);
}

function clearAwakeMode() {
  clearTimeout(state.awakeTimer);
  state.awake = false;
}

function currentVoicePrompt() {
  if (state.awake) return "AWAKE";
  if (!state.settings.requireWakeWord) return "LISTENING";
  return `SAY ${state.settings.wakeName?.toUpperCase() || "APEX"}`;
}

function stripWakeName(text, name) {
  const pattern = new RegExp(`^\\s*(?:wake\\s+up\\s+)?${escapeRegExp(name)}\\b`, "i");
  return text.replace(pattern, "").trim();
}

function stripWakeNameSuffix(text, name) {
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\s*$`, "i");
  return text.replace(pattern, "").trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isInterruptCommand(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  const wakeNames = [state.settings.wakeName, ...(state.settings.wakeAliases ?? [])]
    .filter(Boolean)
    .map((name) => normalize(name))
    .filter(Boolean);
  const commands = [
    "stop",
    "pause",
    "cancel",
    "quiet",
    "be quiet",
    "silence",
    "enough",
    "hold on",
    "wait"
  ];
  return commands.some((command) => {
    if (normalized === command) return true;
    return wakeNames.some((name) => normalized === `${name} ${command}` || normalized === `${name} please ${command}`);
  });
}

function spokenReplyFor(reply, action, { fromVoice = false } = {}) {
  if (!state.settings.voiceRepliesEnabled) return "";
  if (!fromVoice) return "";
  const mode = state.settings.voiceResponseMode || "full";
  const type = action?.type || "chat";
  const intent = action?.intent || "";

  if (mode === "wake_only") return "";
  if (mode === "full") return reply;

  if (mode === "silent_commands") {
    if (type === "conversation" && shouldSpeakConversationIntent(intent)) return reply;
    if (action?.status === "refused" || action?.status === "needs_confirmation") return reply;
    return "";
  }

  if (mode === "short") {
    if (type === "conversation") return reply;
    return shortVoiceReply(action, { fromVoice });
  }

  return fromVoice ? reply : "";
}

function shouldSpeakConversationIntent(intent) {
  return [
    "greeting",
    "goodnight",
    "wellbeing",
    "user_wellbeing",
    "user_not_well",
    "thanks",
    "welcome",
    "reassurance",
    "courtesy",
    "polite_request",
    "question_invite",
    "presence",
    "goodbye",
    "humor",
    "support"
  ].includes(intent);
}

function shouldSpeakErrors({ fromVoice = false } = {}) {
  const mode = state.settings.voiceResponseMode || "full";
  return state.settings.voiceRepliesEnabled && (fromVoice || mode !== "wake_only");
}

function shortVoiceReply(action, { fromVoice = false } = {}) {
  const status = action?.status || "completed";
  if (status === "needs_confirmation") return "I need your confirmation.";
  if (status === "refused") return "I cannot do that.";
  if (status === "cancelled") return "Cancelled.";

  const type = action?.type || "chat";
  const replies = {
    create_task: "Task created.",
    update_task: "Task updated.",
    delete_task: "Task deleted.",
    create_note: "Note saved.",
    create_reminder: "Reminder set.",
    delete_reminder: "Reminder cleared.",
    search: "I found results.",
    search_memory: "I found memory results.",
    search_files: "I found matching files.",
    open_file: "Opening it.",
    open_computer_target: "Opening it.",
    run_routine: "Routine started.",
    switch_mode: "Mode updated.",
    show_profile: "Profile shown.",
    open_coding_setup: "Coding setup opened.",
    teach_conversation_rule: "I learned that.",
    clear_tasks: "Tasks cleared.",
    clear_notes: "Notes cleared.",
    clear_reminders: "Reminders cleared.",
    chat: fromVoice ? "Done." : ""
  };
  return replies[type] ?? (fromVoice ? "Done." : "");
}

function speak(text, { allowFallback = true, preferSystem = false } = {}) {
  if (!state.settings.voiceRepliesEnabled) {
    if (state.resumeVoiceAfterSpeech) resumeAwakeListening();
    return;
  }
  if (state.settings.ttsProvider === "kokoro" && !preferSystem) {
    speakWithKokoro(text).catch((error) => {
      setVoiceDebug({ intent: "tts", action: "kokoro", status: "error" });
      toast("Kokoro voice unavailable; using system voice");
      if (allowFallback) speak(text, { allowFallback: false });
      else finishSpeech();
    });
    return;
  }
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    if (state.resumeVoiceAfterSpeech) resumeAwakeListening();
    return;
  }
  window.speechSynthesis.cancel();
  stopKokoroAudio();
  stopSpeechPulse();
  state.interruptedSpeech = false;
  state.speaking = true;
  Orb.setMode("speaking");
  setVoiceStatus("SPEAKING");
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = state.voices.find((voice) => voice.name === state.settings.voiceName) ?? null;
  utterance.lang = state.settings.voiceLang || utterance.voice?.lang || navigator.language || "en-US";
  utterance.rate = Number(state.settings.voiceRate) || 1;
  utterance.pitch = Number(state.settings.voicePitch) || 1;
  utterance.onboundary = () => Orb.pulse(0.95);
  utterance.onstart = () => {
    startSpeechPulse(text);
    startInterruptListener();
  };
  utterance.onend = utterance.onerror = () => {
    finishSpeech();
  };
  window.speechSynthesis.speak(utterance);
}

async function speakWithKokoro(text) {
  window.speechSynthesis?.cancel();
  stopKokoroAudio();
  stopSpeechPulse();
  state.interruptedSpeech = false;
  state.speaking = true;
  Orb.setMode("speaking");
  setVoiceStatus("SPEAKING");
  setVoiceDebug({ intent: "tts", action: "kokoro", status: "thinking" });

  const response = await fetch("/api/assistant/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text })
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message || "Kokoro TTS is not available.");
  }

  const blob = await response.blob();
  const audioUrl = URL.createObjectURL(blob);
  const audio = new Audio(audioUrl);
  state.speechAudio = audio;
  state.speechAudioUrl = audioUrl;

  audio.onplay = () => {
    setVoiceDebug({ intent: "tts", action: "kokoro", status: "speaking" });
    startKokoroAudioPulse(audio);
    startInterruptListener();
  };
  audio.onended = audio.onerror = () => {
    stopKokoroAudio(false);
    finishSpeech();
  };

  await audio.play();
}

function finishSpeech() {
  state.speaking = false;
  stopInterruptListener();
  stopSpeechPulse();
  stopKokoroAudio(false);
  if (state.interruptedSpeech) {
    state.interruptedSpeech = false;
    resumeAwakeListening();
    return;
  }
  if (state.resumeVoiceAfterSpeech) {
    resumeAwakeListening();
    return;
  }
  if (state.listening) {
    Orb.setMode("listening");
    setVoiceStatus(currentVoicePrompt());
  } else {
    Orb.setMode("idle");
    setVoiceStatus("READY");
  }
}

function interruptAPEX(text = "") {
  state.interruptedSpeech = true;
  state.resumeVoiceAfterSpeech = true;
  $("#voiceTranscript").textContent = text ? `Interrupted: ${text}` : "Interrupted.";
  setVoiceStatus("INTERRUPTED");
  stopInterruptListener();
  window.speechSynthesis?.cancel();
  stopKokoroAudio();
  state.speaking = false;
  stopSpeechPulse();
  Orb.setMode("listening");
  resumeAwakeListening();
}

function stopKokoroAudio(pause = true) {
  if (state.speechPlaybackFrame) {
    cancelAnimationFrame(state.speechPlaybackFrame);
    state.speechPlaybackFrame = null;
  }
  if (pause && state.speechAudio) {
    try {
      state.speechAudio.pause();
      state.speechAudio.currentTime = 0;
    } catch {}
  }
  if (state.speechAudioUrl) {
    URL.revokeObjectURL(state.speechAudioUrl);
    state.speechAudioUrl = "";
  }
  state.speechAudio = null;
}

function startKokoroAudioPulse(audio) {
  if (!window.AudioContext && !window.webkitAudioContext) {
    startSpeechPulse("");
    return;
  }

  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    state.speechPlaybackContext ??= new AudioContextClass();
    const source = state.speechPlaybackContext.createMediaElementSource(audio);
    const analyser = state.speechPlaybackContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    analyser.connect(state.speechPlaybackContext.destination);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const pulse = () => {
      analyser.getByteFrequencyData(data);
      const average = data.reduce((sum, value) => sum + value, 0) / Math.max(data.length, 1);
      Orb.pulse(Math.min(1, average / 90));
      if (!audio.paused && !audio.ended) state.speechPlaybackFrame = requestAnimationFrame(pulse);
    };
    pulse();
  } catch {
    startSpeechPulse("");
  }
}

function resumeAwakeListening() {
  state.resumeVoiceAfterSpeech = false;
  if (state.microphoneMuted || !state.microphoneConsent || !voiceCaptureGuard.isCurrent(voiceCaptureGuard.snapshot())) {
    setVoiceStatus(state.microphoneMuted ? "MICROPHONE MUTED" : "MICROPHONE CONSENT REQUIRED");
    return;
  }
  enterAwakeMode();
  if (!isVoiceEnabledView()) activateView("voice");
  if (!state.listening) startVoiceInput();
  Orb.setMode("listening");
  setVoiceStatus(currentVoicePrompt());
}

function startSpeechPulse(text) {
  const words = String(text).split(/\s+/).filter(Boolean);
  let index = 0;
  Orb.pulse(0.95);
  state.speechPulseTimer = setInterval(() => {
    const word = words[index % Math.max(words.length, 1)] ?? "";
    const strength = Math.min(1, 0.35 + word.length / 14);
    Orb.pulse(strength);
    index += 1;
  }, 115);
}

function stopSpeechPulse() {
  if (!state.speechPulseTimer) return;
  clearInterval(state.speechPulseTimer);
  state.speechPulseTimer = null;
}

function loadVoices() {
  state.voices = window.speechSynthesis?.getVoices() ?? [];
  const select = $("#voiceSelect");
  if (!select) return;
  select.replaceChildren();
  const kokoroOption = document.createElement("option");
  kokoroOption.value = "__kokoro__";
  kokoroOption.textContent = `Kokoro TTS (${state.settings.kokoroVoice || "bm_george"})`;
  select.append(kokoroOption);
  const option = document.createElement("option");
  option.value = "";
  option.textContent = "System default";
  select.append(option);
  state.voices.forEach((voice) => {
    const voiceOption = document.createElement("option");
    voiceOption.value = voice.name;
    voiceOption.textContent = `${voice.name} (${voice.lang})`;
    select.append(voiceOption);
  });
  select.value = state.settings.ttsProvider === "kokoro" ? "__kokoro__" : state.settings.voiceName || "";
}

function renderKokoroVoiceOptions() {
  const select = $("#setKokoroVoice");
  if (!select || select.children.length) return;
  KOKORO_VOICES.forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = `${label} (${value})`;
    select.append(option);
  });
}

function setVoiceStatus(text) {
  const element = $("#voiceStatus");
  if (element) element.textContent = text;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {})
    },
    ...options
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message ?? "Request failed.");
    error.status = response.status;
    error.code = data.error?.code;
    throw error;
  }
  return data;
}

function isTaskDone(id) {
  return Boolean(state.tasks.find((task) => task.id === id)?.completed);
}

function addressName() {
  const names = [
    state.settings.userName,
    ...(state.settings.addressNames ?? []),
    "Boss",
    "Master",
    "Sir"
  ].filter(Boolean);
  return names[Math.floor(Math.random() * names.length)];
}

function defaultReminderDate() {
  const date = new Date();
  date.setHours(date.getHours() + 1, 0, 0, 0);
  return date.toISOString();
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], { month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function isLight() {
  return state.settings.theme === "light";
}

function normalize(value) {
  return String(value).toLowerCase().replace(/[^\w\s]/g, "").replace(/\s+/g, " ").trim();
}

function applyAccentCorrections(value) {
  let text = String(value || "").trim();
  if (!text) return "";
  for (const correction of state.settings.accentCorrections ?? []) {
    text = replaceLoosePhrase(text, correction.from, correction.to);
  }
  return text.replace(/\s+/g, " ").trim();
}

function replaceLoosePhrase(text, from, to) {
  const escaped = String(from || "")
    .trim()
    .split(/\s+/)
    .map((part) => escapeRegExp(part))
    .join("[\\s\\-]+");
  if (!escaped) return text;
  return text.replace(new RegExp(`\\b${escaped}\\b`, "gi"), to);
}

function splitCsv(value) {
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitSources(value) {
  return String(value || "")
    .split(/\n|\|/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function clampVoiceNumber(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1.8, Math.max(0.5, number));
}

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function titleCase(value) {
  return String(value ?? "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function toast(message) {
  const wrap = $("#toasts");
  if (!wrap) return;
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  wrap.append(node);
  setTimeout(() => node.remove(), 2600);
}
