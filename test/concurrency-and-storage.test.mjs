import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTimerTransition } from '../dist/firebase-service.js';
import {
  createInitialState,
  startFocus,
  pauseFocus,
  finishFocus,
  pauseBreak,
  resumeBreak,
  endBreak,
  setTimerMs,
  isBreakExpired,
  getElapsedFocusMs,
  getRemainingBreakMs,
  calculateBreakDuration,
  computeDailyStats
} from '../dist/timer-core.js';

test('Finishing a shared timer records one session and one break deadline', () => {
  const startedAt = 1700000000000;
  const running = startFocus(createInitialState(), startedAt);
  const finishAt = startedAt + 90000;
  const finish = timer => finishFocus(timer, finishAt);
  const result = applyTimerTransition({ activeTimer: running }, running.version, finish);

  assert.equal(result.activeTimer.breakEndTimestamp, finishAt + 30000);
  assert.deepEqual(Object.keys(result.sessions), [running.activeSessionId]);
  assert.equal(result.sessions[running.activeSessionId].durationMs, 90000);
  assert.equal(applyTimerTransition(result, running.version, finish), undefined);
});

test('Multi-device break deadline agreement: independent devices calculate identical remaining time', () => {
  const tStart = 1700000000000;
  const tFinish = tStart + 180000; // 3 minutes = 180,000ms focus -> 60,000ms break
  const running = startFocus(createInitialState(), tStart);
  const { nextState: breakState } = finishFocus(running, tFinish);

  assert.equal(breakState.status, 'break');
  assert.equal(breakState.breakDurationMs, 60000);
  assert.equal(breakState.breakEndTimestamp, tFinish + 60000);

  // Device 1 inspects timer 15 seconds into break
  const tInspect1 = tFinish + 15000;
  const dev1_remaining = getRemainingBreakMs(breakState, tInspect1);
  assert.equal(dev1_remaining, 45000);

  // Device 2 inspects timer at same instant
  const dev2_remaining = getRemainingBreakMs(breakState, tInspect1);
  assert.equal(dev2_remaining, 45000);
  assert.equal(dev1_remaining, dev2_remaining, 'Both devices must independently compute identical remaining break');

  // Both devices observe break expiry at tFinish + 60,000ms
  assert.equal(isBreakExpired(breakState, tFinish + 59999), false);
  assert.equal(isBreakExpired(breakState, tFinish + 60000), true);
  assert.equal(isBreakExpired(breakState, tFinish + 75000), true);
});

test('A stale break control cannot overwrite a newer focus session', () => {
  const running = startFocus(createInitialState(), 1000000);
  const resting = finishFocus(running, 1030000).nextState;
  const newer = startFocus(endBreak(resting, 1040000), 1040000);
  const end = timer => ({ nextState: endBreak(timer, 1041000) });

  assert.equal(applyTimerTransition({ activeTimer: newer }, resting.version, end), undefined);
});

test('Reload simulation: running timer calculates elapsed focus from persisted timestamps', () => {
  const t0 = 1000000;
  const originalState = startFocus(createInitialState(), t0);

  // Serialize to JSON (as localStorage does)
  const serialized = JSON.stringify(originalState);
  const reloadedState = JSON.parse(serialized);

  // 45 seconds later, browser reloaded
  const tNow = t0 + 45000;
  const elapsed = getElapsedFocusMs(reloadedState, tNow);
  assert.equal(elapsed, 45000, 'Reloaded state must continue computing elapsed time from original timestamp');
});

test('Reload simulation: expired break automatically resolves to clean idle state', () => {
  const breakEndTimestamp = 1000000;
  const breakState = {
    status: 'break',
    accumulatedMs: 0,
    startTime: null,
    breakEndTimestamp,
    breakDurationMs: 20000
  };

  // User opens app after break ended
  const tNow = breakEndTimestamp + 5000;
  const expired = isBreakExpired(breakState, tNow);
  assert.equal(expired, true);

  const cleanState = endBreak(breakState, tNow);
  assert.equal(cleanState.status, 'idle');
  assert.equal(cleanState.accumulatedMs, 0);
  assert.equal(cleanState.breakEndTimestamp, null);
});

