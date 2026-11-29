/**
 * timer-core.js
 * Pure state machine and mathematical logic for Cadence Focus Stopwatch.
 * Buildless, frameworkless, zero external dependencies.
 * Fully testable in browser and Node.js.
 */

/**
 * Creates the initial clean state.
 */
export function createInitialState() {
  return {
    status: 'idle', // 'idle' | 'running' | 'paused' | 'break'
    accumulatedMs: 0,
    startTime: null,
    breakEndTimestamp: null,
    breakDurationMs: 0,
    activeSessionId: null,
    sessionStartTime: null,
    version: 1,
    updatedAt: Date.now()
  };
}

/**
 * Generates a unique session ID.
 */
export function generateSessionId(now = Date.now()) {
  const rand = Math.random().toString(36).substring(2, 9);
  return `sess_${now}_${rand}`;
}

/**
 * Calculates current elapsed focus time in milliseconds based on timestamps.
 */
export function getElapsedFocusMs(state, now = Date.now()) {
  if (!state) return 0;
  if (state.status === 'running') {
    if (typeof state.startTime !== 'number') return state.accumulatedMs || 0;
    return (state.accumulatedMs || 0) + Math.max(0, now - state.startTime);
  }
  if (state.status === 'paused') {
    return state.accumulatedMs || 0;
  }
  return 0;
}

/**
 * Calculates remaining break time in milliseconds based on timestamp.
 */
export function getRemainingBreakMs(state, now = Date.now()) {
  if (!state || state.status !== 'break' || !state.breakEndTimestamp) {
    return 0;
  }
  return Math.max(0, state.breakEndTimestamp - now);
}

/**
 * Calculates break duration as one-third of elapsed focus time.
 */
export function calculateBreakDuration(focusMs) {
  if (focusMs <= 0) return 0;
  return Math.round(focusMs / 3);
}

/**
 * Starts or resumes focus stopwatch.
 */
export function startFocus(state, now = Date.now()) {
  const currentState = state || createInitialState();
  if (currentState.status === 'running') {
    return currentState;
  }

  // If starting from idle
  if (currentState.status === 'idle') {
    const activeSessionId = generateSessionId(now);
    return {
      ...currentState,
      status: 'running',
      accumulatedMs: 0,
      startTime: now,
      sessionStartTime: now,
      activeSessionId,
      breakEndTimestamp: null,
      breakDurationMs: 0,
      version: (currentState.version || 0) + 1,
      updatedAt: now
    };
  }

  // If resuming from paused
  if (currentState.status === 'paused') {
    return {
      ...currentState,
      status: 'running',
      startTime: now,
      version: (currentState.version || 0) + 1,
      updatedAt: now
    };
  }

  return currentState;
}

/**
 * Pauses a running focus stopwatch.
 */
export function pauseFocus(state, now = Date.now()) {
  if (!state || state.status !== 'running') {
    return state;
  }

  const currentRunMs = state.startTime ? Math.max(0, now - state.startTime) : 0;
  const newAccumulated = (state.accumulatedMs || 0) + currentRunMs;

  return {
    ...state,
    status: 'paused',
    accumulatedMs: newAccumulated,
    startTime: null,
    version: (state.version || 0) + 1,
    updatedAt: now
  };
}

/**
 * Finishes focus, records the session, and transitions to break countdown.
 * Break duration is exactly one-third of elapsed focus.
 * Returns { nextState, session } or { nextState, session: null } if discarded/too short.
 */
export function finishFocus(state, now = Date.now()) {
  if (!state || (state.status !== 'running' && state.status !== 'paused')) {
    return { nextState: state, session: null };
  }

  const finalElapsedMs = getElapsedFocusMs(state, now);
  if (finalElapsedMs === 0) {
    return {
      nextState: discardFocus(state, now),
      session: null
    };
  }

  const breakDurationMs = calculateBreakDuration(finalElapsedMs);
  const breakEndTimestamp = now + breakDurationMs;
  const sessionId = state.activeSessionId || generateSessionId(now);
  const sessionStartTime = state.sessionStartTime ?? (now - finalElapsedMs);

  const session = {
    id: sessionId,
    startTime: sessionStartTime,
    endTime: now,
    durationMs: finalElapsedMs,
    breakDurationMs,
    createdAt: now
  };

  const nextState = {
    status: 'break',
    accumulatedMs: 0,
    startTime: null,
    sessionStartTime: null,
    activeSessionId: null,
    breakEndTimestamp,
    breakDurationMs,
    version: (state.version || 0) + 1,
    updatedAt: now
  };

  return { nextState, session };
}

