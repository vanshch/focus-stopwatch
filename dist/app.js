/**
 * app.js
 * Main frontend application controller for Cadence Focus Stopwatch.
 * Orchestrates timer state, DOM presentation, Web Audio synthesis,
 * local storage persistence, and optional Firebase Realtime sync.
 */

import {
  createInitialState,
  startFocus,
  pauseFocus,
  finishFocus,
  pauseBreak,
  resumeBreak,
  endBreak,
  discardFocus,
  setTimerMs,
  parseManualTimeInput,
  splitTime,
  getElapsedFocusMs,
  getRemainingBreakMs,
  isBreakExpired,
  formatTime,
  formatHumanDuration,
  formatTimeOfDay,
  formatDateHeading,
  getLocalDateKey,
  computeDailyStats
} from './timer-core.js';

import {
  loadPersistedTimerState,
  persistTimerState,
  loadSessions,
  addSession,
  deleteSession,
  loadSoundPreference,
  saveSoundPreference
} from './storage.js';

import {
  isFirebaseConfigured,
  initializeFirebase,
  onAuthState,
  signInWithGoogle,
  signOutUser,
  subscribeToCloud,
  subscribeToConnection,
  changeCloudTimer,
  deleteRemoteSession,
  uploadLocalSessionsToCloud
} from './firebase-service.js';

// Application State
let timerState = createInitialState();
let sessions = [];
let soundEnabled = true;
let currentUser = null;
let unsubscribeCloud;
let cloudReady = false;
let cloudConnected = false;
let cloudActionInFlight = false;
let cloudProblem = '';
let audioCtx = null;
let lastRenderedStatus = null;

// DOM Elements
const timerHero = document.getElementById('timerHero');
const timerStatusLabel = document.getElementById('timerStatusLabel');
const clockDisplay = document.getElementById('clockDisplay');
const clockSubtext = document.getElementById('clockSubtext');

const btnStartFocus = document.getElementById('btnStartFocus');
const btnPauseFocus = document.getElementById('btnPauseFocus');
const btnResumeFocus = document.getElementById('btnResumeFocus');
const btnFinishFocus = document.getElementById('btnFinishFocus');
const btnDiscardFocus = document.getElementById('btnDiscardFocus');
const btnPauseBreak = document.getElementById('btnPauseBreak');
const btnResumeBreak = document.getElementById('btnResumeBreak');
const btnEndBreak = document.getElementById('btnEndBreak');
const btnSetTime = document.getElementById('btnSetTime');

const todayTotalValue = document.getElementById('todayTotalValue');
const todaySessionsCount = document.getElementById('todaySessionsCount');
const weeklyBars = document.getElementById('weeklyBars');
const sessionsList = document.getElementById('sessionsList');
const emptySessionsState = document.getElementById('emptySessionsState');
const sessionsCountBadge = document.getElementById('sessionsCountBadge');

const syncStatusBtn = document.getElementById('syncStatusBtn');
const syncStatusLabel = document.getElementById('syncStatusLabel');
const signInBtn = document.getElementById('signInBtn');
const signOutBtn = document.getElementById('signOutBtn');

const soundToggleBtn = document.getElementById('soundToggleBtn');
const soundIconOn = document.getElementById('soundIconOn');
const soundIconOff = document.getElementById('soundIconOff');

const syncModal = document.getElementById('syncModal');
const btnCloseSyncModal = document.getElementById('btnCloseSyncModal');
const btnDismissSyncModal = document.getElementById('btnDismissSyncModal');
const syncModalBody = document.getElementById('syncModalBody');

const discardModal = document.getElementById('discardModal');
const btnCloseDiscardModal = document.getElementById('btnCloseDiscardModal');
const btnCancelDiscard = document.getElementById('btnCancelDiscard');
const btnConfirmDiscard = document.getElementById('btnConfirmDiscard');

