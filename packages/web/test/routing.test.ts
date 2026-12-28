import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultRoute, formatHash, parseHash, patchRoute, sameRoute } from "../src/routing.ts";

test("empty hash uses fallback version and overview", () => {
  const r = parseHash("", "retail");
  assert.equal(r.version, "retail");
  assert.equal(r.view, "overview");
  assert.equal(r.realm, null);
});

test("round-trips overview with realm", () => {
  const route = { ...defaultRoute("tbc-anniversary"), realm: "Cairne" };
  const again = parseHash(formatHash(route), "retail");
  assert.equal(again.version, "tbc-anniversary");
  assert.equal(again.view, "overview");
  assert.equal(again.realm, "Cairne");
  assert.ok(sameRoute(route, again));
});

test("character detail encodes identityKey and from", () => {
  const route = {
    ...defaultRoute("retail"),
    view: "detail" as const,
    identityKey: "retail::cairne::virek",
    from: "overview" as const,
  };
  const hash = formatHash(route);
  assert.match(hash, /\/c\/retail/);
  assert.match(hash, /from=overview/);
  const again = parseHash(hash, "classic-era");
  assert.equal(again.view, "detail");
  assert.equal(again.identityKey, "retail::cairne::virek");
  assert.equal(again.from, "overview");
});

test("snapshot segment is optional", () => {
  const hash = "#/retail/c/retail%3A%3Acairne%3A%3Avirek/snapshot/47";
  const r = parseHash(hash, "retail");
  assert.equal(r.snapshotId, 47);
  assert.equal(r.identityKey, "retail::cairne::virek");
  assert.equal(parseHash(formatHash(r), "retail").snapshotId, 47);
});

test("characters query filters survive round-trip", () => {
  const route = {
    ...defaultRoute("classic-era"),
    view: "characters" as const,
    realm: "Grobbulus",
    q: "tor",
    classFilter: "Warrior",
    age: "stale",
    sort: "name",
  };
  const again = parseHash(formatHash(route), "retail");
  assert.deepEqual(
    { q: again.q, classFilter: again.classFilter, age: again.age, sort: again.sort, realm: again.realm },
    { q: "tor", classFilter: "Warrior", age: "stale", sort: "name", realm: "Grobbulus" },
  );
});

test("patchRoute to shared forces retail", () => {
  const next = patchRoute(defaultRoute("forever"), { view: "shared" });
  assert.equal(next.version, "retail");
  assert.equal(next.view, "shared");
});

test("invalid path falls back to overview for the version", () => {
  const r = parseHash("#/forever/nope", "retail");
  assert.equal(r.version, "forever");
  assert.equal(r.view, "overview");
});
test("items storage and bound filters round-trip in the hash", () => {
  const route = {
    ...defaultRoute("retail"),
    view: "items" as const,
    q: "dust",
    storageFilter: "bags",
    boundFilter: "unbound",
  };
  const again = parseHash(formatHash(route), "retail");
  assert.equal(again.view, "items");
  assert.equal(again.q, "dust");
  assert.equal(again.storageFilter, "bags");
  assert.equal(again.boundFilter, "unbound");
});

test("round-trips professions with realm", () => {
  const route = { ...defaultRoute("classic-era"), view: "professions" as const, realm: "Grobbulus" };
  const again = parseHash(formatHash(route), "retail");
  assert.equal(again.version, "classic-era");
  assert.equal(again.view, "professions");
  assert.equal(again.realm, "Grobbulus");
  assert.ok(sameRoute(route, again));
});

test("detail from=professions survives round-trip", () => {
  const route = {
    ...defaultRoute("retail"),
    view: "detail" as const,
    identityKey: "retail::cairne::virek",
    from: "professions" as const,
  };
  const again = parseHash(formatHash(route), "retail");
  assert.equal(again.view, "detail");
  assert.equal(again.from, "professions");
});

test("ERP project workbench routes independently within each supported version", () => {
  for (const version of ["classic-era", "tbc-anniversary", "retail", "forever"] as const) {
    const route = { ...defaultRoute(version), view: "projects" as const };
    const again = parseHash(formatHash(route), "retail");
    assert.equal(again.version, version);
    assert.equal(again.view, "projects");
    assert.ok(sameRoute(route, again));
  }
});

test("command deck route round-trips with and without a pinned character", () => {
  const auto = parseHash("#/forever/deck", "retail");
  assert.equal(auto.view, "deck");
  assert.equal(auto.pinnedIdentityKey, undefined);
  assert.equal(formatHash(auto), "#/forever/deck");
  const pinned = parseHash("#/forever/deck?c=forever%3A%3Arealm%3A%3Ahallo%3A%3Aemberstone", "retail");
  assert.equal(pinned.pinnedIdentityKey, "forever::realm::hallo::emberstone");
  assert.ok(sameRoute(pinned, parseHash(formatHash(pinned), "retail")));
  const unpinned = patchRoute(pinned, { view: "deck", pinnedIdentityKey: undefined });
  assert.equal(unpinned.pinnedIdentityKey, undefined);
  const kept = patchRoute(pinned, { realm: "X" });
  assert.equal(kept.pinnedIdentityKey, "forever::realm::hallo::emberstone");
  const left = patchRoute(pinned, { view: "overview" });
  assert.equal(left.pinnedIdentityKey, undefined);
});
