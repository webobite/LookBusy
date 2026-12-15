import {
  ALARM_NAME,
  BADGE_ALARM,
  DEFAULT_STATE,
  DESCRIPTION_MAX_LENGTH,
  PENDING_LOGS_KEY,
  PENDING_RENAME_KEY,
  RENAME_ALARM,
  RETRY_ALARM,
  SESSION_TYPES,
  STATE_KEY,
  STREAK_KEY,
  TASK_MAX_LENGTH,
  badgeText,
  durationFor,
  nextType,
  type SessionType
} from './constants.js';
import { buildDevicePatch, buildRenameQuery, getSettings, logSession, notionFetch } from './notion.js';
import { RETRY_PERIOD_MINUTES, dequeue, enqueue } from './queue.js';
import { EMPTY_STREAK, localDay, nextStreak } from './streak.js';
import type {
  CompletedSession,
  Durations,
  OffscreenMessage,
  PendingRename,
  RuntimeMessage,
  StreakState,
  TimerState
} from './types.js';

async function getState(): Promise<TimerState> {
  const data = await chrome.storage.local.get<{ [STATE_KEY]?: Partial<TimerState> }>(STATE_KEY);
  return { ...DEFAULT_STATE, ...(data[STATE_KEY] || {}) };
}

async function setState(state: TimerState): Promise<TimerState> {
  await chrome.storage.local.set({ [STATE_KEY]: state });
  await updateBadge(state);
  return state;
}

async function getDurations(): Promise<Durations> {
  const s = await getSettings();
  return { focus: s.focusMinutes, shortBreak: s.shortBreakMinutes, longBreak: s.longBreakMinutes };
}

// The toolbar badge shows minutes left. A 30-second alarm keeps it current while running.
async function updateBadge(state: TimerState): Promise<void> {
  try {
    await chrome.action.setBadgeText({ text: badgeText(state, Date.now()) });
    if (state.status === 'running') {
      await chrome.action.setBadgeBackgroundColor({ color: state.type === 'focus' ? '#a33' : '#2e7d32' });
      if (!(await chrome.alarms.get(BADGE_ALARM))) await chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 0.5 });
    } else {
      await chrome.alarms.clear(BADGE_ALARM);
    }
  } catch (err) {
    console.warn('LookBusy: badge update failed', err);
  }
}

function freshState(prev: TimerState, type: SessionType, minutes: Durations): TimerState {
  const durationMs = durationFor(type, minutes);
  return {
    ...DEFAULT_STATE,
    type,
    task: prev.task,
    description: prev.description,
    durationMs,
    remainingMs: durationMs,
    completedFocus: prev.completedFocus
  };
}

// Messages are typed at compile time only, so strings are checked and capped here as well.
function clip(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

async function start(task?: string): Promise<TimerState> {
  const state = await getState();
  if (state.status === 'running') return state;
  const now = Date.now();
  const label = clip(task, TASK_MAX_LENGTH);
  if (label !== undefined) state.task = label;
  state.startedAt = state.startedAt || now;
  state.endsAt = now + state.remainingMs;
  state.status = 'running';
  await chrome.alarms.create(ALARM_NAME, { when: state.endsAt });
  return setState(state);
}

async function pause(): Promise<TimerState> {
  const state = await getState();
  if (state.status !== 'running') return state;
  // A running timer always has endsAt set.
  state.remainingMs = Math.max(0, state.endsAt! - Date.now());
  state.endsAt = null;
  state.status = 'paused';
  await chrome.alarms.clear(ALARM_NAME);
  return setState(state);
}

async function reset(): Promise<TimerState> {
  const state = await getState();
  await chrome.alarms.clear(ALARM_NAME);
  return setState(freshState(state, state.type, await getDurations()));
}

async function skip(): Promise<TimerState> {
  const state = await getState();
  await chrome.alarms.clear(ALARM_NAME);
  return setState(freshState(state, nextType(state.type, state.completedFocus), await getDurations()));
}

async function setTask(task: string): Promise<TimerState> {
  const state = await getState();
  state.task = clip(task, TASK_MAX_LENGTH) ?? state.task;
  return setState(state);
}

async function setDescription(description: string): Promise<TimerState> {
  const state = await getState();
  state.description = clip(description, DESCRIPTION_MAX_LENGTH) ?? state.description;
  return setState(state);
}

// Updates the stored streak for an interval that started on `day`, returning the value to log.
async function advanceStreak(day: string, isFocus: boolean): Promise<number> {
  const data = await chrome.storage.local.get<{ [STREAK_KEY]?: StreakState }>(STREAK_KEY);
  const { state, value } = nextStreak(data[STREAK_KEY] || EMPTY_STREAK, day, isFocus);
  await chrome.storage.local.set({ [STREAK_KEY]: state });
  return value;
}

async function playSound(): Promise<void> {
  try {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType]
    });
    if (!existing.length) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['AUDIO_PLAYBACK'],
        justification: 'Play a chime when an interval completes'
      });
    }
    const beep: OffscreenMessage = { target: 'offscreen', action: 'beep' };
    await chrome.runtime.sendMessage(beep);
  } catch (err) {
    console.warn('LookBusy: audio failed', err);
  }
}

