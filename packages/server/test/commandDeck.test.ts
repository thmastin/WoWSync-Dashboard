import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { SqliteSnapshotStore } from "@wowsync-dashboard/core";

import { createApp } from "../src/app.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../core/test/fixtures/forever/copilot-${name}.import.json`, import.meta.url), "utf8"));

async function withApp(run: (base: string, store: SqliteSnapshotStore) => Promise<void>) {
  const store = new SqliteSnapshotStore(":memory:");
  const server = await new Promise<http.Server>((resolve) => { const s = http.createServer(createApp(store, 0)); s.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await run(base, store); } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  }
}

async function get(base: string, path: string) {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() as any };
}

test("GET command-deck returns a clean EMPTY state for a version with no characters", async () => {
  await withApp(async (base) => {
    const res = await get(base, "/api/versions/forever/command-deck");
    assert.equal(res.status, 200);
    assert.equal(res.body.state, "EMPTY");
    assert.deepEqual(res.body.roster, []);
  });
});

test("GET command-deck auto-follows, honours a pin, stays version-isolated and read-only", async () => {
  await withApp(async (base, store) => {
    for (const name of ["rordin", "hallo-pvp2", "hallo-pve"]) {
      const f = fixture(name);
      store.importSnapshot(f.text, { foreverGearObservation: f.foreverGearObservation });
    }
    const before = JSON.stringify(store.listCharacters("forever"));
    const auto = await get(base, "/api/versions/forever/command-deck");
    assert.equal(auto.status, 200);
    assert.equal(auto.body.state, "OK");
    assert.equal(auto.body.selection.mode, "AUTO_FOLLOW");
    assert.equal(auto.body.active.identityKey, auto.body.roster[0].identityKey);
    assert.equal(auto.body.active.name, "Hallo");
    assert.equal(auto.body.active.realm, "Classic Beta PvE");

    const pinned = await get(base, "/api/versions/forever/command-deck?identityKey=" + encodeURIComponent("forever::classic beta pvp 2::rordin::longbraid"));
    assert.equal(pinned.body.active.name, "Rordin");
    assert.equal(pinned.body.selection.pinMatched, true);
    assert.equal(pinned.body.session.state, "SINGLE_SNAPSHOT");

    const retail = await get(base, "/api/versions/retail/command-deck?identityKey=" + encodeURIComponent("forever::classic beta pvp 2::rordin::longbraid"));
    assert.equal(retail.status, 200);
    assert.equal(retail.body.state, "EMPTY");

    assert.equal((await get(base, "/api/versions/nope/command-deck")).status, 400);
    assert.equal((await get(base, "/api/versions/forever/command-deck?identityKey=")).status, 400);
    assert.equal(JSON.stringify(store.listCharacters("forever")), before);
  });
});