/**
 * Ends break early or acknowledges expiry, returning to ready-to-focus state.
 * Never automatically starts focus.
 */
export function endBreak(state, now = Date.now()) {
  return {
    ...createInitialState(),
    version: ((state && state.version) || 0) + 1,
    updatedAt: now
  };
}

/**
 * Resets or discards current focus session.
 */
export function discardFocus(state, now = Date.now()) {
  return {
    ...createInitialState(),
    version: ((state && state.version) || 0) + 1,
    updatedAt: now
  };
}

/**
 * Checks if active break countdown has expired.
 */
export function isBreakExpired(state, now = Date.now()) {
  if (!state || state.status !== 'break' || !state.breakEndTimestamp) {
    return false;
  }
  return now >= state.breakEndTimestamp;
}

/**
 * Formats milliseconds into { hours, minutes, seconds } numbers.
 */
export function splitTime(ms) {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { hours, minutes, seconds };
}

/**
 * Formats milliseconds into a display string:
 * - "HH:MM:SS" when hours > 0 or alwaysIncludeHours is true
 * - "MM:SS" when hours == 0 and alwaysIncludeHours is false
 */
export function formatTime(ms, alwaysIncludeHours = false) {
  const { hours, minutes, seconds } = splitTime(ms);
  const pad = (n) => String(n).padStart(2, '0');

  if (hours > 0 || alwaysIncludeHours) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Formats milliseconds into human-readable duration like "1h 45m" or "25m 10s".
 */
export function formatHumanDuration(ms) {
  const { hours, minutes, seconds } = splitTime(ms);
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return `${seconds}s`;
}

/**
 * Formats a timestamp into local date string YYYY-MM-DD.
 */
export function getLocalDateKey(timestamp) {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a timestamp into human-readable time e.g. "04:30 PM".
 */
export function formatTimeOfDay(timestamp) {
  const d = new Date(timestamp);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Formats a date string YYYY-MM-DD into readable label (e.g. "Today", "Yesterday", or "Nov 29").
 */
export function formatDateHeading(dateKey) {
  const todayKey = getLocalDateKey(Date.now());
  if (dateKey === todayKey) return 'Today';

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateKey === getLocalDateKey(yesterday.getTime())) return 'Yesterday';

  const parts = dateKey.split('-');
  if (parts.length === 3) {
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' });
  }
  return dateKey;
}

/**
 * Computes daily statistics from an array of session records.
 * Returns { todayTotalMs, todaySessionCount, dailySummaries }.
 */
export function computeDailyStats(sessions = [], now = Date.now()) {
  const todayKey = getLocalDateKey(now);
  const dateMap = new Map();

  for (const s of sessions) {
    if (!s || typeof s.durationMs !== 'number') continue;
    const key = getLocalDateKey(s.startTime || s.createdAt || now);
    const existing = dateMap.get(key) || { dateKey: key, totalMs: 0, count: 0, sessions: [] };
    existing.totalMs += s.durationMs;
    existing.count += 1;
    existing.sessions.push(s);
    dateMap.set(key, existing);
  }

  const todayData = dateMap.get(todayKey) || { totalMs: 0, count: 0 };

  // Sort daily summaries descending by date
  const dailySummaries = Array.from(dateMap.values()).sort((a, b) => {
    return b.dateKey.localeCompare(a.dateKey);
  });

  return {
    todayTotalMs: todayData.totalMs,
    todaySessionCount: todayData.count,
    dailySummaries
  };
}
