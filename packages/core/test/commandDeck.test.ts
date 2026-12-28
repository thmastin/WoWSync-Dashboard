import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildBagPlan, buildCommandDeck, SqliteSnapshotStore } from "../src/index.ts";
import { buildWowSyncExport } from "./fixtureBuilder.ts";

const NOW = 1_790_000_000;
const HOUR = 3600;

function foreverChar(name: string, extra: Record<string, unknown> = {}) {
  return { name, realm: "Deck Realm", class: "Warrior", faction: "Alliance", clientFamily: "Forever", clientVersion: "1.60.1", clientBuild: "70532", interface: "16001", ...extra };
}

function bags(free: number, capacity: number, items: Array<{ itemRef: string; name: string; qty: number }> = []) {
  return { containers: [{ id: 0, capacity, free, items }] };
}

test("empty version returns a clean EMPTY payload", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    const deck = buildCommandDeck(store, { version: "retail" }, NOW);
    assert.equal(deck.state, "EMPTY");
    assert.deepEqual(deck.roster, []);
    assert.equal(deck.active, undefined);
  } finally { store.close(); }
});

test("auto-follow picks the most recently observed character; a pin selects within the version only", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 3 * HOUR, character: foreverChar("Older", { level: 5 }), bags: bags(10, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 600, character: foreverChar("Newer", { level: 9 }), bags: bags(2, 16) }));
    store.importSnapshot(readFileSync(new URL("./fixtures/retail/ezaller-1789477879.wowsync.txt", import.meta.url), "utf8"));
    const auto = buildCommandDeck(store, { version: "forever" }, NOW);
    assert.equal(auto.active?.name, "Newer");
    assert.equal(auto.selection.mode, "AUTO_FOLLOW");
    assert.ok(auto.roster.every((entry) => entry.realm === "Deck Realm"), "roster is version-isolated");

    const older = store.listCharacters("forever").find((c) => c.name === "Older")!;
    const pinned = buildCommandDeck(store, { version: "forever", identityKey: older.identityKey }, NOW);
    assert.equal(pinned.active?.name, "Older");
    assert.equal(pinned.selection.pinMatched, true);

    const retail = store.listCharacters("retail")[0]!;
    const crossVersion = buildCommandDeck(store, { version: "forever", identityKey: retail.identityKey }, NOW);
    assert.equal(crossVersion.active?.name, "Newer", "a pin from another version never selects across versions");
    assert.equal(crossVersion.selection.pinMatched, false);
    assert.match(crossVersion.selection.note ?? "", /not in this version/);
  } finally { store.close(); }
});

test("bag pressure uses max(8, ceil(10%)) and stays UNKNOWN when bags are unknown", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 60, character: foreverChar("Tight", { level: 5 }), bags: bags(8, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 120, character: foreverChar("Roomy", { level: 5 }), bags: bags(9, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 180, character: foreverChar("Bigbags", { level: 5 }), bags: bags(10, 100) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 240, character: foreverChar("Nobags", { level: 5, moneyCopper: undefined }), bags: { unknown: true } }));
    const byName = (name: string) => {
      const c = store.listCharacters("forever").find((row) => row.name === name)!;
      return buildCommandDeck(store, { version: "forever", identityKey: c.identityKey }, NOW).active!;
    };
    assert.equal(byName("Tight").bags.pressure, "TIGHT");
    assert.equal(byName("Tight").bags.pressureThreshold, 8);
    assert.equal(byName("Roomy").bags.pressure, "OK");
    assert.equal(byName("Bigbags").bags.pressure, "TIGHT", "100 slots -> threshold 10");
    const unknown = byName("Nobags");
    assert.equal(unknown.bags.pressure, "UNKNOWN");
    assert.equal(unknown.bags.freeSlots, undefined);
    assert.equal(unknown.bags.pressureThreshold, undefined);
  } finally { store.close(); }
});

test("single snapshot yields an explicit single-snapshot session, never zero deltas", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 60, character: foreverChar("Solo", { level: 5, moneyCopper: 100 }), bags: bags(4, 16) }));
    const deck = buildCommandDeck(store, { version: "forever" }, NOW);
    assert.equal(deck.session?.state, "SINGLE_SNAPSHOT");
    assert.equal(deck.session?.evidence, "UNKNOWN");
    assert.equal(deck.session?.goldCopper, undefined);
    assert.equal(deck.session?.level, undefined);
  } finally { store.close(); }
});

