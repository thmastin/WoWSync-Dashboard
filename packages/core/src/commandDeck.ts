// Command Deck M1 read model: one glanceable, version-isolated view of the
// character being played right now. It composes existing read-model engines
// (character changes, Forever mail plan, Forever gear allocation, crafted
// upgrade assessment, trainer reads, bag recipe checks, needs-attention) and
// never recomputes their rules. Evidence states stay distinct: OBSERVED,
// LAST_SEEN, DERIVED and UNKNOWN are never collapsed, and an unknown value is
// never reported as zero.

import { snapshotObservedAt } from "./chronology.ts";
import { baseItemId } from "./diff.ts";
import { bagSpaceIsTight } from "./foodDrinkPlanning.ts";
import { classifyFreshness, type Freshness } from "./freshness.ts";
import { characterDisplayName } from "./identity.ts";
import { buildNeedsAttention, type AttentionReason } from "./needsAttention.ts";
import { characterReadQuery, DashboardReadModel, type ChangeComparisonState, type NumericChange } from "./readModel.ts";
import type { SnapshotReadStore, StoredCharacterSummary, StoredSnapshot } from "./store.ts";
import { summarizeTrainerCategory } from "./trainerSummary.ts";
import type { SectionState, VersionOrUnknown } from "./types.ts";

export type DeckEvidence = "OBSERVED" | "LAST_SEEN" | "DERIVED" | "UNKNOWN";

/** Snapshots within this window before the latest one count as the same play session. */
export const SESSION_WINDOW_SECONDS = 4 * 60 * 60;

export interface DeckRosterEntry {
  identityKey: string;
  name: string;
  displayName: string;
  realm: string;
  class?: string;
  level?: number;
  lastObservedAt?: number;
  freshness: Freshness;
}

export interface DeckValue<T> {
  state: DeckEvidence;
  value?: T;
  reason?: string;
}

export interface DeckPilot {
  identityKey: string;
  name: string;
  displayName: string;
  surname?: string;
  realm: string;
  faction?: string;
  class?: string;
  level?: number;
  location: { state: SectionState; zone?: string; subzone?: string };
  gold: DeckValue<number>;
  bags: {
    state: SectionState;
    freeSlots?: number;
    totalSlots?: number;
    /** max(8, ceil(10% of observed total slots)); absent when bag slots are UNKNOWN. */
    pressureThreshold?: number;
    pressure: "TIGHT" | "OK" | "UNKNOWN";
  };
  lastObservedAt?: number;
  freshness: Freshness;
  snapshotId?: number;
  snapshotCount: number;
}

export interface DeckSnapshotRef { snapshotId: number; observedAt: number }

export interface DeckItemChange { itemRef?: string; name?: string; fromQty: number; toQty: number; deltaQty: number }
export interface DeckNamedChange { name: string; detail?: string }

export interface DeckQuestDelta {
  state: "COMPARED" | "UNKNOWN";
  activeFrom?: number;
  activeTo?: number;
  /** Active quests in the baseline that are no longer active. Leaving the log does not prove a turn-in. */
  leftActiveLog?: DeckNamedChange[];
  newActive?: DeckNamedChange[];
  completedHistoryFrom?: number;
  completedHistoryTo?: number;
  /** Quest IDs newly present in the completed-quest history: the observed turn-in evidence. */
  newlyCompleted?: number[];
  reason?: string;
}

export interface DeckListDelta<T> {
  state: "COMPARED" | ChangeComparisonState;
  items?: T[];
  reason?: string;
}

export interface DeckSessionDelta {
  evidence: "DERIVED" | "UNKNOWN";
  state: "COMPARED" | "SINGLE_SNAPSHOT" | "NO_SNAPSHOT";
  baseline?: "SESSION_START" | "PREVIOUS_SNAPSHOT";
  from?: DeckSnapshotRef;
  to?: DeckSnapshotRef;
  snapshotsInSession?: number;
  elapsedSeconds?: number;
  level?: NumericChange;
  xp?: NumericChange;
  goldCopper?: NumericChange;
  playedSeconds?: NumericChange;
  bagFreeSlots?: NumericChange;
  location?: { state: ChangeComparisonState; fromZone?: string; toZone?: string; fromSubzone?: string; toSubzone?: string; changed?: boolean; reason?: string };
  bagItems?: DeckListDelta<DeckItemChange>;
  newItems?: DeckListDelta<DeckItemChange>;
  newSpells?: DeckListDelta<DeckNamedChange>;
  quests?: DeckQuestDelta;
  reason?: string;
}

export type DeckErrandKind = "VENDOR" | "MAIL" | "POUCH" | "GEAR_MAIL" | "UNDETERMINED";

export interface DeckErrandAction {
  kind: DeckErrandKind;
  disposition?: string;
  name?: string;
  itemId?: number;
  quantity?: number;
  recipient?: { identityKey?: string; name?: string; realm?: string; mailName?: string };
  reason?: string;
}

