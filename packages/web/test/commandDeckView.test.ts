import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDeckDelta, sessionHeadline, shouldPoll } from "../src/commandDeckView.ts";

test("unknown or non-compared deltas never render as zero", () => {
  assert.equal(formatDeckDelta(undefined).tone, "unknown");
  assert.equal(formatDeckDelta({ state: "UNKNOWN" }).text, "unknown");
  assert.equal(formatDeckDelta({ state: "NOT_COMPARABLE" }).text, "not comparable");
  assert.equal(formatDeckDelta({ state: "COMPARED", delta: 0 }).text, "no change");
  assert.equal(formatDeckDelta({ state: "COMPARED", delta: 300 }, (v) => `${v}c`).text, "+300c");
  assert.equal(formatDeckDelta({ state: "COMPARED", delta: -2 }).tone, "down");
});

test("session headline distinguishes single snapshot from compared sessions", () => {
  assert.match(sessionHeadline({ evidence: "UNKNOWN", state: "SINGLE_SNAPSHOT" }), /Single snapshot/);
  assert.match(sessionHeadline({ evidence: "DERIVED", state: "COMPARED", baseline: "SESSION_START", snapshotsInSession: 3, elapsedSeconds: 7200 }), /session start \(3 snapshots within 4h\) · 2h 0m/);
  assert.match(sessionHeadline({ evidence: "DERIVED", state: "COMPARED", baseline: "PREVIOUS_SNAPSHOT" }), /previous snapshot/);
});

test("polling pauses while the document is hidden", () => {
  assert.equal(shouldPoll(false), true);
  assert.equal(shouldPoll(true), false);
});

import { bagGauge, classColor, coinParts, errandStopFor } from "../src/commandDeckView.ts";

test("coin parts split copper without inventing values", () => {
  assert.deepEqual(coinParts(1598), { gold: 0, silver: 15, copper: 98, negative: false });
  assert.deepEqual(coinParts(1234567), { gold: 123, silver: 45, copper: 67, negative: false });
  assert.equal(coinParts(-250).negative, true);
});

test("bag gauge is proportional and stays UNKNOWN when slots are unobserved", () => {
  const known = bagGauge({ freeSlots: 6, totalSlots: 38, pressure: "TIGHT", pressureThreshold: 8 });
  assert.equal(known.state, "KNOWN");
  assert.equal(known.used, 32);
  assert.equal(known.usedPercent, 84.2);
  const unknown = bagGauge({ pressure: "UNKNOWN" });
  assert.equal(unknown.state, "UNKNOWN");
  assert.equal(unknown.usedPercent, undefined);
  assert.equal(bagGauge(undefined).state, "UNKNOWN");
});

test("class colours and errand stops", () => {
  assert.equal(classColor("HUNTER"), "#abd473");
  assert.equal(classColor("Death Knight"), "#c41e3a");
  assert.equal(classColor(undefined), "#8b95a7");
  assert.equal(errandStopFor("VENDOR"), "VENDOR");
  assert.equal(errandStopFor("MAIL"), "MAILBOX");
  assert.equal(errandStopFor("POUCH"), "BAGS_GEAR");
  assert.equal(errandStopFor("GEAR_MAIL"), "BAGS_GEAR");
});