async function complete(): Promise<void> {
  const state = await getState();
  if (state.status !== 'running') return;
  const endedAt = Date.now();
  // A running timer always has startedAt set.
  const startedAt = state.startedAt!;
  // Counted from completed work, whether or not the Notion write below succeeds.
  const streak = await advanceStreak(localDay(startedAt), state.type === 'focus');
  const finished: CompletedSession = {
    type: state.type,
    task: state.task,
    description: state.description,
    streak,
    startedAt,
    endedAt
  };
  const completedFocus = state.type === 'focus' ? state.completedFocus + 1 : state.completedFocus;
  const next = nextType(state.type, completedFocus);

  // Advance state first so the UI is correct even if Notion is slow or down.
  await setState(freshState({ ...state, completedFocus }, next, await getDurations()));

  const label = SESSION_TYPES[finished.type].label;
  const settings = await getSettings();
  const result = await logSession(finished);
  if (!result.ok && result.retryable) await queueForRetry(finished);
  if (result.ok) retryPending(); // Notion is reachable: log anything still queued

  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `${label} complete`,
    message: !result.ok
      ? result.retryable
        ? `Not logged yet (${result.error}). LookBusy will retry.`
        : `Not logged: ${result.error}`
      : result.warning
        ? `Logged to Notion, ${result.warning}. Up next: ${SESSION_TYPES[next].label}.`
        : `Logged to Notion. Up next: ${SESSION_TYPES[next].label}.`
  });
  if (settings.soundEnabled) await playSound();
}

// ---------------------------------------------------------------------------
// Retry queue: sessions that could not be logged are kept and logged again every few
// minutes, at startup, and when Settings are saved. Oldest first, stopping at the first failure.

let retrying = false;

async function readPendingLogs(): Promise<CompletedSession[]> {
  const data = await chrome.storage.local.get<{ [PENDING_LOGS_KEY]?: CompletedSession[] }>(PENDING_LOGS_KEY);
  return data[PENDING_LOGS_KEY] || [];
}

async function queueForRetry(session: CompletedSession): Promise<void> {
  await chrome.storage.local.set({ [PENDING_LOGS_KEY]: enqueue(await readPendingLogs(), session) });
  await chrome.alarms.create(RETRY_ALARM, { periodInMinutes: RETRY_PERIOD_MINUTES });
}

async function retryPending(): Promise<void> {
  if (retrying) return;
  retrying = true;
  try {
    for (;;) {
      const next = (await readPendingLogs())[0];
      if (!next) {
        await chrome.alarms.clear(RETRY_ALARM);
        return;
      }
      const result = await logSession(next);
      if (!result.ok && result.retryable) return; // the alarm tries again later
      await chrome.storage.local.set({ [PENDING_LOGS_KEY]: dequeue(await readPendingLogs(), next) });
      if (!result.ok) {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: 'A queued session could not be logged',
          message: `${SESSION_TYPES[next.type].label} "${next.task || 'unnamed'}": ${result.error}`
        });
      }
    }
  } finally {
    retrying = false;
  }
}

// ---------------------------------------------------------------------------
// Device rename: sets the new name on every past row with this device's ID.
// The query skips rows that already have the name, so the job is idempotent and can
// resume from scratch after the worker is stopped. The alarm restarts it until done.

const RENAME_PACE_MS = 350; // about 3 requests per second, Notion's average limit
const MAX_RETRY_WAIT_MS = 60_000;
const MAX_PATCH_ATTEMPTS = 5;
let renaming = false;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readPendingRename(): Promise<PendingRename | null> {
  const data = await chrome.storage.local.get<{ [PENDING_RENAME_KEY]?: PendingRename }>(PENDING_RENAME_KEY);
  return data[PENDING_RENAME_KEY] || null;
}

