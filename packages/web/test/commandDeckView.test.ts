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