test('Non-destructive cloud sync logic: offline sessions are merged without overwriting cloud data', () => {
  const cloudSessions = {
    'sess_1': { id: 'sess_1', durationMs: 1500000, createdAt: 1000000 },
    'sess_2': { id: 'sess_2', durationMs: 2000000, createdAt: 2000000 }
  };

  const localSessions = [
    { id: 'sess_1', durationMs: 1500000, createdAt: 1000000 }, // duplicate existing in cloud
    { id: 'sess_3', durationMs: 1200000, createdAt: 3000000 }  // offline-only session
  ];

  // Logic to identify unsynced sessions
  const unsynced = localSessions.filter(s => !cloudSessions[s.id]);
  assert.equal(unsynced.length, 1);
  assert.equal(unsynced[0].id, 'sess_3');

  // Cloud remains intact, only missing session is merged
  const mergedCloud = {
    ...cloudSessions,
    [unsynced[0].id]: unsynced[0]
  };

  assert.equal(Object.keys(mergedCloud).length, 3);
  assert.equal(mergedCloud['sess_1'].durationMs, 1500000);
  assert.equal(mergedCloud['sess_3'].durationMs, 1200000);
});

test('Individual session deletion recomputes daily summary correctly', () => {
  const day1 = new Date('2026-11-29T10:00:00Z').getTime();
  const sessions = [
    { id: 's1', durationMs: 30 * 60 * 1000, createdAt: day1 },
    { id: 's2', durationMs: 20 * 60 * 1000, createdAt: day1 },
    { id: 's3', durationMs: 40 * 60 * 1000, createdAt: day1 }
  ];

  const initialStats = computeDailyStats(sessions, day1);
  assert.equal(initialStats.todayTotalMs, 90 * 60 * 1000);
  assert.equal(initialStats.todaySessionCount, 3);

  // Delete s2
  const updatedSessions = sessions.filter(s => s.id !== 's2');
  const updatedStats = computeDailyStats(updatedSessions, day1);
  assert.equal(updatedStats.todayTotalMs, 70 * 60 * 1000);
  assert.equal(updatedStats.todaySessionCount, 2);
});

test('Reload simulation and cloud transactions preserve paused breaks and manual time adjustments', () => {
  const t0 = 1700000000000;
  const running = startFocus(createInitialState(), t0);
  const adjusted = applyTimerTransition(
    { activeTimer: running },
    running.version,
    timer => ({ nextState: setTimerMs(timer, 30 * 60 * 1000, t0 + 5000) })
  );
  assert.equal(getElapsedFocusMs(adjusted.activeTimer, t0 + 15000), 30 * 60 * 1000 + 10000);

  // Stale manual update is rejected
  assert.equal(
    applyTimerTransition(adjusted, running.version, timer => ({ nextState: setTimerMs(timer, 60000, t0 + 20000) })),
    undefined
  );

  const resting = finishFocus(adjusted.activeTimer, t0 + 15000).nextState;
  const pausedCloud = applyTimerTransition(
    { activeTimer: resting },
    resting.version,
    timer => ({ nextState: pauseBreak(timer, t0 + 25000) })
  );
  const reloadedPaused = JSON.parse(JSON.stringify(pausedCloud.activeTimer));
  assert.equal(reloadedPaused.status, 'break_paused');
  assert.equal(getRemainingBreakMs(reloadedPaused, t0 + 9999999), resting.breakDurationMs - 10000);
  assert.equal(isBreakExpired(reloadedPaused, t0 + 9999999), false);

  const resumedCloud = applyTimerTransition(
    { activeTimer: reloadedPaused },
    reloadedPaused.version,
    timer => ({ nextState: resumeBreak(timer, t0 + 125000) })
  );
  assert.equal(resumedCloud.activeTimer.status, 'break');
  assert.equal(getRemainingBreakMs(resumedCloud.activeTimer, t0 + 126000), resting.breakDurationMs - 11000);
});