async function finishRename(): Promise<void> {
  await chrome.storage.local.remove(PENDING_RENAME_KEY);
  await chrome.alarms.clear(RENAME_ALARM);
}

async function waitAfter(res: { status: number; retryAfter?: number }): Promise<boolean> {
  if (res.status !== 429) return false;
  await sleep(Math.min((res.retryAfter || 1) * 1000, MAX_RETRY_WAIT_MS));
  return true;
}

async function runRename(): Promise<void> {
  if (renaming) return;
  renaming = true;
  try {
    for (;;) {
      const job = await readPendingRename();
      if (!job) return finishRename();
      const { notionToken, databaseId, schemaVersion } = await getSettings();
      if (!notionToken || !databaseId || schemaVersion !== 'v2') return finishRename();

      const query = await notionFetch<{ results: { id: string }[] }>(
        notionToken, 'POST', `/databases/${databaseId}/query`, buildRenameQuery(job.deviceId, job.name)
      );
      if (!query.ok) {
        if (await waitAfter(query)) continue;
        console.warn('LookBusy: rename query failed, will retry', query.error);
        return;
      }
      if (!query.data.results.length) {
        // Only finish if the user has not picked yet another name meanwhile.
        if ((await readPendingRename())?.name === job.name) return finishRename();
        continue;
      }

      for (const row of query.data.results) {
        const current = await readPendingRename();
        if (!current || current.name !== job.name) break; // renamed again: re-query with the new name
        let patch = await notionFetch(notionToken, 'PATCH', `/pages/${row.id}`, buildDevicePatch(job.name));
        for (let attempt = 1; !patch.ok && attempt < MAX_PATCH_ATTEMPTS && (await waitAfter(patch)); attempt++) {
          patch = await notionFetch(notionToken, 'PATCH', `/pages/${row.id}`, buildDevicePatch(job.name));
        }
        if (!patch.ok) {
          console.warn('LookBusy: rename update failed, will retry', patch.error);
          return;
        }
        await chrome.storage.local.set({ [PENDING_RENAME_KEY]: { ...current, updated: current.updated + 1 } });
        await sleep(RENAME_PACE_MS);
      }
    }
  } finally {
    renaming = false;
  }
}

async function startRename(): Promise<void> {
  if (!(await readPendingRename())) return;
  await chrome.alarms.create(RENAME_ALARM, { periodInMinutes: 1 });
  await runRename();
}

chrome.runtime.onStartup.addListener(() => {
  startRename();
  retryPending();
  getState().then(updateBadge);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) complete();
  if (alarm.name === RENAME_ALARM) runRename();
  if (alarm.name === RETRY_ALARM) retryPending();
  if (alarm.name === BADGE_ALARM) getState().then(updateBadge);
});

// Keyboard shortcut (chrome://extensions/shortcuts): start or pause without opening the popup.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-timer') return;
  const state = await getState();
  if (state.status === 'running') await pause();
  else await start();
});

// New interval lengths apply straight away to a timer that has not started yet.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync' || !(changes.focusMinutes || changes.shortBreakMinutes || changes.longBreakMinutes)) return;
  const state = await getState();
  if (state.status !== 'idle' || state.startedAt !== null) return;
  await setState(freshState(state, state.type, await getDurations()));
});

chrome.runtime.onMessage.addListener(
  (msg: RuntimeMessage, sender, sendResponse: (state: TimerState) => void) => {
    // Only this extension's own pages may drive the timer.
    if (sender.id !== chrome.runtime.id) return false;
    if (msg.target === 'offscreen') return false;
    let pending: Promise<TimerState>;
    switch (msg.action) {
      case 'start': pending = start(msg.task); break;
      case 'pause': pending = pause(); break;
      case 'reset': pending = reset(); break;
      case 'skip': pending = skip(); break;
      case 'setTask': pending = setTask(msg.task); break;
      case 'setDescription': pending = setDescription(msg.description); break;
      case 'applyRename':
        startRename();
        pending = getState();
        break;
      case 'retryLogs':
        retryPending();
        pending = getState();
        break;
      case 'getState': pending = getState(); break;
      default:
        msg satisfies never;
        return false;
    }
    pending.then(sendResponse);
    return true;
  }
);