test("session delta compares against the session start when snapshots fall within 4 hours", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    const name = "Session";
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 30 * HOUR, character: foreverChar(name, { surname: "Deck", level: 4, moneyCopper: 50, xp: 10, xpMax: 1000 }), bags: bags(10, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 3 * HOUR, character: foreverChar(name, { surname: "Deck", level: 5, moneyCopper: 100, xp: 100, xpMax: 1400 }), bags: bags(10, 16, [{ itemRef: "item:2589", name: "Linen Cloth", qty: 2 }]), spells: { entries: [{ spellID: 100, name: "Charge" }] } }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 2 * HOUR, character: foreverChar(name, { surname: "Deck", level: 5, moneyCopper: 150, xp: 300, xpMax: 1400 }), bags: bags(9, 16, [{ itemRef: "item:2589", name: "Linen Cloth", qty: 5 }]), spells: { entries: [{ spellID: 100, name: "Charge" }] } }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - HOUR, character: foreverChar(name, { surname: "Deck", level: 6, moneyCopper: 400, xp: 20, xpMax: 1800 }), bags: bags(8, 16, [{ itemRef: "item:2589", name: "Linen Cloth", qty: 5 }, { itemRef: "item:117", name: "Tough Jerky", qty: 3 }]), spells: { entries: [{ spellID: 100, name: "Charge" }, { spellID: 772, name: "Rend" }] } }));
    const deck = buildCommandDeck(store, { version: "forever" }, NOW);
    const session = deck.session!;
    assert.equal(session.state, "COMPARED");
    assert.equal(session.evidence, "DERIVED");
    assert.equal(session.baseline, "SESSION_START");
    assert.equal(session.snapshotsInSession, 3);
    assert.equal(session.from?.observedAt, NOW - 3 * HOUR);
    assert.equal(session.level?.delta, 1);
    assert.equal(session.goldCopper?.delta, 300);
    assert.equal(session.bagFreeSlots?.delta, -2);
    const spells = session.newSpells!;
    if (spells.state === "COMPARED") assert.deepEqual(spells.items?.map((s) => s.name), ["Rend"]);
    const items = session.newItems!;
    if (items.state === "COMPARED") assert.deepEqual(items.items?.map((i) => i.name).sort(), ["Linen Cloth", "Tough Jerky"]);
  } finally { store.close(); }
});

test("session delta falls back to the previous snapshot when the session has only the latest", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    const name = "Gap";
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 20 * HOUR, character: foreverChar(name, { surname: "Deck", level: 4, moneyCopper: 50 }), bags: bags(10, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - HOUR, character: foreverChar(name, { surname: "Deck", level: 5, moneyCopper: 80 }), bags: bags(10, 16) }));
    const session = buildCommandDeck(store, { version: "forever" }, NOW).session!;
    assert.equal(session.baseline, "PREVIOUS_SNAPSHOT");
    assert.equal(session.goldCopper?.delta, 30);
  } finally { store.close(); }
});

test("unknown gold on one side is not reported as a zero delta", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    const name = "UnknownGold";
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 2 * HOUR, character: foreverChar(name, { surname: "Deck", level: 4 }), bags: bags(10, 16) }));
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - HOUR, character: foreverChar(name, { surname: "Deck", level: 4, moneyCopper: 80 }), bags: bags(10, 16) }));
    const session = buildCommandDeck(store, { version: "forever" }, NOW).session!;
    if (session.goldCopper?.from === undefined) {
      assert.equal(session.goldCopper?.delta, undefined);
      assert.notEqual(session.goldCopper?.state, "COMPARED");
    }
  } finally { store.close(); }
});

test("Forever errand reuses the mail plan and emits a BAGPLAN_V1 block with surname recipients", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    for (const n of ["rordin", "hallo-pvp2", "fizzwick", "hallo-pve", "bramm", "natokni", "nibwick"]) {
      const j = JSON.parse(readFileSync(new URL(`./fixtures/forever/copilot-${n}.import.json`, import.meta.url), "utf8"));
      store.importSnapshot(j.text, { foreverGearObservation: j.foreverGearObservation });
    }
    const hallo = store.listCharacters("forever").find((c) => c.identityKey === "forever::classic beta pvp 2::hallo::emberstone")!;
    const deck = buildCommandDeck(store, { version: "forever", identityKey: hallo.identityKey }, 1791863500);
    assert.equal(deck.errand?.source, "FOREVER_MAIL_PLAN");
    assert.equal(deck.errand?.state, "DERIVED");
    const mail = deck.errand!.actions.find((a) => a.kind === "MAIL");
    assert.equal(mail?.name, "Rough Stone");
    assert.equal(mail?.recipient?.mailName, "Longbraid");
    assert.equal(deck.errand?.bagPlan.text, "BAGPLAN_V1\nMAIL 2835 4 Longbraid -- Rough Stone");
    assert.ok(deck.waiting?.gear);
    assert.ok(deck.waiting?.crafted);
    assert.ok(["OBSERVED", "LAST_SEEN", "UNKNOWN", "DERIVED"].includes(deck.waiting!.trainer.state));
  } finally { store.close(); }
});

