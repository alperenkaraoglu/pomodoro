(() => {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'pomodoro_settings_v1',
    theme: 'pomodoro_theme_v1',
    stats: 'pomodoro_stats_v1',
  };

  const DEFAULT_SETTINGS = {
    focus: 25,
    short: 5,
    long: 15,
    autoStart: false,
    sound: true,
    whiteNoise: true,
    whiteNoiseVolume: 45,
  };

  const MODE_META = {
    focus: {
      label: 'Odak',
      status: 'Odaklanma zamanı',
    },
    short: {
      label: 'Kısa Mola',
      status: 'Kısa bir mola',
    },
    long: {
      label: 'Uzun Mola',
      status: 'Uzun bir mola',
    },
  };

  const RING_RADIUS = 124;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  const dom = {
    body: document.body,
    modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
    ringProgress: document.getElementById('ring-progress'),
    timerDisplay: document.getElementById('timer-display'),
    timerStatus: document.getElementById('timer-status'),
    toggleBtn: document.getElementById('toggle-btn'),
    resetBtn: document.getElementById('reset-btn'),
    skipBtn: document.getElementById('skip-btn'),
    cycleDots: Array.from(document.querySelectorAll('#cycle-dots .cycle-dot')),
    todayCount: document.getElementById('today-count'),
    whiteNoiseToggleBtn: document.getElementById('whitenoise-toggle-btn'),
    soundToggleBtn: document.getElementById('sound-toggle-btn'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    settingsModal: document.getElementById('settings-modal'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
    settingsForm: document.getElementById('settings-form'),
    inputFocus: document.getElementById('input-focus'),
    inputShort: document.getElementById('input-short'),
    inputLong: document.getElementById('input-long'),
    inputAutostart: document.getElementById('input-autostart'),
    inputSound: document.getElementById('input-sound'),
    inputWhiteNoise: document.getElementById('input-whitenoise'),
    inputWhiteNoiseVolume: document.getElementById('input-whitenoise-volume'),
    whiteNoiseVolumeValue: document.getElementById('whitenoise-volume-value'),
    whiteNoiseVolumeRow: document.getElementById('whitenoise-volume-row'),
    defaultsBtn: document.getElementById('defaults-btn'),
    cancelBtn: document.getElementById('cancel-btn'),
  };

  let settings = loadSettings();
  let theme = loadTheme();
  let stats = loadStats();

  let currentMode = 'focus';
  let totalMs = settings.focus * 60 * 1000;
  let remainingMs = totalMs;
  let isRunning = false;
  let hasStarted = false;
  let endTimestamp = 0;
  let tickIntervalId = null;
  let audioCtx = null;
  let whiteNoiseBuffer = null;
  let whiteNoiseNodes = null;

  function getLocalDateKey() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function safeGetStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeSetStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
  }

  function clampInt(value, min, max, fallback) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isNaN(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function loadSettings() {
    const raw = safeGetStorage(STORAGE_KEYS.settings);
    if (!raw) return { ...DEFAULT_SETTINGS };
    try {
      const parsed = JSON.parse(raw);
      return {
        focus: clampInt(parsed.focus, 1, 120, DEFAULT_SETTINGS.focus),
        short: clampInt(parsed.short, 1, 60, DEFAULT_SETTINGS.short),
        long: clampInt(parsed.long, 1, 60, DEFAULT_SETTINGS.long),
        autoStart: Boolean(parsed.autoStart),
        sound: parsed.sound === undefined ? DEFAULT_SETTINGS.sound : Boolean(parsed.sound),
        whiteNoise:
          parsed.whiteNoise === undefined ? DEFAULT_SETTINGS.whiteNoise : Boolean(parsed.whiteNoise),
        whiteNoiseVolume: clampInt(
          parsed.whiteNoiseVolume,
          5,
          100,
          DEFAULT_SETTINGS.whiteNoiseVolume
        ),
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    safeSetStorage(STORAGE_KEYS.settings, JSON.stringify(settings));
  }

  function loadTheme() {
    const saved = safeGetStorage(STORAGE_KEYS.theme);
    return saved === 'light' ? 'light' : 'dark';
  }

  function saveTheme() {
    safeSetStorage(STORAGE_KEYS.theme, theme);
  }

  function loadStats() {
    const today = getLocalDateKey();
    const raw = safeGetStorage(STORAGE_KEYS.stats);
    if (!raw) {
      return { date: today, completedToday: 0, cycleCount: 0 };
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed.date !== today) {
        return { date: today, completedToday: 0, cycleCount: 0 };
      }
      return {
        date: today,
        completedToday: Math.max(0, Number.parseInt(parsed.completedToday, 10) || 0),
        cycleCount: clampInt(parsed.cycleCount, 0, 4, 0),
      };
    } catch {
      return { date: today, completedToday: 0, cycleCount: 0 };
    }
  }

  function saveStats() {
    safeSetStorage(STORAGE_KEYS.stats, JSON.stringify(stats));
  }

  function ensureCurrentDayStats() {
    const today = getLocalDateKey();
    if (stats.date !== today) {
      stats = { date: today, completedToday: 0, cycleCount: 0 };
      saveStats();
    }
  }

  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function getWhiteNoiseBuffer(ctx) {
    if (whiteNoiseBuffer && whiteNoiseBuffer.sampleRate === ctx.sampleRate) {
      return whiteNoiseBuffer;
    }

    const mainFrames = Math.floor(ctx.sampleRate * 5);
    const fadeFrames = Math.floor(ctx.sampleRate * 0.25);
    const totalFrames = mainFrames + fadeFrames;
    const buffer = ctx.createBuffer(2, mainFrames, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const raw = new Float32Array(totalFrames);
      let brown = 0;
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      let sum = 0;

      for (let i = 0; i < totalFrames; i += 1) {
        const white = Math.random() * 2 - 1;

        // Deep Brownian rumble (-6 dB/octave)
        brown = (brown + 0.022 * white) / 1.022;

        // Paul Kellet pink noise for natural mid-body smoothness
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;

        const sample = brown * 0.82 + pink * 0.18;
        raw[i] = sample;
        sum += sample;
      }

      const dcOffset = sum / totalFrames;
      const data = buffer.getChannelData(ch);

      for (let i = 0; i < mainFrames; i += 1) {
        data[i] = raw[i] - dcOffset;
      }

      // Crossfade tail into the start of the loop for click-free looping
      for (let i = 0; i < fadeFrames; i += 1) {
        const t = i / fadeFrames;
        const tailSample = raw[mainFrames + i] - dcOffset;
        data[i] = data[i] * t + tailSample * (1 - t);
      }

      let peak = 0;
      for (let i = 0; i < mainFrames; i += 1) {
        const abs = Math.abs(data[i]);
        if (abs > peak) peak = abs;
      }

      if (peak > 0) {
        const scale = 0.85 / peak;
        for (let i = 0; i < mainFrames; i += 1) {
          data[i] *= scale;
        }
      }
    }

    whiteNoiseBuffer = buffer;
    return buffer;
  }

  function getWhiteNoiseTargetGain(volume) {
    const clamped = clampInt(volume, 5, 100, DEFAULT_SETTINGS.whiteNoiseVolume);
    const norm = clamped / 100;
    return norm * norm * 0.36;
  }

  function setNoisePlaybackIndicator(playing) {
    dom.body.setAttribute('data-noise', playing ? 'playing' : 'idle');
    dom.whiteNoiseToggleBtn.classList.toggle('is-playing', playing);
  }

  function startWhiteNoise() {
    if (whiteNoiseNodes) {
      setNoisePlaybackIndicator(true);
      return;
    }
    const ctx = getAudioContext();
    if (!ctx) {
      setNoisePlaybackIndicator(false);
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = getWhiteNoiseBuffer(ctx);
    source.loop = true;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 35;
    highpass.Q.value = 0.7;

    const lowshelf = ctx.createBiquadFilter();
    lowshelf.type = 'lowshelf';
    lowshelf.frequency.value = 155;
    lowshelf.gain.value = 5.5;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1050;
    lowpass.Q.value = 0.55;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const targetGain = getWhiteNoiseTargetGain(settings.whiteNoiseVolume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(targetGain, now + 0.4);

    source.connect(highpass);
    highpass.connect(lowshelf);
    lowshelf.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(ctx.destination);

    source.start(now);
    whiteNoiseNodes = { source, filters: [highpass, lowshelf, lowpass], gain };
    setNoisePlaybackIndicator(true);
  }

  function updateWhiteNoiseVolume(volume) {
    if (!whiteNoiseNodes || !audioCtx) return;
    const now = audioCtx.currentTime;
    const targetGain = getWhiteNoiseTargetGain(volume);
    whiteNoiseNodes.gain.gain.cancelScheduledValues(now);
    whiteNoiseNodes.gain.gain.setValueAtTime(whiteNoiseNodes.gain.gain.value, now);
    whiteNoiseNodes.gain.gain.linearRampToValueAtTime(targetGain, now + 0.08);
  }

  function stopWhiteNoise() {
    const active = whiteNoiseNodes;
    whiteNoiseNodes = null;
    setNoisePlaybackIndicator(false);
    if (!active || !audioCtx) return;

    const { source, gain } = active;
    const now = audioCtx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.linearRampToValueAtTime(0.0001, now + 0.25);
      source.stop(now + 0.28);
    } catch {
      // Ignore if node was already stopped
    }
  }

  function syncWhiteNoiseState() {
    const shouldPlay = isRunning && currentMode === 'focus' && settings.whiteNoise;
    if (shouldPlay) {
      startWhiteNoise();
    } else {
      stopWhiteNoise();
    }
  }

  function playChime() {
    if (!settings.sound) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0, duration: 0.48 }, // C5
      { freq: 783.99, start: 0.16, duration: 0.72 }, // G5
    ];

    notes.forEach(({ freq, start, duration }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);

      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.linearRampToValueAtTime(0.14, now + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + start);
      osc.stop(now + start + duration + 0.02);
    });
  }

  function applyTheme() {
    dom.body.setAttribute('data-theme', theme);
    const isLight = theme === 'light';
    dom.themeToggleBtn.setAttribute('aria-label', isLight ? 'Koyu temaya geç' : 'Açık temaya geç');
    dom.themeToggleBtn.setAttribute('title', isLight ? 'Koyu tema' : 'Açık tema');
  }

  function syncSoundButton() {
    dom.soundToggleBtn.setAttribute('aria-pressed', String(settings.sound));
    dom.soundToggleBtn.setAttribute('title', settings.sound ? 'Ses açık' : 'Ses kapalı');
  }

  function syncWhiteNoiseButton() {
    dom.whiteNoiseToggleBtn.setAttribute('aria-pressed', String(settings.whiteNoise));
    dom.whiteNoiseToggleBtn.setAttribute(
      'title',
      settings.whiteNoise ? 'Beyaz gürültü açık' : 'Beyaz gürültü kapalı'
    );
  }

  function renderRing(instant = false) {
    if (instant) {
      dom.ringProgress.classList.add('no-transition');
    }

    const progress = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
    const offset = RING_CIRCUMFERENCE * (1 - progress);
    dom.ringProgress.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
    dom.ringProgress.style.strokeDashoffset = `${offset}`;

    if (instant) {
      // Force reflow before re-enabling transition
      dom.ringProgress.getBoundingClientRect();
      dom.ringProgress.classList.remove('no-transition');
    }
  }

  function renderStats() {
    ensureCurrentDayStats();
    dom.todayCount.textContent = `Bugün ${stats.completedToday} odak`;
    dom.cycleDots.forEach((dot, idx) => {
      dot.classList.toggle('is-filled', idx < stats.cycleCount);
    });
  }

  function renderUI(instantRing = false) {
    const formatted = formatTime(remainingMs);
    dom.timerDisplay.textContent = formatted;

    if (isRunning) {
      dom.toggleBtn.textContent = 'Duraklat';
      dom.timerStatus.textContent = MODE_META[currentMode].status;
    } else if (hasStarted && remainingMs < totalMs) {
      dom.toggleBtn.textContent = 'Devam Et';
      dom.timerStatus.textContent = 'Duraklatıldı';
    } else {
      dom.toggleBtn.textContent = 'Başlat';
      dom.timerStatus.textContent = MODE_META[currentMode].status;
    }

    dom.body.setAttribute('data-mode', currentMode);
    dom.modeTabs.forEach((tab) => {
      const isSelected = tab.dataset.mode === currentMode;
      tab.classList.toggle('is-active', isSelected);
      tab.setAttribute('aria-selected', String(isSelected));
    });

    if (isRunning || (hasStarted && remainingMs < totalMs)) {
      document.title = `${formatted} · ${MODE_META[currentMode].label} — Pomodoro`;
    } else {
      document.title = 'Pomodoro';
    }

    renderRing(instantRing);
    renderStats();
  }

  function stopTicking() {
    if (tickIntervalId !== null) {
      clearInterval(tickIntervalId);
      tickIntervalId = null;
    }
    isRunning = false;
    syncWhiteNoiseState();
  }

  function switchMode(mode, { resetCycleIfNeeded = false } = {}) {
    stopTicking();
    if (resetCycleIfNeeded && currentMode === 'long' && mode === 'focus' && stats.cycleCount >= 4) {
      stats.cycleCount = 0;
      saveStats();
    }
    currentMode = mode;
    totalMs = settings[mode] * 60 * 1000;
    remainingMs = totalMs;
    hasStarted = false;
    renderUI(true);
  }

  function completePhase() {
    stopTicking();
    remainingMs = 0;
    renderUI(false);
    playChime();

    let nextMode = 'focus';

    if (currentMode === 'focus') {
      ensureCurrentDayStats();
      stats.completedToday += 1;
      stats.cycleCount = stats.cycleCount >= 4 ? 1 : stats.cycleCount + 1;
      saveStats();

      nextMode = stats.cycleCount >= 4 ? 'long' : 'short';
    } else {
      if (currentMode === 'long') {
        stats.cycleCount = 0;
        saveStats();
      }
      nextMode = 'focus';
    }

    switchMode(nextMode);

    if (settings.autoStart) {
      startTimer();
    }
  }

  function tick() {
    remainingMs = Math.max(0, endTimestamp - Date.now());
    if (remainingMs <= 0) {
      completePhase();
      return;
    }
    renderUI(false);
  }

  function startTimer() {
    if (isRunning) return;
    if (currentMode === 'focus' && stats.cycleCount >= 4) {
      stats.cycleCount = 0;
      saveStats();
    }
    getAudioContext();
    if (remainingMs <= 0) {
      remainingMs = totalMs;
    }
    isRunning = true;
    hasStarted = true;
    endTimestamp = Date.now() + remainingMs;
    syncWhiteNoiseState();
    renderUI(false);
    tickIntervalId = window.setInterval(tick, 200);
  }

  function pauseTimer() {
    if (!isRunning) return;
    remainingMs = Math.max(0, endTimestamp - Date.now());
    stopTicking();
    renderUI(false);
  }

  function toggleTimer() {
    if (isRunning) {
      pauseTimer();
    } else {
      startTimer();
    }
  }

  function resetTimer() {
    stopTicking();
    totalMs = settings[currentMode] * 60 * 1000;
    remainingMs = totalMs;
    hasStarted = false;
    renderUI(true);
  }

  function skipPhase() {
    if (currentMode === 'focus') {
      const nextMode = stats.cycleCount >= 3 ? 'long' : 'short';
      switchMode(nextMode);
    } else {
      switchMode('focus', { resetCycleIfNeeded: true });
    }
  }

  function syncVolumeRowState() {
    dom.whiteNoiseVolumeValue.textContent = `${dom.inputWhiteNoiseVolume.value}%`;
    dom.whiteNoiseVolumeRow.classList.toggle('is-disabled', !dom.inputWhiteNoise.checked);
    dom.inputWhiteNoiseVolume.disabled = !dom.inputWhiteNoise.checked;
  }

  function openSettingsModal() {
    dom.inputFocus.value = String(settings.focus);
    dom.inputShort.value = String(settings.short);
    dom.inputLong.value = String(settings.long);
    dom.inputAutostart.checked = settings.autoStart;
    dom.inputSound.checked = settings.sound;
    dom.inputWhiteNoise.checked = settings.whiteNoise;
    dom.inputWhiteNoiseVolume.value = String(settings.whiteNoiseVolume);
    syncVolumeRowState();
    dom.settingsModal.hidden = false;
    dom.inputFocus.focus();
  }

  function closeSettingsModal() {
    dom.settingsModal.hidden = true;
    updateWhiteNoiseVolume(settings.whiteNoiseVolume);
    dom.settingsBtn.focus();
  }

  function handleSettingsSubmit(event) {
    event.preventDefault();

    settings = {
      focus: clampInt(dom.inputFocus.value, 1, 120, DEFAULT_SETTINGS.focus),
      short: clampInt(dom.inputShort.value, 1, 60, DEFAULT_SETTINGS.short),
      long: clampInt(dom.inputLong.value, 1, 60, DEFAULT_SETTINGS.long),
      autoStart: dom.inputAutostart.checked,
      sound: dom.inputSound.checked,
      whiteNoise: dom.inputWhiteNoise.checked,
      whiteNoiseVolume: clampInt(
        dom.inputWhiteNoiseVolume.value,
        5,
        100,
        DEFAULT_SETTINGS.whiteNoiseVolume
      ),
    };

    saveSettings();
    syncSoundButton();
    syncWhiteNoiseButton();
    updateWhiteNoiseVolume(settings.whiteNoiseVolume);
    syncWhiteNoiseState();

    if (!isRunning) {
      totalMs = settings[currentMode] * 60 * 1000;
      remainingMs = totalMs;
      hasStarted = false;
      renderUI(true);
    }

    closeSettingsModal();
  }

  function bindEvents() {
    dom.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const mode = tab.dataset.mode;
        if (mode && mode !== currentMode) {
          switchMode(mode, { resetCycleIfNeeded: true });
        }
      });
    });

    dom.toggleBtn.addEventListener('click', toggleTimer);
    dom.resetBtn.addEventListener('click', resetTimer);
    dom.skipBtn.addEventListener('click', skipPhase);

    dom.whiteNoiseToggleBtn.addEventListener('click', () => {
      settings.whiteNoise = !settings.whiteNoise;
      saveSettings();
      syncWhiteNoiseButton();
      syncWhiteNoiseState();
    });

    dom.soundToggleBtn.addEventListener('click', () => {
      settings.sound = !settings.sound;
      saveSettings();
      syncSoundButton();
      if (settings.sound) {
        getAudioContext();
      }
    });

    dom.themeToggleBtn.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      saveTheme();
      applyTheme();
    });

    dom.settingsBtn.addEventListener('click', openSettingsModal);
    dom.modalCloseBtn.addEventListener('click', closeSettingsModal);
    dom.cancelBtn.addEventListener('click', closeSettingsModal);

    dom.settingsModal.addEventListener('click', (event) => {
      if (event.target === dom.settingsModal) {
        closeSettingsModal();
      }
    });

    dom.defaultsBtn.addEventListener('click', () => {
      dom.inputFocus.value = String(DEFAULT_SETTINGS.focus);
      dom.inputShort.value = String(DEFAULT_SETTINGS.short);
      dom.inputLong.value = String(DEFAULT_SETTINGS.long);
      dom.inputAutostart.checked = DEFAULT_SETTINGS.autoStart;
      dom.inputSound.checked = DEFAULT_SETTINGS.sound;
      dom.inputWhiteNoise.checked = DEFAULT_SETTINGS.whiteNoise;
      dom.inputWhiteNoiseVolume.value = String(DEFAULT_SETTINGS.whiteNoiseVolume);
      syncVolumeRowState();
    });

    dom.inputWhiteNoise.addEventListener('change', syncVolumeRowState);
    dom.inputWhiteNoiseVolume.addEventListener('input', () => {
      syncVolumeRowState();
      updateWhiteNoiseVolume(dom.inputWhiteNoiseVolume.value);
    });

    dom.settingsForm.addEventListener('submit', handleSettingsSubmit);

    document.addEventListener('keydown', (event) => {
      if (!dom.settingsModal.hidden) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeSettingsModal();
        }
        return;
      }

      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        toggleTimer();
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        resetTimer();
      }
    });
  }

  function init() {
    applyTheme();
    syncSoundButton();
    syncWhiteNoiseButton();
    syncWhiteNoiseState();
    bindEvents();
    renderUI(true);
  }

  init();
})();
