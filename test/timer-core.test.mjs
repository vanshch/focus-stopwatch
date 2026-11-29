import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  startFocus,
  pauseFocus,
  finishFocus,
  endBreak,
  discardFocus,
  getElapsedFocusMs,
  getRemainingBreakMs,
  calculateBreakDuration,
  isBreakExpired,
  formatTime,
  formatHumanDuration,
  computeDailyStats
} from '../dist/timer-core.js';

test('createInitialState returns expected defaults', () => {
  const state = createInitialState();
  assert.equal(state.status, 'idle');
  assert.equal(state.accumulatedMs, 0);
  assert.equal(state.startTime, null);
  assert.equal(state.breakEndTimestamp, null);
  assert.equal(state.activeSessionId, null);
});

test('startFocus transitions from idle to running and assigns session ID', () => {
  const t0 = 1000000;
  const s0 = createInitialState();
  const s1 = startFocus(s0, t0);

  assert.equal(s1.status, 'running');
  assert.equal(s1.startTime, t0);
  assert.ok(s1.activeSessionId && s1.activeSessionId.startsWith('sess_'));
  assert.equal(s1.accumulatedMs, 0);

  // Time elapsed after 5 seconds
  assert.equal(getElapsedFocusMs(s1, t0 + 5000), 5000);
});

test('pauseFocus accumulates time accurately without drift', () => {
  const t0 = 1000000;
  const s1 = startFocus(createInitialState(), t0);

  const t1 = t0 + 15000; // 15 seconds elapsed
  const s2 = pauseFocus(s1, t1);

  assert.equal(s2.status, 'paused');
  assert.equal(s2.startTime, null);
  assert.equal(s2.accumulatedMs, 15000);
  assert.equal(getElapsedFocusMs(s2, t1 + 10000), 15000); // Does not advance while paused

  // Resume at t2
  const t2 = t1 + 10000;
  const s3 = startFocus(s2, t2);
  assert.equal(s3.status, 'running');
  assert.equal(s3.startTime, t2);
  assert.equal(s3.accumulatedMs, 15000);

  // After 5 more seconds
  assert.equal(getElapsedFocusMs(s3, t2 + 5000), 20000);
});

test('calculateBreakDuration returns exactly one-third of focus elapsed time', () => {
  assert.equal(calculateBreakDuration(15 * 60 * 1000), 5 * 60 * 1000); // 15m focus -> 5m break
  assert.equal(calculateBreakDuration(3000), 1000); // 3s focus -> 1s break
  assert.equal(calculateBreakDuration(0), 0);
  assert.equal(calculateBreakDuration(10), 3); // Math.round(10/3) = 3
});

test('finishFocus logs completed session and starts break countdown', () => {
  const t0 = 1000000;
  const s1 = startFocus(createInitialState(), t0);

  const t1 = t0 + 90000; // 90 seconds focus
  const { nextState, session } = finishFocus(s1, t1);

  assert.ok(session, 'Session should be created');
  assert.equal(session.durationMs, 90000);
  assert.equal(session.breakDurationMs, 30000); // 90/3 = 30s
  assert.equal(session.id, s1.activeSessionId);

  assert.equal(nextState.status, 'break');
  assert.equal(nextState.breakDurationMs, 30000);
  assert.equal(nextState.breakEndTimestamp, t1 + 30000);

  // Check remaining break countdown
  assert.equal(getRemainingBreakMs(nextState, t1 + 10000), 20000);
  assert.equal(isBreakExpired(nextState, t1 + 29999), false);
  assert.equal(isBreakExpired(nextState, t1 + 30000), true);
  assert.equal(isBreakExpired(nextState, t1 + 35000), true);
});

test('finishFocus while paused creates session with correct accumulated time', () => {
  const t0 = 1000000;
  const s1 = startFocus(createInitialState(), t0);
  const s2 = pauseFocus(s1, t0 + 60000); // paused at 60s
  const t3 = t0 + 120000; // paused for 60s

  const { nextState, session } = finishFocus(s2, t3);
  assert.ok(session);
  assert.equal(session.durationMs, 60000); // pause duration is excluded!
  assert.equal(session.breakDurationMs, 20000);
  assert.equal(nextState.breakEndTimestamp, t3 + 20000);
});

test('endBreak returns cleanly to ready-to-focus state without auto-starting', () => {
  const breakState = {
    status: 'break',
    accumulatedMs: 0,
    startTime: null,
    breakEndTimestamp: 1050000,
    breakDurationMs: 50000,
    version: 3
  };

  const nextState = endBreak(breakState, 1060000);
  assert.equal(nextState.status, 'idle');
  assert.equal(nextState.accumulatedMs, 0);
  assert.equal(nextState.startTime, null);
  assert.equal(nextState.breakEndTimestamp, null);
});

test('discardFocus resets to idle without logging session', () => {
  const t0 = 1000000;
  const s1 = startFocus(createInitialState(), t0);
  const s2 = discardFocus(s1, t0 + 10000);

  assert.equal(s2.status, 'idle');
  assert.equal(s2.accumulatedMs, 0);
});

test('formatTime formats times accurately', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(65 * 1000), '01:05');
  assert.equal(formatTime(3600 * 1000), '01:00:00');
  assert.equal(formatTime(3665 * 1000), '01:01:05');
  assert.equal(formatTime(65 * 1000, true), '00:01:05');
});

test('formatHumanDuration creates clean descriptions', () => {
  assert.equal(formatHumanDuration(45 * 1000), '45s');
  assert.equal(formatHumanDuration(120 * 1000), '2m');
  assert.equal(formatHumanDuration(125 * 1000), '2m 5s');
  assert.equal(formatHumanDuration(3600 * 1000), '1h');
  assert.equal(formatHumanDuration(3720 * 1000), '1h 2m');
});

test('computeDailyStats aggregates totals and grouped daily metrics', () => {
  const now = new Date('2026-11-29T12:00:00Z').getTime();
  const yesterday = new Date('2026-11-28T12:00:00Z').getTime();

  const sessions = [
    { id: '1', durationMs: 25 * 60 * 1000, createdAt: now },
    { id: '2', durationMs: 35 * 60 * 1000, createdAt: now },
    { id: '3', durationMs: 50 * 60 * 1000, createdAt: yesterday }
  ];

  const stats = computeDailyStats(sessions, now);
  assert.equal(stats.todayTotalMs, 60 * 60 * 1000);
  assert.equal(stats.todaySessionCount, 2);
  assert.equal(stats.dailySummaries.length, 2);
  assert.equal(stats.dailySummaries[0].totalMs, 60 * 60 * 1000);
  assert.equal(stats.dailySummaries[1].totalMs, 50 * 60 * 1000);
});