const setTimeModal = document.getElementById('setTimeModal');
const setTimeForm = document.getElementById('setTimeForm');
const setTimeModalTitle = document.getElementById('setTimeModalTitle');
const setTimeModalHint = document.getElementById('setTimeModalHint');
const inputHours = document.getElementById('inputHours');
const inputMinutes = document.getElementById('inputMinutes');
const inputSeconds = document.getElementById('inputSeconds');
const setTimeError = document.getElementById('setTimeError');
const btnCloseSetTimeModal = document.getElementById('btnCloseSetTimeModal');
const btnCancelSetTime = document.getElementById('btnCancelSetTime');
const btnApplySetTime = document.getElementById('btnApplySetTime');

let setTimeTargetMode = 'focus';

const offlineSyncBanner = document.getElementById('offlineSyncBanner');
const offlineSyncBannerText = document.getElementById('offlineSyncBannerText');
const btnUploadOfflineSessions = document.getElementById('btnUploadOfflineSessions');
const btnDismissOfflineBanner = document.getElementById('btnDismissOfflineBanner');

// Web Audio API Synthesis
function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playChime(frequencies = [523.25, 659.25, 783.99], duration = 1.0) {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    frequencies.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);

      gain.gain.setValueAtTime(0.001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.18 / (idx + 1), now + idx * 0.08 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + duration);
    });
  } catch (err) {
    console.warn('[Audio] Chime playback note:', err);
  }
}

function playBreakStartChime() {
  // Soft, calming major triad
  playChime([329.63, 415.30, 493.88], 1.2); // E4, G#4, B4
}

function playBreakExpiryChime() {
  // Clear, crisp notification chord
  playChime([523.25, 659.25, 783.99, 1046.50], 1.5); // C5, E5, G5, C6
}

// Sound Preference Management
function updateSoundUI() {
  if (soundEnabled) {
    soundIconOn.classList.remove('sr-only');
    soundIconOff.classList.add('sr-only');
    soundToggleBtn.setAttribute('aria-label', 'Sound chimes enabled. Click to mute');
  } else {
    soundIconOn.classList.add('sr-only');
    soundIconOff.classList.remove('sr-only');
    soundToggleBtn.setAttribute('aria-label', 'Sound chimes muted. Click to enable');
  }
}

// UI Controls Visibility
function updateControlsVisibility(status) {
  btnStartFocus.style.display = status === 'idle' ? 'inline-flex' : 'none';
  btnPauseFocus.style.display = status === 'running' ? 'inline-flex' : 'none';
  btnResumeFocus.style.display = status === 'paused' ? 'inline-flex' : 'none';
  btnFinishFocus.style.display = (status === 'running' || status === 'paused') ? 'inline-flex' : 'none';
  btnDiscardFocus.style.display = status === 'paused' ? 'inline-flex' : 'none';
  btnPauseBreak.style.display = status === 'break' ? 'inline-flex' : 'none';
  btnResumeBreak.style.display = status === 'break_paused' ? 'inline-flex' : 'none';
  btnEndBreak.style.display = (status === 'break' || status === 'break_paused') ? 'inline-flex' : 'none';
  btnEndBreak.classList.toggle('btn-break', status === 'break');
  btnEndBreak.classList.toggle('btn-secondary', status === 'break_paused');
  btnSetTime.style.display = 'inline-flex';

  timerHero.setAttribute('data-state', status);

  if (status === 'idle') {
    timerStatusLabel.textContent = 'Ready to focus';
    clockSubtext.textContent = 'Your break lasts one-third of your focus time.';
  } else if (status === 'running') {
    timerStatusLabel.textContent = 'Focusing';
    clockSubtext.textContent = 'Pause or finish when you’re ready.';
  } else if (status === 'paused') {
    timerStatusLabel.textContent = 'Paused';
    clockSubtext.textContent = 'Resume or finish to log your session.';
  } else if (status === 'break') {
    timerStatusLabel.textContent = 'Break';
    if (timerState.breakEndTimestamp) {
      const endTimeStr = formatTimeOfDay(timerState.breakEndTimestamp);
      const breakDurStr = formatHumanDuration(timerState.breakDurationMs);
      clockSubtext.textContent = `Ends at ${endTimeStr} (${breakDurStr} total).`;
    } else {
      clockSubtext.textContent = 'Take a moment to step away and breathe.';
    }
  } else if (status === 'break_paused') {
    timerStatusLabel.textContent = 'Break paused';
    const breakDurStr = timerState.breakDurationMs > 0
      ? ` (${formatHumanDuration(timerState.breakDurationMs)} total)`
      : '';
    clockSubtext.textContent = `Resume when you’re ready${breakDurStr}.`;
  }
}

