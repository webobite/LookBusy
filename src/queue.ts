import type { CompletedSession } from './types.js';

// Sessions that could not be logged wait here (chrome.storage.local) and are retried.
export const MAX_PENDING_LOGS = 100;
export const RETRY_PERIOD_MINUTES = 5;

// Adds a session, keeping only the newest `max` so storage cannot grow without bound.
export function enqueue(queue: CompletedSession[], session: CompletedSession, max = MAX_PENDING_LOGS): CompletedSession[] {
  return [...queue, session].slice(-max);
}

const sameSession = (a: CompletedSession, b: CompletedSession) => a.startedAt === b.startedAt && a.type === b.type;

export function dequeue(queue: CompletedSession[], session: CompletedSession): CompletedSession[] {
  return queue.filter((s) => !sameSession(s, session));
}

// A 400 means Notion rejected the row itself, so retrying cannot help. Everything else
// (offline, rate limits, outages, a revoked secret or missing database the user can fix) is retried.
export function isRetryable(status: number): boolean {
  return status !== 400;
}