export interface DeckBagPlan {
  state: "AVAILABLE" | "PARTIAL" | "NONE" | "NOT_APPLICABLE";
  text?: string;
  lineCount: number;
  omitted: Array<{ name?: string; reason: string }>;
}

export interface DeckErrand {
  state: DeckEvidence;
  source: "FOREVER_MAIL_PLAN" | "CLASSIC_ERA_MAIL_PLAN" | "NEEDS_ATTENTION_ONLY";
  ruleset?: string;
  buildVerification?: string;
  actions: DeckErrandAction[];
  counts: { vendor: number; mail: number; pouch: number; gearMail: number; undetermined: number; keep: number };
  undetermined: Array<{ name?: string; reason?: string }>;
  attention: AttentionReason[];
  bagPlan: DeckBagPlan;
  notes: string[];
  reason?: string;
}

export interface DeckWin {
  kind: "GEAR_HELD_BY_ALT" | "GEAR_IN_OWN_BAGS" | "CRAFTED_UPGRADE" | "TRAINER_AVAILABLE" | "LEARNABLE_RECIPE";
  title: string;
  detail?: string;
  holder?: { identityKey: string; name: string; realm: string };
  evidence: DeckEvidence;
  confidence?: string;
}

export interface DeckWinSection {
  state: DeckEvidence;
  items: DeckWin[];
  reason?: string;
  freshness?: Freshness;
}

export interface DeckWaiting {
  gear: DeckWinSection;
  crafted: DeckWinSection;
  trainer: DeckWinSection;
  recipes: DeckWinSection;
}

export interface DeckPulseItem {
  identityKey: string;
  characterName: string;
  realm: string;
  observedAt?: number;
  freshness: Freshness;
  summary: string[];
  evidence: "DERIVED";
}

export interface CommandDeckPayload {
  version: VersionOrUnknown;
  generatedAt: number;
  state: "OK" | "EMPTY";
  selection: {
    mode: "AUTO_FOLLOW" | "PINNED";
    requestedIdentityKey?: string;
    pinMatched: boolean;
    note?: string;
  };
  roster: DeckRosterEntry[];
  active?: DeckPilot;
  session?: DeckSessionDelta;
  errand?: DeckErrand;
  waiting?: DeckWaiting;
  pulse: DeckPulseItem[];
  reason?: string;
}

type AnyRow = Record<string, any>;

function observedAtOf(snapshot: StoredSnapshot): number {
  return snapshotObservedAt(snapshot.generatedAt, snapshot.importedAt);
}

