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

/** WoW class colours, used only as a subtle identity accent on the Active Pilot. */
export const CLASS_COLORS: Readonly<Record<string, string>> = {
  WARRIOR: "#c79c6e",
  PALADIN: "#f58cba",
  HUNTER: "#abd473",
  ROGUE: "#fff569",
  PRIEST: "#f0f0f0",
  DEATHKNIGHT: "#c41e3a",
  SHAMAN: "#0070de",
  MAGE: "#69ccf0",
  WARLOCK: "#9482c9",
  MONK: "#00ff98",
  DRUID: "#ff7c0a",
  DEMONHUNTER: "#a330c9",
  EVOKER: "#33937f",
};

export function classColor(className: string | undefined): string {
  if (!className) return "#8b95a7";
  return CLASS_COLORS[className.toUpperCase().replace(/[^A-Z]/g, "")] ?? "#8b95a7";
}

export interface CoinParts { gold: number; silver: number; copper: number; negative: boolean }

/** Splits a copper amount into coin denominations. Callers must not pass unknown values. */
export function coinParts(copper: number): CoinParts {
  const abs = Math.abs(Math.trunc(copper));
  return { gold: Math.floor(abs / 10000), silver: Math.floor((abs % 10000) / 100), copper: abs % 100, negative: copper < 0 };
}

export interface BagGauge {
  state: "KNOWN" | "UNKNOWN";
  used?: number;
  free?: number;
  total?: number;
  /** Percentage of slots in use, 0–100. */
  usedPercent?: number;
  pressure: "TIGHT" | "OK" | "UNKNOWN";
  threshold?: number;
}

/** Proportional bag gauge. Unknown slot counts produce an UNKNOWN gauge, never an empty or full bar. */
export function bagGauge(bags: { freeSlots?: number; totalSlots?: number; pressure: "TIGHT" | "OK" | "UNKNOWN"; pressureThreshold?: number } | undefined): BagGauge {
  if (!bags || bags.pressure === "UNKNOWN" || bags.freeSlots === undefined || bags.totalSlots === undefined || bags.totalSlots <= 0) {
    return { state: "UNKNOWN", pressure: "UNKNOWN" };
  }
  const free = Math.max(0, Math.min(bags.freeSlots, bags.totalSlots));
  const used = bags.totalSlots - free;
  return {
    state: "KNOWN",
    used,
    free,
    total: bags.totalSlots,
    usedPercent: Math.round((used / bags.totalSlots) * 1000) / 10,
    pressure: bags.pressure,
    ...(bags.pressureThreshold !== undefined ? { threshold: bags.pressureThreshold } : {}),
  };
}

export type ErrandStop = "VENDOR" | "MAILBOX" | "BAGS_GEAR";

/** Groups errand actions into the runbook stops: Vendor, Mailbox, Bags & Gear. */
export function errandStopFor(kind: string): ErrandStop {
  if (kind === "VENDOR") return "VENDOR";
  if (kind === "MAIL") return "MAILBOX";
  return "BAGS_GEAR";
}