// Render Loop
function render() {
  const now = Date.now();
  const breakExpired = isBreakExpired(timerState, now);
  const holdExpiredBreak = breakExpired && setTimeModal.open && setTimeTargetMode === 'break';
  const status = (breakExpired && !holdExpiredBreak) ? 'idle' : timerState.status;
  if (breakExpired && !holdExpiredBreak && lastRenderedStatus === 'break') playBreakExpiryChime();
  if (breakExpired && !holdExpiredBreak && !currentUser) {
    timerState = endBreak(timerState, now);
    persistTimerState(timerState);
  }

  const remainingMs = getRemainingBreakMs(timerState, now);
  const isBreakState = status === 'break' || status === 'break_paused';
  const displayedMs = isBreakState
    ? Math.ceil(remainingMs / 1000) * 1000
    : getElapsedFocusMs(timerState, now);
  const time = formatTime(displayedMs);
  let titleLabel = '';
  if (status === 'break') titleLabel = `Break ${time}`;
  else if (status === 'break_paused') titleLabel = `Break Paused ${time}`;
  else if (status === 'paused') titleLabel = `Paused ${time}`;
  else if (status === 'running') titleLabel = time;
  const title = titleLabel
    ? `(${titleLabel}) Cadence Focus`
    : 'Cadence • Focus Stopwatch';
  if (clockDisplay.textContent !== time) clockDisplay.textContent = time;
  if (document.title !== title) document.title = title;
  if (status !== lastRenderedStatus) {
    updateControlsVisibility(status);
    lastRenderedStatus = status;
  }
  requestAnimationFrame(render);
}

