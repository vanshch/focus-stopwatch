/**
 * storage.js
 * Local persistence management for Cadence Focus Stopwatch.
 * Manages localStorage for active timer, sessions, and preferences.
 * Gracefully handles private browsing mode or storage quotas.
 */

const STORAGE_KEYS = {
  TIMER_STATE: 'cadence_timer_state_v1',
  SESSIONS: 'cadence_sessions_v1',
  SOUND_ENABLED: 'cadence_sound_enabled_v1'
};

/**
 * Checks if localStorage is available in the current environment.
 */
function isStorageAvailable() {
  try {
    const testKey = '__cadence_storage_test__';
    window.localStorage.setItem(testKey, testKey);
    window.localStorage.removeItem(testKey);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Loads persisted active timer state, or null if none saved.
 */
export function loadPersistedTimerState() {
  if (!isStorageAvailable()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.TIMER_STATE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.status) {
      return parsed;
    }
  } catch (err) {
    console.warn('[Storage] Error loading timer state:', err);
  }
  return null;
}

/**
 * Persists active timer state to localStorage.
 */
export function persistTimerState(state) {
  if (!isStorageAvailable()) return;
  try {
    if (!state || state.status === 'idle') {
      window.localStorage.removeItem(STORAGE_KEYS.TIMER_STATE);
    } else {
      window.localStorage.setItem(STORAGE_KEYS.TIMER_STATE, JSON.stringify(state));
    }
  } catch (err) {
    console.warn('[Storage] Error saving timer state:', err);
  }
}

/**
 * Loads all recorded sessions from localStorage.
 * Defaults to an empty array on first load.
 */
export function loadSessions() {
  if (!isStorageAvailable()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.SESSIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(s => s && typeof s.id === 'string' && typeof s.durationMs === 'number');
    }
  } catch (err) {
    console.warn('[Storage] Error loading sessions:', err);
  }
  return [];
}

/**
 * Persists an array of sessions to localStorage.
 */
export function saveSessions(sessions) {
  if (!isStorageAvailable()) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions || []));
  } catch (err) {
    console.warn('[Storage] Error saving sessions:', err);
  }
}

/**
 * Appends or prepends a newly completed session.
 */
export function addSession(session) {
  const sessions = loadSessions();
  // Prevent duplicate insertion of identical session ID
  const existingIndex = sessions.findIndex(s => s.id === session.id);
  if (existingIndex >= 0) {
    sessions[existingIndex] = session;
  } else {
    sessions.unshift(session);
  }
  saveSessions(sessions);
  return sessions;
}

/**
 * Deletes a session by its unique ID.
 */
export function deleteSession(sessionId) {
  const sessions = loadSessions();
  const filtered = sessions.filter(s => s.id !== sessionId);
  saveSessions(filtered);
  return filtered;
}

/**
 * Loads sound preference (default: true).
 */
export function loadSoundPreference() {
  if (!isStorageAvailable()) return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.SOUND_ENABLED);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

/**
 * Persists sound preference.
 */
export function saveSoundPreference(enabled) {
  if (!isStorageAvailable()) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.SOUND_ENABLED, String(Boolean(enabled)));
  } catch {}
}