function itemIdOf(item: AnyRow | undefined): number | undefined {
  if (!item) return undefined;
  for (const candidate of [item.itemID, item.itemId]) if (typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate > 0) return candidate;
  const base = baseItemId(typeof item.itemRef === "string" ? item.itemRef : undefined);
  const parsed = base !== undefined && /^\d+$/.test(base) ? Number(base) : undefined;
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function sectionEvidence(state: SectionState | string | undefined): DeckEvidence {
  return state === "OBSERVED" ? "OBSERVED" : state === "LAST_SEEN" ? "LAST_SEEN" : "UNKNOWN";
}

function questLabel(row: AnyRow): DeckNamedChange {
  return { name: typeof row.title === "string" ? row.title : row.questID !== undefined ? `Quest ${row.questID}` : "Untitled quest", ...(row.questID !== undefined ? { detail: `#${row.questID}` } : {}) };
}

function questKey(row: AnyRow): string {
  return row.questID !== undefined ? `id:${row.questID}` : `title:${String(row.title ?? "").toLocaleLowerCase()}`;
}

export function buildCommandDeck(store: SnapshotReadStore, query: { version: VersionOrUnknown; identityKey?: string }, now: number = Math.floor(Date.now() / 1000)): CommandDeckPayload {
  const readModel = new DashboardReadModel(store, () => now);
  const version = query.version;
  const characters = readModel.listCharacters({ version });
  const facts = store.buildAccountFacts(version, now);
  const factByKey = new Map(facts.characters.map((fact) => [fact.identityKey, fact]));

  const roster: DeckRosterEntry[] = characters.map((character) => {
    const fact = factByKey.get(character.identityKey);
    const lastObservedAt = fact?.lastObservedAt ?? character.latestGeneratedAt ?? character.latestImportedAt;
    return {
      identityKey: character.identityKey,
      name: character.name,
      displayName: characterDisplayName(character),
      realm: character.realm,
      ...(character.class ? { class: character.class } : {}),
      ...(character.latestLevel !== undefined ? { level: character.latestLevel } : {}),
      ...(lastObservedAt !== undefined ? { lastObservedAt } : {}),
      freshness: fact?.freshness ?? classifyFreshness(lastObservedAt, now),
    };
  }).sort((a, b) => (b.lastObservedAt ?? -1) - (a.lastObservedAt ?? -1) || a.displayName.localeCompare(b.displayName) || a.identityKey.localeCompare(b.identityKey));

  const pulse = buildPulse(facts.recentChanges, factByKey, now);

  if (characters.length === 0) {
    return {
      version, generatedAt: now, state: "EMPTY",
      selection: { mode: query.identityKey ? "PINNED" : "AUTO_FOLLOW", ...(query.identityKey ? { requestedIdentityKey: query.identityKey } : {}), pinMatched: false },
      roster, pulse, reason: "No characters have been imported for this version yet.",
    };
  }

  const pinned = query.identityKey ? characters.find((character) => character.identityKey === query.identityKey) : undefined;
  const newest = roster[0]!;
  const activeSummary = pinned ?? characters.find((character) => character.identityKey === newest.identityKey)!;
  const selection: CommandDeckPayload["selection"] = {
    mode: query.identityKey ? "PINNED" : "AUTO_FOLLOW",
    ...(query.identityKey ? { requestedIdentityKey: query.identityKey } : {}),
    pinMatched: !!pinned,
    ...(!pinned && query.identityKey ? { note: "The pinned character is not in this version; following the most recently observed character instead." } : {}),
  };

  const active = buildPilot(store, activeSummary, factByKey.get(activeSummary.identityKey), now);
  const session = buildSession(store, readModel, version, activeSummary, now);
  const errand = buildErrand(readModel, version, activeSummary, factByKey.get(activeSummary.identityKey), characters, now);
  const waiting = buildWaiting(readModel, version, activeSummary);

  return { version, generatedAt: now, state: "OK", selection, roster, active, session, errand, waiting, pulse };
}

function buildPilot(store: SnapshotReadStore, character: StoredCharacterSummary, fact: ReturnType<SnapshotReadStore["buildAccountFacts"]>["characters"][number] | undefined, now: number): DeckPilot {
  const latest = store.listSnapshots(character.identityKey)[0];
  const location = latest?.parsed.location;
  const bagsState: SectionState = fact?.bagsStatus ?? latest?.parsed.bags.status.state ?? "UNKNOWN";
  const bagsKnown = bagsState !== "UNKNOWN" && fact?.bagsFreeSlots !== undefined && fact?.bagsTotalSlots !== undefined;
  const threshold = bagsKnown ? Math.max(8, Math.ceil(fact!.bagsTotalSlots! * 0.1)) : undefined;
  const goldKnown = fact?.goldCopper !== undefined;
  const characterState: SectionState = latest?.parsed.character.status.state ?? "UNKNOWN";
  const lastObservedAt = fact?.lastObservedAt ?? (latest ? observedAtOf(latest) : undefined);
  return {
    identityKey: character.identityKey,
    name: character.name,
    displayName: characterDisplayName(character),
    ...(character.surname ? { surname: character.surname } : {}),
    realm: character.realm,
    ...(character.faction ? { faction: character.faction } : {}),
    ...(character.class ? { class: character.class } : {}),
    ...(fact?.level !== undefined ? { level: fact.level } : character.latestLevel !== undefined ? { level: character.latestLevel } : {}),
    location: {
      state: location?.status.state ?? "UNKNOWN",
      ...(location && location.status.state !== "UNKNOWN" && location.zone ? { zone: location.zone } : {}),
      ...(location && location.status.state !== "UNKNOWN" && location.subzone ? { subzone: location.subzone } : {}),
    },
    gold: goldKnown
      ? { state: characterState === "LAST_SEEN" ? "LAST_SEEN" : "OBSERVED", value: fact!.goldCopper }
      : { state: "UNKNOWN", reason: "Gold was not observed on this character's latest snapshot." },
    bags: {
      state: bagsState,
      ...(bagsKnown ? { freeSlots: fact!.bagsFreeSlots, totalSlots: fact!.bagsTotalSlots, pressureThreshold: threshold } : {}),
      pressure: !bagsKnown ? "UNKNOWN" : bagSpaceIsTight(fact!.bagsFreeSlots, fact!.bagsTotalSlots) ? "TIGHT" : "OK",
    },
    ...(lastObservedAt !== undefined ? { lastObservedAt } : {}),
    freshness: fact?.freshness ?? classifyFreshness(lastObservedAt, now),
    ...(latest ? { snapshotId: latest.id } : {}),
    snapshotCount: character.snapshotCount,
  };
}

function buildSession(store: SnapshotReadStore, readModel: DashboardReadModel, version: VersionOrUnknown, character: StoredCharacterSummary, now: number): DeckSessionDelta {
  const snapshots = store.listSnapshots(character.identityKey); // newest first
  const latest = snapshots[0];
  if (!latest) return { evidence: "UNKNOWN", state: "NO_SNAPSHOT", reason: "No stored snapshots exist for this character." };
  if (snapshots.length < 2) {
    return { evidence: "UNKNOWN", state: "SINGLE_SNAPSHOT", to: { snapshotId: latest.id, observedAt: observedAtOf(latest) }, reason: "Only one snapshot exists for this character; a session change needs at least two." };
  }
  const latestAt = observedAtOf(latest);
  const inSession = snapshots.filter((snapshot) => latestAt - observedAtOf(snapshot) <= SESSION_WINDOW_SECONDS);
  let baseline: StoredSnapshot;
  let baselineKind: "SESSION_START" | "PREVIOUS_SNAPSHOT";
  if (inSession.length >= 2) {
    baseline = inSession[inSession.length - 1]!;
    baselineKind = "SESSION_START";
  } else {
    baseline = snapshots[1]!;
    baselineKind = "PREVIOUS_SNAPSHOT";
  }

  const query = { ...characterReadQuery(version, character), fromSnapshotId: baseline.id, toSnapshotId: latest.id };
  const changes = readModel.getCharacterChanges(query);
  const data = changes.status === "FOUND" ? changes.value.data : undefined;
  const c = data?.changes;

  const result: DeckSessionDelta = {
    evidence: "DERIVED",
    state: "COMPARED",
    baseline: baselineKind,
    from: { snapshotId: baseline.id, observedAt: observedAtOf(baseline) },
    to: { snapshotId: latest.id, observedAt: latestAt },
    snapshotsInSession: inSession.length,
    elapsedSeconds: Math.max(0, latestAt - observedAtOf(baseline)),
  };
  if (!c) {
    result.reason = data?.reason ?? "The character changes comparison was unavailable.";
    return result;
  }
  result.level = c.progression.level;
  result.xp = c.progression.xp;
  result.location = c.progression.location;
  result.goldCopper = c.economy.goldCopper;
  result.playedSeconds = c.economy.playedSeconds;
  result.bagFreeSlots = c.bags.freeSlots;
  const bagComparable = c.bags.state === "COMPARED" || c.bags.state === "PARTIAL";
  result.bagItems = bagComparable
    ? { state: c.bags.state, items: c.bags.itemChanges.items.slice(0, 12) }
    : { state: c.bags.state, ...(c.bags.reason ? { reason: c.bags.reason } : {}) };
  result.newItems = bagComparable
    ? { state: c.bags.state, items: c.bags.itemChanges.items.filter((item) => item.deltaQty > 0).slice(0, 12) }
    : { state: c.bags.state, ...(c.bags.reason ? { reason: c.bags.reason } : {}) };

  result.newSpells = compareSpells(baseline, latest);
  result.quests = compareQuests(readModel, version, character, baseline.id, latest.id);
  return result;
}

function compareSpells(from: StoredSnapshot, to: StoredSnapshot): DeckListDelta<DeckNamedChange> {
  const a = from.parsed.spells;
  const b = to.parsed.spells;
  if (a.status.state !== "OBSERVED" || b.status.state !== "OBSERVED") {
    return { state: a.status.state === "LAST_SEEN" || b.status.state === "LAST_SEEN" ? "LAST_SEEN" : "UNKNOWN", reason: "Spell lists must be OBSERVED on both snapshots before newly learned spells are inferred." };
  }
  if (a.status.completeness?.toLowerCase() !== "complete" || b.status.completeness?.toLowerCase() !== "complete") {
    return { state: "NOT_COMPARABLE", reason: "Both spell lists must report complete coverage before newly learned spells are inferred." };
  }
  const key = (spell: { spellID?: string; name?: string; rank?: string }) => spell.spellID ? `id:${spell.spellID}` : `name:${spell.name ?? "?"}|${spell.rank ?? ""}`;
  const before = new Set(a.entries.map(key));
  const items = b.entries.filter((spell) => !before.has(key(spell))).map((spell) => ({ name: spell.name ?? `Spell ${spell.spellID ?? "?"}`, ...(spell.rank ? { detail: spell.rank } : {}) }));
  return { state: "COMPARED", items: items.slice(0, 12) };
}

function compareQuests(readModel: DashboardReadModel, version: VersionOrUnknown, character: StoredCharacterSummary, fromId: number, toId: number): DeckQuestDelta {
  if (version !== "forever" && version !== "classic-era" && version !== "tbc-anniversary") {
    return { state: "UNKNOWN", reason: "Quest observations are not captured for this version." };
  }
  const base = characterReadQuery(version, character);
  const before = readModel.getCharacterQuests({ ...base, snapshotId: fromId });
  const after = readModel.getCharacterQuests({ ...base, snapshotId: toId });
  const a = before.status === "FOUND" ? before.value.data : undefined;
  const b = after.status === "FOUND" ? after.value.data : undefined;
  const result: DeckQuestDelta = { state: "UNKNOWN" };
  const reasons: string[] = [];
  if (a && b && a.activeState === "OBSERVED" && b.activeState === "OBSERVED" && a.active && b.active) {
    const beforeKeys = new Map(a.active.filter((row) => row.rowEvidence === "OBSERVED").map((row) => [questKey(row as AnyRow), row as AnyRow]));
    const afterKeys = new Map(b.active.filter((row) => row.rowEvidence === "OBSERVED").map((row) => [questKey(row as AnyRow), row as AnyRow]));
    result.state = "COMPARED";
    result.activeFrom = beforeKeys.size;
    result.activeTo = afterKeys.size;
    result.leftActiveLog = [...beforeKeys].filter(([key]) => !afterKeys.has(key)).map(([, row]) => questLabel(row));
    result.newActive = [...afterKeys].filter(([key]) => !beforeKeys.has(key)).map(([, row]) => questLabel(row));
  } else {
    reasons.push("The active quest log is not OBSERVED on both snapshots.");
  }
  const completedA = a?.completedHistory;
  const completedB = b?.completedHistory;
  if (completedA?.state === "OBSERVED" && completedB?.state === "OBSERVED" && completedA.questIDs && completedB.questIDs) {
    const beforeIds = new Set(completedA.questIDs);
    result.state = "COMPARED";
    result.completedHistoryFrom = completedA.questIDs.length;
    result.completedHistoryTo = completedB.questIDs.length;
    result.newlyCompleted = completedB.questIDs.filter((id) => !beforeIds.has(id));
  } else {
    reasons.push("Completed-quest history is not OBSERVED on both snapshots; turn-ins are not inferred.");
  }
  if (reasons.length) result.reason = reasons.join(" ");
  return result;
}

function mailNameFor(characters: readonly StoredCharacterSummary[], identityKey: string | undefined, fallback: string | undefined): string | undefined {
  const match = identityKey ? characters.find((character) => character.identityKey === identityKey) : undefined;
  return match?.surname?.trim() || match?.name || fallback;
}

function buildErrand(readModel: DashboardReadModel, version: VersionOrUnknown, character: StoredCharacterSummary, fact: ReturnType<SnapshotReadStore["buildAccountFacts"]>["characters"][number] | undefined, roster: readonly StoredCharacterSummary[], now: number): DeckErrand {
  const attention = fact ? buildNeedsAttention([{
    identityKey: fact.identityKey, name: fact.name, realm: fact.realm, lastObservedAt: fact.lastObservedAt, freshness: fact.freshness,
    bankStatus: fact.bankStatus, bankObservedAt: fact.bankObservedAt, professionsObservationStatus: fact.professionsObservationStatus,
    bagsStatus: fact.bagsStatus, bagsFreeSlots: fact.bagsFreeSlots, bagsTotalSlots: fact.bagsTotalSlots,
  }], now)[0]?.reasons ?? [] : [];

  const query = characterReadQuery(version, character);
  let data: AnyRow | undefined;
  let provenanceState: string | undefined;
  let provenanceReason: string | undefined;
  let source: DeckErrand["source"] = "NEEDS_ATTENTION_ONLY";
  if (version === "forever") {
    const plan = readModel.getForeverMailPlan(query) as AnyRow;
    if (plan.status === "FOUND") { data = plan.value?.data; provenanceState = plan.value?.provenance?.state; provenanceReason = plan.value?.provenance?.reason; }
    source = "FOREVER_MAIL_PLAN";
  } else if (version === "classic-era") {
    const plan = readModel.getClassicEraMailPlan(query) as AnyRow;
    if (plan.status === "FOUND") { data = plan.value?.data; provenanceState = plan.value?.provenance?.state; provenanceReason = plan.value?.provenance?.reason; }
    source = "CLASSIC_ERA_MAIL_PLAN";
  }

  if (!data) {
    return {
      state: "UNKNOWN", source, actions: [], counts: { vendor: 0, mail: 0, pouch: 0, gearMail: 0, undetermined: 0, keep: 0 }, undetermined: [], attention,
      bagPlan: { state: "NOT_APPLICABLE", lineCount: 0, omitted: [] },
      notes: [],
      reason: provenanceReason ?? (source === "NEEDS_ATTENTION_ONLY" ? "Mail and vendor errand routing exists for Forever and Classic Era only; this version shows attention flags and bag pressure only." : "No mail plan is available for this character."),
    };
  }

  const actions: DeckErrandAction[] = [];
  const undetermined: Array<{ name?: string; reason?: string }> = [];
  let keep = 0;
  const push = (kind: DeckErrandKind, action: AnyRow, recipient?: AnyRow) => {
    const item: AnyRow = action.item ?? action;
    const itemId = itemIdOf(item);
    const quantity = typeof item.quantity === "number" ? item.quantity : typeof item.qty === "number" ? item.qty : undefined;
    const mailName = recipient ? mailNameFor(roster, recipient.identityKey, recipient.name) : undefined;
    actions.push({
      kind,
      ...(typeof action.disposition === "string" ? { disposition: action.disposition } : typeof action.action === "string" ? { disposition: action.action } : {}),
      ...(typeof item.name === "string" ? { name: item.name } : {}),
      ...(itemId !== undefined ? { itemId } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(recipient ? { recipient: { ...(recipient.identityKey ? { identityKey: recipient.identityKey } : {}), ...(recipient.name ? { name: recipient.name } : {}), ...(recipient.realm ? { realm: recipient.realm } : {}), ...(mailName ? { mailName } : {}) } } : {}),
      ...(typeof action.reason === "string" ? { reason: action.reason } : {}),
    });
  };

  if (source === "FOREVER_MAIL_PLAN") {
    for (const step of (data.steps ?? []) as Array<{ kind: string; action: AnyRow }>) {
      const action = step.action ?? {};
      if (step.kind === "GEAR_MAIL") push("GEAR_MAIL", action, action.recipient);
      else if (step.kind === "POUCH_MAIL") push("POUCH", action, action.recipient);
      else if (step.kind === "MATERIAL_MAIL") push("MAIL", action, action.disposition === "MAIL_TO_AUCTION_CHARACTER" ? action.auctionCharacter : action.recipient);
      else if (step.kind === "SALE" || step.kind === "VENDOR") push("VENDOR", action);
      else if (step.kind === "KEEP") {
        if (action.disposition === "UNDETERMINED") undetermined.push({ ...(action.item?.name ? { name: action.item.name } : {}), ...(action.reason ? { reason: action.reason } : {}) });
        else keep += 1;
      }
    }
    for (const row of (data.noRecipient ?? []) as AnyRow[]) undetermined.push({ ...(row.item?.name ? { name: row.item.name } : {}), ...(row.reason ? { reason: row.reason } : {}) });
  } else {
    for (const step of (data.steps ?? []) as Array<{ kind: string; action: AnyRow }>) {
      const action = step.action ?? {};
      const decision = String(action.action ?? action.disposition ?? step.kind);
      if (step.kind === "KEEP" || decision === "KEEP") { keep += 1; continue; }
      if (decision === "UNDETERMINED") { undetermined.push({ ...(action.name ? { name: action.name } : {}), ...(action.reason ? { reason: action.reason } : {}) }); continue; }
      if (step.kind === "GEAR_MAIL") push("GEAR_MAIL", action, action.recipient);
      else if (step.kind === "MATERIAL_MAIL" || step.kind === "POUCH_MAIL" || decision.startsWith("MAIL")) push(step.kind === "POUCH_MAIL" ? "POUCH" : "MAIL", action, action.recipient ?? action.auctionCharacter ?? action.mainCharacter);
      else if (decision === "VENDOR" || step.kind === "SALE" || step.kind === "VENDOR") push("VENDOR", action);
      else undetermined.push({ ...(action.name ? { name: action.name } : {}), reason: `Unrecognized Classic Era plan action ${decision}.` });
    }
  }

  const counts = {
    vendor: actions.filter((a) => a.kind === "VENDOR").length,
    mail: actions.filter((a) => a.kind === "MAIL").length,
    pouch: actions.filter((a) => a.kind === "POUCH").length,
    gearMail: actions.filter((a) => a.kind === "GEAR_MAIL").length,
    undetermined: undetermined.length,
    keep,
  };

  const bagPlan = source === "FOREVER_MAIL_PLAN" ? buildBagPlan(actions) : { state: "NOT_APPLICABLE" as const, lineCount: 0, omitted: [], };
  const notes = Array.isArray(data.notes) ? data.notes.filter((note: unknown) => typeof note === "string") : [];
  if (Array.isArray(data.coverageWarnings)) notes.push(...data.coverageWarnings);
  return {
    state: provenanceState === "DERIVED" ? "DERIVED" : provenanceState === "LAST_SEEN" ? "LAST_SEEN" : provenanceState === "OBSERVED" ? "OBSERVED" : "UNKNOWN",
    source,
    ...(typeof data.ruleset === "string" ? { ruleset: data.ruleset } : {}),
    ...(typeof data.buildVerification === "string" ? { buildVerification: data.buildVerification } : {}),
    actions, counts, undetermined: undetermined.slice(0, 20), attention, bagPlan, notes,
    ...(provenanceReason ? { reason: provenanceReason } : {}),
  };
}

/** Renders the Forever errand as a BAGPLAN_V1 block (header, SELL / MAIL lines, surname recipients). */
export function buildBagPlan(actions: readonly DeckErrandAction[]): DeckBagPlan {
  const lines: string[] = [];
  const omitted: Array<{ name?: string; reason: string }> = [];
  const sell = actions.filter((action) => action.kind === "VENDOR");
  const mail = actions.filter((action) => action.kind !== "VENDOR");
  for (const action of sell) {
    if (action.itemId === undefined) { omitted.push({ ...(action.name ? { name: action.name } : {}), reason: "Item ID is UNKNOWN; BagPlan needs a numeric item ID." }); continue; }
    if (action.quantity === undefined || action.quantity <= 0) { omitted.push({ ...(action.name ? { name: action.name } : {}), reason: "Quantity is UNKNOWN; no SELL line was emitted." }); continue; }
    lines.push(`SELL ${action.itemId} ${action.quantity}${action.name ? ` -- ${action.name}` : ""}`);
  }
  const byRecipient = new Map<string, DeckErrandAction[]>();
  for (const action of mail) {
    const recipient = action.recipient?.mailName;
    if (!recipient) { omitted.push({ ...(action.name ? { name: action.name } : {}), reason: "Mail recipient is UNKNOWN." }); continue; }
    byRecipient.set(recipient, [...(byRecipient.get(recipient) ?? []), action]);
  }
  for (const [recipient, rows] of byRecipient) {
    for (const action of rows) {
      if (action.itemId === undefined) { omitted.push({ ...(action.name ? { name: action.name } : {}), reason: "Item ID is UNKNOWN; BagPlan needs a numeric item ID." }); continue; }
      if (action.quantity === undefined || action.quantity <= 0) { omitted.push({ ...(action.name ? { name: action.name } : {}), reason: "Quantity is UNKNOWN; no MAIL line was emitted." }); continue; }
      lines.push(`MAIL ${action.itemId} ${action.quantity} ${recipient}${action.name ? ` -- ${action.name}` : ""}`);
    }
  }
  if (lines.length === 0) return { state: "NONE", lineCount: 0, omitted };
  return { state: omitted.length ? "PARTIAL" : "AVAILABLE", text: ["BAGPLAN_V1", ...lines].join("\n"), lineCount: lines.length, omitted };
}

function buildWaiting(readModel: DashboardReadModel, version: VersionOrUnknown, character: StoredCharacterSummary): DeckWaiting {
  const query = characterReadQuery(version, character);
  const notForever = (what: string): DeckWinSection => ({ state: "UNKNOWN", items: [], reason: `${what} is evaluated for Forever only.` });

  let gear: DeckWinSection;
  let crafted: DeckWinSection;
  if (version !== "forever") {
    gear = notForever("Cross-character gear allocation");
    crafted = notForever("Crafted upgrade assessment");
  } else {
    const allocation = readModel.getForeverGearAllocation(query) as AnyRow;
    const data = allocation.status === "FOUND" ? allocation.value?.data : undefined;
    if (!data) {
      gear = { state: "UNKNOWN", items: [], reason: allocation.value?.provenance?.reason ?? "Forever gear allocation is unavailable for this character." };
    } else {
      const items: DeckWin[] = [];
      const seen = new Set<string>();
      for (const row of (data.allocationPlan ?? []) as AnyRow[]) {
        if (row.recipient?.identityKey !== character.identityKey) continue;
        const own = row.source?.identityKey === character.identityKey;
        const wanted = own ? row.disposition === "EQUIP_CANDIDATE" : row.disposition === "POSSIBLE_OTHER_CHARACTER";
        if (!wanted) continue;
        const key = `${row.source?.identityKey}|${row.item?.itemRef ?? row.item?.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          kind: own ? "GEAR_IN_OWN_BAGS" : "GEAR_HELD_BY_ALT",
          title: row.item?.name ?? row.item?.itemRef ?? "Unknown item",
          detail: row.evidence?.reasons?.[0],
          ...(!own && row.source ? { holder: { identityKey: row.source.identityKey, name: characterDisplayName(row.source), realm: row.source.realm } } : {}),
          evidence: row.evidence?.provenance === "DERIVED" ? "DERIVED" : row.source?.provenance === "LAST_SEEN" ? "LAST_SEEN" : row.evidence?.provenance === "HYPOTHESIS" ? "DERIVED" : "UNKNOWN",
          ...(row.evidence?.confidence ? { confidence: row.evidence.confidence } : {}),
        });
      }
      gear = {
        state: "DERIVED",
        items: items.slice(0, 10),
        reason: items.length ? "Review candidates from the Forever gear screen; eligibility, upgrade and transfer access are not confirmed." : data.reason,
      };
    }

    const assessment = readModel.getForeverCraftedUpgradeAssessment(query) as AnyRow;
    const cdata = assessment.status === "FOUND" ? assessment.value?.data : undefined;
    if (!cdata) {
      crafted = { state: "UNKNOWN", items: [], reason: assessment.value?.provenance?.reason ?? "Crafted upgrade assessment is unavailable." };
    } else {
      const items: DeckWin[] = ((cdata.candidates ?? []) as AnyRow[])
        .filter((candidate) => candidate.upgradeConclusion?.state === "POSSIBLE_RECORDED_STAT_UPGRADE")
        .map((candidate) => ({
          kind: "CRAFTED_UPGRADE" as const,
          title: candidate.recipe?.name ?? `Recipe ${candidate.recipe?.recipeID}`,
          detail: `${candidate.upgradeConclusion?.reason ?? ""}${candidate.crafting?.state ? ` Crafting: ${candidate.crafting.state}.` : ""}`.trim(),
          evidence: candidate.recipe?.evidence === "LAST_SEEN" ? "LAST_SEEN" as const : "DERIVED" as const,
        }));
      crafted = {
        state: "DERIVED",
        items,
        reason: items.length ? "Possible recorded-stat upgrades from learned recipes; craftability is not proven." : `${cdata.recipeCoverage?.reason ?? "No learned recipe shows a recorded-stat upgrade."} Recipe evidence: ${cdata.recipeEvidence?.state ?? "UNKNOWN"}.`,
      };
    }
  }

  const trainerRead = readModel.getCharacterTrainer({ ...query, limit: 500 }) as AnyRow;
  const tdata = trainerRead.status === "FOUND" ? trainerRead.value?.data : undefined;
  let trainer: DeckWinSection;
  if (!tdata || tdata.sectionState === "UNKNOWN") {
    trainer = { state: "UNKNOWN", items: [], reason: tdata?.reason ?? "No trainer visit has been observed for this character." };
  } else {
    const state = sectionEvidence(tdata.sectionState);
    const items: DeckWin[] = [];
    const byCategory = new Map<string, AnyRow[]>();
    for (const service of (tdata.services ?? []) as AnyRow[]) byCategory.set(service.category, [...(byCategory.get(service.category) ?? []), service]);
    for (const category of (tdata.categories ?? []) as AnyRow[]) {
      const services = byCategory.get(category.category) ?? [];
      const summary = summarizeTrainerCategory({ category: category.category, services } as never);
      for (const ability of summary.available) {
        items.push({ kind: "TRAINER_AVAILABLE", title: [ability.ability, ability.rank].filter(Boolean).join(" ") || "Trainer service", detail: `${category.category} trainer${ability.costCopper !== undefined ? `; ${ability.costCopper} copper` : "; cost UNKNOWN"}`, evidence: sectionEvidence(category.state) === "UNKNOWN" ? state : sectionEvidence(category.state) });
      }
    }
    trainer = { state, items: items.slice(0, 12), ...(items.length ? {} : { reason: "No trainer service was observed as available at the last trainer visit." }) };
  }

  const bags = readModel.getCharacterBags({ ...query, limit: 500 }) as AnyRow;
  const bdata = bags.status === "FOUND" ? bags.value?.data : undefined;
  let recipes: DeckWinSection;
  if (!bdata || bags.value?.provenance?.state === "UNKNOWN") {
    recipes = { state: "UNKNOWN", items: [], reason: bags.value?.provenance?.reason ?? "Bags are not observed for this character." };
  } else {
    const items: DeckWin[] = ((bdata.items ?? []) as AnyRow[])
      .filter((item) => item.recipeLearning?.decision === "LEARN_RECIPE")
      .map((item) => ({ kind: "LEARNABLE_RECIPE" as const, title: item.name ?? "Recipe", detail: item.recipeLearning.reason, evidence: sectionEvidence(bags.value.provenance.state) }));
    recipes = { state: sectionEvidence(bags.value.provenance.state), items, ...(items.length ? {} : { reason: "No bag recipe is verified as learnable right now." }) };
  }

  return { gear, crafted, trainer, recipes };
}

function buildPulse(changes: ReturnType<SnapshotReadStore["buildAccountFacts"]>["recentChanges"], factByKey: Map<string, { realm: string }>, now: number): DeckPulseItem[] {
  return changes.slice(0, 10).map((change) => {
    const summary: string[] = [];
    if (change.levelChanged && change.fromLevel !== undefined && change.toLevel !== undefined) summary.push(`level ${change.fromLevel} → ${change.toLevel}`);
    if (change.goldDeltaCopper !== undefined && change.goldDeltaCopper !== 0) summary.push(`gold ${change.goldDeltaCopper > 0 ? "+" : "−"}${formatCopper(Math.abs(change.goldDeltaCopper))}`);
    if (change.locationChanged) summary.push("location changed");
    if (change.equipmentChanged) summary.push("equipment changed");
    if (change.inventoryChanged) summary.push(`inventory ${change.inventoryItemChanges?.length ?? ""} change${change.inventoryItemChanges?.length === 1 ? "" : "s"}`.replace("  ", " "));
    if (change.professionChanged) summary.push("professions changed");
    if (change.trainerUnlocked) summary.push("trainer unlock");
    const observedAt = change.observedAt ?? change.importedAt;
    return {
      identityKey: change.identityKey,
      characterName: change.characterName,
      realm: factByKey.get(change.identityKey)?.realm ?? "?",
      observedAt,
      freshness: classifyFreshness(observedAt, now),
      summary: summary.length ? summary : ["snapshot recorded"],
      evidence: "DERIVED",
    };
  });
}

function formatCopper(copper: number): string {
  const g = Math.floor(copper / 10000);
  const s = Math.floor((copper % 10000) / 100);
  const c = copper % 100;
  return [g ? `${g}g` : "", s ? `${s}s` : "", c || (!g && !s) ? `${c}c` : ""].filter(Boolean).join(" ");
}

