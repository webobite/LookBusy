import type { Durations, TimerState } from './types.js';

export const SESSION_TYPES = {
  focus: { label: 'Focus', minutes: 25 },
  shortBreak: { label: 'Short Break', minutes: 5 },
  longBreak: { label: 'Long Break', minutes: 15 }
} as const satisfies Record<string, { label: string; minutes: number }>;

export type SessionType = keyof typeof SESSION_TYPES;

export const FOCUS_BEFORE_LONG_BREAK = 4;
export const ALARM_NAME = 'lookbusy-interval';
export const STATE_KEY = 'timerState';

export const DEFAULT_STATE: TimerState = {
  type: 'focus',
  status: 'idle', // idle | running | paused
  task: '',
  description: '',
  durationMs: SESSION_TYPES.focus.minutes * 60 * 1000,
  remainingMs: SESSION_TYPES.focus.minutes * 60 * 1000,
  startedAt: null, // when the current interval was first started
  endsAt: null, // wall-clock end while running
  completedFocus: 0
};

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 180;

// Interval length in ms, using the user's minutes from Settings where set.
export function durationFor(type: SessionType, minutes?: Partial<Durations>): number {
  return (minutes?.[type] ?? SESSION_TYPES[type].minutes) * 60 * 1000;
}

// Text for the toolbar icon badge: minutes left while running, a pause sign while paused.
export function badgeText(state: Pick<TimerState, 'status' | 'endsAt' | 'remainingMs'>, now: number): string {
  if (state.status === 'paused') return '||';
  if (state.status !== 'running' || state.endsAt === null) return '';
  return `${Math.max(1, Math.ceil((state.endsAt - now) / 60_000))}m`;
}

export function nextType(type: SessionType, completedFocus: number): SessionType {
  if (type !== 'focus') return 'focus';
  return completedFocus > 0 && completedFocus % FOCUS_BEFORE_LONG_BREAK === 0
    ? 'longBreak'
    : 'shortBreak';
}

// chrome.storage.local keys. These are per device and never synced.
export const STREAK_KEY = 'streak';
export const DAY_CACHE_KEY = 'dayCache';
export const DEVICE_NAME_KEY = 'deviceName';
export const DEVICE_ID_KEY = 'deviceId';
export const PENDING_RENAME_KEY = 'pendingRename';
export const RENAME_ALARM = 'lookbusy-rename';
export const BADGE_ALARM = 'lookbusy-badge';
export const RETRY_ALARM = 'lookbusy-retry';
export const PENDING_LOGS_KEY = 'pendingLogs';
// The Notion secret stays on this computer. Earlier versions synced it with chrome.storage.sync.
export const NOTION_TOKEN_KEY = 'notionToken';

// Limits on popup input, also enforced by the service worker.
export const TASK_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 2000;