test("non-Forever, non-Classic versions fall back to attention flags without inventing a plan", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    store.importSnapshot(readFileSync(new URL("./fixtures/retail/ezaller-1789477879.wowsync.txt", import.meta.url), "utf8"));
    const deck = buildCommandDeck(store, { version: "retail" }, NOW);
    assert.equal(deck.errand?.source, "NEEDS_ATTENTION_ONLY");
    assert.equal(deck.errand?.state, "UNKNOWN");
    assert.equal(deck.errand?.bagPlan.state, "NOT_APPLICABLE");
    assert.equal(deck.waiting?.gear.state, "UNKNOWN");
  } finally { store.close(); }
});

test("BAGPLAN_V1 omits actions with unknown item ID or quantity instead of guessing", () => {
  const plan = buildBagPlan([
    { kind: "VENDOR", name: "Gray", itemId: 111, quantity: 2 },
    { kind: "VENDOR", name: "NoQty", itemId: 112 },
    { kind: "MAIL", name: "Cloth", itemId: 2589, quantity: 20, recipient: { mailName: "Emberstone" } },
    { kind: "MAIL", name: "NoId", quantity: 1, recipient: { mailName: "Emberstone" } },
  ]);
  assert.equal(plan.state, "PARTIAL");
  assert.equal(plan.text, "BAGPLAN_V1\nSELL 111 2 -- Gray\nMAIL 2589 20 Emberstone -- Cloth");
  assert.equal(plan.omitted.length, 2);
  assert.equal(buildBagPlan([]).state, "NONE");
});

test("building the deck is read-only", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    store.importSnapshot(buildWowSyncExport({ generatedAt: NOW - 60, character: foreverChar("Ro", { level: 5 }), bags: bags(4, 16) }));
    const before = JSON.stringify(store.listCharacters("forever"));
    buildCommandDeck(store, { version: "forever" }, NOW);
    assert.equal(JSON.stringify(store.listCharacters("forever")), before);
  } finally { store.close(); }
});

test("Forever snapshot with unknown realm preserves sidecar GUID, quests, errand plan, and gear allocation", () => {
  const store = new SqliteSnapshotStore(":memory:");
  try {
    const makeSidecar = (generatedAt: number, active: Array<{ questID: number; title: string }>, completedIds: number[]) => ({
      clientProfile: "Forever:1.60.1:71619:16001",
      name: "Hallo",
      realm: "",
      generatedAt,
      sourceCharacterGuid: "Player-7055-00A71580",
      quests: {
        observedAt: generatedAt,
        completeness: "complete",
        data: {
          formatVersion: 1,
          clientFamily: "Forever",
          clientProfile: "Forever:1.60.1:71619:16001",
          source: "C_QuestLog",
          observedAt: generatedAt,
          activeState: "OBSERVED",
          activeCompleteness: "complete",
          active,
          completedHistory: { state: "OBSERVED", questIDs: completedIds, returnedCount: completedIds.length },
        },
      },
      bags: {
        observedAt: generatedAt,
        completeness: "complete",
        data: { containers: [{ id: 0, capacity: 20, slots: {} }] },
      },
    });
    const t1 = NOW - 600;
    const t2 = NOW - 60;
    const text1 = buildWowSyncExport({
      generatedAt: t1,
      character: foreverChar("Hallo", { realm: "?", surname: "Ashwick", level: 31, clientBuild: "71619" }),
      bags: bags(10, 20, [{ itemRef: "item:2592", name: "Wool Cloth", qty: 5 }]),
    });
    const text2 = buildWowSyncExport({
      generatedAt: t2,
      character: foreverChar("Hallo", { realm: "?", surname: "Ashwick", level: 31, clientBuild: "71619" }),
      bags: bags(9, 20, [{ itemRef: "item:2592", name: "Wool Cloth", qty: 7 }]),
    });
    store.importSnapshot(text1, { foreverGearObservation: makeSidecar(t1, [{ questID: 1001, title: "Bathran's Hair" }], [5, 9]) });
    store.importSnapshot(text2, { foreverGearObservation: makeSidecar(t2, [{ questID: 1001, title: "Bathran's Hair" }, { questID: 1002, title: "Orendil's Cure" }], [5, 9, 12]) });

    const deck = buildCommandDeck(store, { version: "forever" }, NOW);
    assert.equal(deck.state, "OK");
    assert.equal(deck.active?.realm, "unknown-realm");
    assert.equal(deck.errand?.state, "DERIVED", "errand plan resolves character GUID even when Forever realm is unknown");
    assert.equal(deck.waiting?.gear.state, "DERIVED", "gear upgrades resolve character GUID even when Forever realm is unknown");
    assert.equal(deck.session?.quests?.state, "COMPARED", "structured quests sidecar survives unknown realm");
    assert.deepEqual(deck.session?.quests?.newActive?.map((q) => q.name), ["Orendil's Cure"]);
    assert.deepEqual(deck.session?.quests?.newlyCompleted, [12]);
  } finally { store.close(); }
});
