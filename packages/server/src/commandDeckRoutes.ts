import type { Express } from "express";
import { buildCommandDeck, WOW_VERSIONS, type SnapshotStore, type VersionOrUnknown } from "@wowsync-dashboard/core";

function isKnownVersion(v: string): v is VersionOrUnknown {
  return (WOW_VERSIONS as readonly string[]).includes(v) || v === "unknown-version";
}

/** Read-only Command Deck. Version-isolated; an empty version returns a clean EMPTY payload, never an error. */
export function registerCommandDeckRoutes(app: Express, store: SnapshotStore) {
  app.get("/api/versions/:version/command-deck", (req, res) => {
    const { version } = req.params;
    if (!isKnownVersion(version)) return res.status(400).json({ error: `Unknown version "${version}"` });
    const raw = req.query.identityKey;
    if (raw !== undefined && (typeof raw !== "string" || raw.length === 0 || raw.length > 256)) {
      return res.status(400).json({ error: 'Invalid "identityKey" query parameter: expected a non-empty string.' });
    }
    res.json(buildCommandDeck(store, { version, ...(typeof raw === "string" ? { identityKey: raw } : {}) }));
  });
}
