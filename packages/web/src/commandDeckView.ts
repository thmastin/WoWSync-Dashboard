// Pure presentation helpers for the Command Deck. No fetching, no clock reads
// beyond values passed in, so they are testable offline.

import type { CommandDeckPayload, DeckEvidence, DeckSessionDelta } from "@wowsync-dashboard/core/commandDeck.ts";

export const DECK_POLL_MS = 15_000;

export interface DeckNumericLike {
  state: string;
  from?: number;
  to?: number;
  delta?: number;
  reason?: string;
}

/** Formats a compared numeric change. Unknown / non-comparable sides never render as 0. */
export function formatDeckDelta(change: DeckNumericLike | undefined, format: (value: number) => string = String): { text: string; tone: "up" | "down" | "flat" | "unknown" } {
  if (!change || change.state !== "COMPARED" || change.delta === undefined) {
    return { text: change ? change.state.replace(/_/g, " ").toLowerCase() : "unknown", tone: "unknown" };
  }
  if (change.delta === 0) return { text: "no change", tone: "flat" };
  const sign = change.delta > 0 ? "+" : "−";
  return { text: `${sign}${format(Math.abs(change.delta))}`, tone: change.delta > 0 ? "up" : "down" };
}

export function evidenceLabel(state: DeckEvidence | string | undefined): string {
  if (state === "OBSERVED" || state === "LAST_SEEN" || state === "DERIVED" || state === "UNKNOWN") return state;
  return "UNKNOWN";
}

export function sessionHeadline(session: DeckSessionDelta | undefined): string {
  if (!session) return "No session data";
  if (session.state === "NO_SNAPSHOT") return "No snapshots yet";
  if (session.state === "SINGLE_SNAPSHOT") return "Single snapshot — nothing to compare yet";
  const span = session.elapsedSeconds !== undefined ? formatSpan(session.elapsedSeconds) : undefined;
  const base = session.baseline === "SESSION_START"
    ? `Since session start (${session.snapshotsInSession ?? "?"} snapshots within 4h)`
    : "Since previous snapshot";
  return span ? `${base} · ${span}` : base;
}

export function formatSpan(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/** True when a poll should run: the page is visible. */
export function shouldPoll(hidden: boolean): boolean {
  return !hidden;
}

export function deckIsEmpty(payload: CommandDeckPayload | undefined): boolean {
  return !payload || payload.state === "EMPTY" || !payload.active;
}