// Render Dashboard (Stats & History)
function renderDashboard() {
  const stats = computeDailyStats(sessions);

  // Today's total & count
  todayTotalValue.textContent = stats.todayTotalMs > 0 ? formatHumanDuration(stats.todayTotalMs) : '0m';
  todaySessionsCount.textContent = `${stats.todaySessionCount} ${stats.todaySessionCount === 1 ? 'session' : 'sessions'} completed`;

  // Sessions count badge
  sessionsCountBadge.textContent = `${sessions.length} total`;

  // Render Last 7 Days Mini Chart
  weeklyBars.innerHTML = '';
  const now = Date.now();
  const past7Days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const dateKey = `${year}-${month}-${day}`;
    const dayName = i === 0 ? 'Today' : d.toLocaleDateString([], { weekday: 'narrow' });
    past7Days.push({ dateKey, dayName, d });
  }

  // Find max minutes for relative bar height
  let maxDayMs = 1;
  const dayTotalsMap = new Map();
  stats.dailySummaries.forEach(s => {
    dayTotalsMap.set(s.dateKey, s.totalMs);
    if (s.totalMs > maxDayMs) maxDayMs = s.totalMs;
  });

  past7Days.forEach(({ dateKey, dayName, d }, idx) => {
    const totalMs = dayTotalsMap.get(dateKey) || 0;
    const heightPercent = totalMs > 0 ? Math.max(12, Math.round((totalMs / maxDayMs) * 100)) : 6;
    const formattedDur = totalMs > 0 ? formatHumanDuration(totalMs) : '0m';
    const daysAgo = past7Days.length - 1 - idx;
    const shortDate = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const dateLabel = daysAgo === 0
      ? `Today, ${shortDate}`
      : daysAgo === 1
        ? `Yesterday, ${shortDate}`
        : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

    const col = document.createElement('div');
    col.className = 'chart-col';
    col.tabIndex = 0;
    col.setAttribute('aria-label', `${dateLabel}: ${formattedDur}`);

    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.setAttribute('aria-hidden', 'true');

    const tooltipTime = document.createElement('span');
    tooltipTime.className = 'chart-tooltip-time';
    tooltipTime.textContent = formattedDur;

    const tooltipDate = document.createElement('span');
    tooltipDate.className = 'chart-tooltip-date';
    tooltipDate.textContent = dateLabel;

    tooltip.appendChild(tooltipTime);
    tooltip.appendChild(tooltipDate);

    const bar = document.createElement('div');
    bar.className = `chart-bar ${totalMs > 0 ? 'active' : ''}`;
    bar.style.height = `${heightPercent}%`;

    const label = document.createElement('span');
    label.className = 'chart-label';
    label.textContent = dayName;

    col.appendChild(tooltip);
    col.appendChild(bar);
    col.appendChild(label);
    weeklyBars.appendChild(col);
  });

  // Render Sessions List
  sessionsList.innerHTML = '';
  if (sessions.length === 0) {
    emptySessionsState.style.display = 'block';
    sessionsList.style.display = 'none';
  } else {
    emptySessionsState.style.display = 'none';
    sessionsList.style.display = 'flex';

    sessions.forEach((s) => {
      const item = document.createElement('div');
      item.className = 'session-item';
      item.setAttribute('data-id', s.id);

      const meta = document.createElement('div');
      meta.className = 'session-meta';

      const timeSpan = document.createElement('span');
      timeSpan.className = 'session-date-time';
      const heading = formatDateHeading(getLocalDateKey(s.startTime ?? s.createdAt));
      timeSpan.textContent = `${heading} at ${formatTimeOfDay(s.startTime || s.createdAt)}`;

      const durations = document.createElement('div');
      durations.className = 'session-durations';

      const focusDur = document.createElement('span');
      focusDur.className = 'session-focus-dur';
      focusDur.textContent = formatHumanDuration(s.durationMs);

      const breakDur = document.createElement('span');
      breakDur.className = 'session-break-dur';
      breakDur.textContent = `+${formatHumanDuration(s.breakDurationMs)} break`;

      durations.appendChild(focusDur);
      durations.appendChild(breakDur);
      meta.appendChild(timeSpan);
      meta.appendChild(durations);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn-delete-session';
      delBtn.setAttribute('aria-label', `Delete session from ${heading}`);
      delBtn.title = 'Delete session';
      delBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
      `;

      delBtn.addEventListener('click', () => handleDeleteSession(s.id));

      item.appendChild(meta);
      item.appendChild(delBtn);
      sessionsList.appendChild(item);
    });
  }
}

// User actions
function canWriteCloud() {
  return cloudReady && cloudConnected && !cloudActionInFlight;
}

async function runCloudAction(action, failureMessage) {
  if (!currentUser || !canWriteCloud()) return;
  const user = currentUser;
  cloudActionInFlight = true;
  cloudProblem = '';
  refreshCloudStatus();
  try {
    return await action(user.uid);
  } catch (error) {
    console.warn(failureMessage, error);
    if (currentUser === user) cloudProblem = failureMessage;
  } finally {
    if (currentUser === user) {
      cloudActionInFlight = false;
      refreshCloudStatus();
    }
  }
}

async function changeTimer(transition) {
  const now = Date.now();
  if (currentUser) {
    const version = timerState.version;
    const result = await runCloudAction(
      uid => changeCloudTimer(uid, version, timer => transition(timer, now)),
      'Timer update failed'
    );
    if (result?.committed && result.snapshot.val()?.activeTimer?.status === 'break') {
      playBreakStartChime();
    }
    return;
  }

  const { nextState, session } = transition(timerState, now);
  timerState = nextState;
  lastRenderedStatus = null;
  persistTimerState(timerState);
  if (session) {
    sessions = addSession(session);
    renderDashboard();
    playBreakStartChime();
  }
}

function handleStartFocus() {
  if (soundEnabled) getAudioContext();
  return changeTimer((timer, now) => ({
    nextState: startFocus(isBreakExpired(timer, now) ? endBreak(timer, now) : timer, now)
  }));
}

function handlePauseFocus() {
  return changeTimer((timer, now) => ({ nextState: pauseFocus(timer, now) }));
}

function handleFinishFocus() {
  if (soundEnabled) getAudioContext();
  return changeTimer(finishFocus);
}

function handlePauseBreak() {
  return changeTimer((timer, now) => ({
    nextState: timer.status === 'break' ? pauseBreak(timer, now) : timer
  }));
}

function handleResumeBreak() {
  if (soundEnabled) getAudioContext();
  return changeTimer((timer, now) => ({
    nextState: timer.status === 'break_paused' ? resumeBreak(timer, now) : timer
  }));
}

function handleEndBreak() {
  return changeTimer((timer, now) => ({
    nextState: (timer.status === 'break' || timer.status === 'break_paused') ? endBreak(timer, now) : timer
  }));
}

function handleOpenSetTimeModal() {
  const now = Date.now();
  const expired = isBreakExpired(timerState, now);
  const effectiveStatus = expired ? 'idle' : timerState.status;
  const isBreakMode = effectiveStatus === 'break' || effectiveStatus === 'break_paused';
  setTimeTargetMode = isBreakMode ? 'break' : 'focus';

  const currentMs = isBreakMode
    ? Math.ceil(getRemainingBreakMs(timerState, now) / 1000) * 1000
    : getElapsedFocusMs(timerState, now);
  const { hours, minutes, seconds } = splitTime(currentMs);
  const pad = n => String(n).padStart(2, '0');

  inputHours.value = pad(hours);
  inputMinutes.value = pad(minutes);
  inputSeconds.value = pad(seconds);
  setTimeError.textContent = '';
  setTimeError.style.display = 'none';

  if (effectiveStatus === 'break') {
    setTimeModalTitle.textContent = 'Set break time';
    setTimeModalHint.textContent = 'Break countdown continues from this time. Set 00:00:00 to end the break.';
  } else if (effectiveStatus === 'break_paused') {
    setTimeModalTitle.textContent = 'Set break time';
    setTimeModalHint.textContent = 'Updates your paused break time. Set 00:00:00 to end the break.';
  } else if (effectiveStatus === 'paused') {
    setTimeModalTitle.textContent = 'Set focus time';
    setTimeModalHint.textContent = 'Updates your paused focus time. Resume when you’re ready.';
  } else if (effectiveStatus === 'running') {
    setTimeModalTitle.textContent = 'Set focus time';
    setTimeModalHint.textContent = 'Focus timer continues counting up from this time.';
  } else {
    setTimeModalTitle.textContent = 'Set focus time';
    setTimeModalHint.textContent = 'Starts counting up from this time.';
  }

  btnApplySetTime.classList.toggle('btn-break', isBreakMode);
  btnApplySetTime.classList.toggle('btn-focus', !isBreakMode);

  setTimeModal.showModal();
  inputMinutes.focus();
  inputMinutes.select();
}

function handleCloseSetTimeModal() {
  setTimeModal.close();
}

function handleSubmitSetTime(e) {
  e.preventDefault();
  const { ms, error } = parseManualTimeInput(inputHours.value, inputMinutes.value, inputSeconds.value);
  if (error) {
    setTimeError.textContent = error;
    setTimeError.style.display = 'block';
    return;
  }

  setTimeError.textContent = '';
  setTimeError.style.display = 'none';
  if (soundEnabled) getAudioContext();

  const targetMode = setTimeTargetMode;
  handleCloseSetTimeModal();

  return changeTimer((timer, now) => {
    const isBreakTimer = timer.status === 'break' || timer.status === 'break_paused';
    if (targetMode === 'break') {
      if (!isBreakTimer) return { nextState: timer };
      return { nextState: setTimerMs(timer, ms, now) };
    }
    if (isBreakTimer && !isBreakExpired(timer, now)) {
      return { nextState: timer };
    }
    const baseTimer = isBreakExpired(timer, now) ? endBreak(timer, now) : timer;
    return { nextState: setTimerMs(baseTimer, ms, now) };
  });
}

function handleOpenDiscardModal() {
  discardModal.showModal();
  btnCancelDiscard.focus();
}

function handleCloseDiscardModal() {
  discardModal.close();
}

function handleConfirmDiscard() {
  handleCloseDiscardModal();
  return changeTimer((timer, now) => ({
    nextState: timer.status === 'paused' ? discardFocus(timer, now) : timer
  }));
}

async function handleDeleteSession(sessionId) {
  if (currentUser) {
    await runCloudAction(async uid => {
      await deleteRemoteSession(uid, sessionId);
      deleteSession(sessionId);
    }, 'Session could not be deleted');
    return;
  }
  sessions = deleteSession(sessionId);
  renderDashboard();
}

// Sync Status Presentation
function syncStatusPill(status, label) {
  syncStatusBtn.setAttribute('data-status', status);
  syncStatusLabel.textContent = label;
}

function refreshCloudStatus() {
  const controls = [btnStartFocus, btnPauseFocus, btnResumeFocus, btnFinishFocus,
    btnDiscardFocus, btnPauseBreak, btnResumeBreak, btnEndBreak, btnSetTime, btnUploadOfflineSessions];
  for (const control of controls) control.disabled = Boolean(currentUser && !canWriteCloud());
  if (!currentUser) return;
  if (cloudProblem) syncStatusPill('offline', cloudProblem);
  else if (!cloudConnected) syncStatusPill('offline', 'Sync offline');
  else if (!cloudReady || cloudActionInFlight) syncStatusPill('syncing', 'Syncing…');
  else syncStatusPill('synced', 'Synced');
}

function useAccount(user) {
  unsubscribeCloud?.();
  unsubscribeCloud = undefined;
  currentUser = user;
  cloudReady = false;
  cloudActionInFlight = false;
  cloudProblem = '';
  timerState = user ? createInitialState() : loadPersistedTimerState() ?? createInitialState();
  sessions = user ? [] : loadSessions();
  lastRenderedStatus = null;
  signInBtn.style.display = user ? 'none' : 'inline-flex';
  signOutBtn.style.display = user ? 'inline-flex' : 'none';
  syncModalBody.textContent = user
    ? 'Your timer and session history sync on devices signed in with the same Google account.'
    : 'This browser saves your timer and sessions locally. Sign in with Google to sync across devices.';
  syncStatusPill('local', 'Local mode');
  refreshCloudStatus();
  renderDashboard();
  checkOfflineSessionsBanner();
  if (!user) return;

  unsubscribeCloud = subscribeToCloud(user.uid, data => {
    if (currentUser !== user) return;
    if (timerState.version !== data?.activeTimer?.version) lastRenderedStatus = null;
    timerState = data?.activeTimer ?? createInitialState();
    sessions = Object.values(data?.sessions ?? {}).sort((a, b) => b.createdAt - a.createdAt);
    cloudReady = true;
    refreshCloudStatus();
    renderDashboard();
    checkOfflineSessionsBanner();
  }, error => {
    if (currentUser !== user) return;
    console.warn('Cloud history could not load.', error);
    cloudReady = false;
    cloudProblem = 'Sync unavailable';
    refreshCloudStatus();
  });
}

// Offline sessions banner for non-destructive cloud integration
function checkOfflineSessionsBanner() {
  if (!currentUser || !cloudReady) {
    offlineSyncBanner.style.display = 'none';
    return;
  }

  const localSessions = loadSessions();
  const cloudSessionIds = new Set(sessions.map(s => s.id));
  const unsyncedCount = localSessions.filter(s => !cloudSessionIds.has(s.id)).length;

  if (unsyncedCount > 0) {
    offlineSyncBannerText.textContent = `${unsyncedCount} ${unsyncedCount === 1 ? 'session' : 'sessions'} saved on this device.`;
    offlineSyncBanner.style.display = 'flex';
  } else {
    offlineSyncBanner.style.display = 'none';
  }
}

async function handleUploadOfflineSessions() {
  await runCloudAction(
    uid => uploadLocalSessionsToCloud(uid, loadSessions()),
    'Upload failed'
  );
}

// Auth Handlers
async function handleSignIn() {
  signInBtn.disabled = true;
  try {
    syncStatusPill('syncing', 'Signing in…');
    await signInWithGoogle();
  } catch (err) {
    console.warn('[Auth] Sign-in error:', err);
    syncStatusPill('local', 'Sign-in incomplete');
  } finally {
    signInBtn.disabled = false;
  }
}

async function handleSignOut() {
  try {
    await signOutUser();
  } catch (err) {
    console.warn('[Auth] Sign-out error:', err);
  }
}

// Keyboard Accessibility
function handleKeyDown(e) {
  if (syncModal.open || discardModal.open || setTimeModal.open || e.repeat ||
      e.altKey || e.ctrlKey || e.metaKey ||
      e.target.closest?.('button, input, textarea, select, a, [contenteditable]')) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (timerState.status === 'idle' || isBreakExpired(timerState)) {
      handleStartFocus();
    } else if (timerState.status === 'running') {
      handlePauseFocus();
    } else if (timerState.status === 'paused') {
      handleStartFocus();
    } else if (timerState.status === 'break') {
      handlePauseBreak();
    } else if (timerState.status === 'break_paused') {
      handleResumeBreak();
    }
  } else if (e.key === 'f' || e.key === 'F') {
    if (timerState.status === 'running' || timerState.status === 'paused') {
      e.preventDefault();
      handleFinishFocus();
    }
  } else if (e.code === 'Escape') {
    if ((timerState.status === 'break' && !isBreakExpired(timerState)) || timerState.status === 'break_paused') {
      handleEndBreak();
    }
  }
}

// App Initialization
async function init() {
  // 1. Load sound preference
  soundEnabled = loadSoundPreference();
  updateSoundUI();

  timerState = loadPersistedTimerState() ?? createInitialState();

  // 3. Load local sessions
  sessions = loadSessions();
  renderDashboard();

  // 4. Attach UI event listeners
  btnStartFocus.addEventListener('click', handleStartFocus);
  btnPauseFocus.addEventListener('click', handlePauseFocus);
  btnResumeFocus.addEventListener('click', handleStartFocus);
  btnFinishFocus.addEventListener('click', handleFinishFocus);
  btnDiscardFocus.addEventListener('click', handleOpenDiscardModal);
  btnPauseBreak.addEventListener('click', handlePauseBreak);
  btnResumeBreak.addEventListener('click', handleResumeBreak);
  btnEndBreak.addEventListener('click', handleEndBreak);
  btnSetTime.addEventListener('click', handleOpenSetTimeModal);

  btnCloseDiscardModal.addEventListener('click', handleCloseDiscardModal);
  btnCancelDiscard.addEventListener('click', handleCloseDiscardModal);
  btnConfirmDiscard.addEventListener('click', handleConfirmDiscard);

  setTimeForm.addEventListener('submit', handleSubmitSetTime);
  btnCloseSetTimeModal.addEventListener('click', handleCloseSetTimeModal);
  btnCancelSetTime.addEventListener('click', handleCloseSetTimeModal);

  soundToggleBtn.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    saveSoundPreference(soundEnabled);
    updateSoundUI();
    if (soundEnabled) {
      getAudioContext();
      playChime([659.25], 0.3);
    }
  });

  syncStatusBtn.addEventListener('click', () => {
    syncModal.showModal();
  });
  btnCloseSyncModal.addEventListener('click', () => {
    syncModal.close();
  });
  btnDismissSyncModal.addEventListener('click', () => {
    syncModal.close();
  });

  signInBtn.addEventListener('click', handleSignIn);
  signOutBtn.addEventListener('click', handleSignOut);

  btnUploadOfflineSessions.addEventListener('click', handleUploadOfflineSessions);
  btnDismissOfflineBanner.addEventListener('click', () => {
    offlineSyncBanner.style.display = 'none';
  });

  document.addEventListener('keydown', handleKeyDown);

  render();

  if (!isFirebaseConfigured()) return;
  syncStatusPill('syncing', 'Connecting…');
  if (!await initializeFirebase()) {
    syncStatusPill('offline', 'Local mode');
    syncModalBody.textContent = 'Cloud sync is unavailable. Your timer and sessions are saved in this browser.';
    return;
  }

  subscribeToConnection(connected => {
    cloudConnected = connected;
    refreshCloudStatus();
  });
  onAuthState(useAccount);
}

// Start app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
