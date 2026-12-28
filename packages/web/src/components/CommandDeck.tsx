import { useCallback, useEffect, useRef, useState } from "react";
import type { CommandDeckPayload, DeckErrandAction, DeckWinSection } from "@wowsync-dashboard/core/commandDeck.ts";
import { fetchCommandDeck, describeApiError } from "../api.ts";
import { formatAgeSeconds, formatCopper } from "../format.ts";
import { DECK_POLL_MS, deckIsEmpty, evidenceLabel, formatDeckDelta, sessionHeadline, shouldPoll } from "../commandDeckView.ts";
import type { VersionOrUnknown } from "../types.ts";

interface Props {
  version: VersionOrUnknown;
  pinnedIdentityKey?: string;
  refreshTick: number;
  onPin: (identityKey: string | undefined) => void;
  onOpenCharacter: (identityKey: string) => void;
}

function Evidence({ state }: { state: string | undefined }) {
  const label = evidenceLabel(state);
  return <span className={`deck-evidence deck-evidence-${label.toLowerCase()}`}>{label}</span>;
}

function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function CommandDeck({ version, pinnedIdentityKey, refreshTick, onPin, onOpenCharacter }: Props) {
  const [payload, setPayload] = useState<CommandDeckPayload | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [copied, setCopied] = useState(false);
  const sequence = useRef(0);
  const shownKey = useRef<string>("");
  const now = useNowSeconds();
  const autoFollow = !pinnedIdentityKey;

  const key = `${version}|${pinnedIdentityKey ?? ""}`;
  useEffect(() => {
    if (shownKey.current !== key) {
      shownKey.current = key;
      setPayload(undefined);
    }
    const controller = new AbortController();
    const mine = ++sequence.current;
    setLoading(true);
    fetchCommandDeck(version, pinnedIdentityKey, controller.signal)
      .then((next) => {
        if (mine !== sequence.current) return;
        setPayload(next);
        setError(undefined);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || mine !== sequence.current) return;
        setError(describeApiError(err));
      })
      .finally(() => {
        if (mine === sequence.current) setLoading(false);
      });
    return () => controller.abort();
  }, [key, version, pinnedIdentityKey, refreshTick, tick]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (shouldPoll(document.hidden)) setTick((t) => t + 1);
    }, DECK_POLL_MS);
    const onVisible = () => {
      if (!document.hidden) setTick((t) => t + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const copyPlan = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }, []);

  const active = payload?.active;
  const syncedAt = active?.lastObservedAt;

  return (
    <section className="command-deck" aria-label="Command Deck">
      <div className="deck-topbar">
        <div className="deck-follow">
          <button
            type="button"
            className={autoFollow ? "deck-toggle on" : "deck-toggle"}
            aria-pressed={autoFollow}
            onClick={() => onPin(undefined)}
            title="Lock onto whichever character synced most recently"
          >
            Auto-follow {autoFollow ? "on" : "off"}
          </button>
          <label className="deck-picker">
            <span className="muted">Character</span>
            <select
              value={pinnedIdentityKey ?? ""}
              onChange={(e) => onPin(e.target.value || undefined)}
              aria-label="Pin a character"
            >
              <option value="">Auto-follow newest sync</option>
              {(payload?.roster ?? []).map((entry) => (
                <option key={entry.identityKey} value={entry.identityKey}>
                  {entry.displayName} · {entry.realm}{entry.level !== undefined ? ` · L${entry.level}` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="deck-sync">
          <span className={`deck-freshness deck-freshness-${active?.freshness ?? "unknown"}`}>
            {syncedAt !== undefined ? `Last synced ${formatAgeSeconds(now - syncedAt)}` : "Last synced: unknown"}
          </span>
          <button type="button" onClick={() => setTick((t) => t + 1)} disabled={loading}>
            {loading && payload ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {payload?.selection.note && <p className="deck-note">{payload.selection.note}</p>}
      {error && <p className="deck-error" role="alert">{error}{payload ? " Showing the last successful load." : ""}</p>}

      {!payload && !error && <p className="muted">Loading Command Deck…</p>}
      {payload && deckIsEmpty(payload) && (
        <div className="deck-card">
          <h2>No characters yet</h2>
          <p className="muted">{payload.reason ?? "Nothing has been imported for this version."}</p>
        </div>
      )}

      {payload && active && (
        <div className="deck-grid">
          <article className="deck-card deck-pilot">
            <header className="deck-card-head">
              <h2>Active Pilot</h2>
              <span className="muted">{payload.selection.mode === "PINNED" && payload.selection.pinMatched ? "Pinned" : "Auto-follow"}</span>
            </header>
            <div className="deck-pilot-name">{active.displayName}</div>
            <div className="muted">{[active.realm, active.faction, active.class, active.level !== undefined ? `Level ${active.level}` : "Level unknown"].filter(Boolean).join(" · ")}</div>
            <dl className="deck-stats">
              <div>
                <dt>Location</dt>
                <dd>
                  {active.location.state === "UNKNOWN" ? "Unknown" : [active.location.zone, active.location.subzone && active.location.subzone !== active.location.zone ? active.location.subzone : undefined].filter(Boolean).join(" · ") || "Unknown"}
                  {active.location.state === "LAST_SEEN" && <> <Evidence state="LAST_SEEN" /></>}
                </dd>
              </div>
              <div>
                <dt>Gold</dt>
                <dd>{active.gold.state === "UNKNOWN" || active.gold.value === undefined ? "Unknown" : formatCopper(active.gold.value)} <Evidence state={active.gold.state} /></dd>
              </div>
              <div>
                <dt>Bags</dt>
                <dd>
                  {active.bags.pressure === "UNKNOWN" || active.bags.freeSlots === undefined || active.bags.totalSlots === undefined
                    ? "Unknown"
                    : `${active.bags.freeSlots} free of ${active.bags.totalSlots}`}
                  {active.bags.pressure !== "UNKNOWN" && (
                    <span className={active.bags.pressure === "TIGHT" ? "deck-pill warn" : "deck-pill ok"}>
                      {active.bags.pressure === "TIGHT" ? `Tight (≤${active.bags.pressureThreshold})` : "OK"}
                    </span>
                  )}
                  {active.bags.pressure === "UNKNOWN" && <> <Evidence state="UNKNOWN" /></>}
                </dd>
              </div>
            </dl>
            <button type="button" className="deck-link" onClick={() => onOpenCharacter(active.identityKey)}>Open character detail →</button>
          </article>

          <SessionCard session={payload.session} />
          <ErrandCard errand={payload.errand} copied={copied} onCopy={copyPlan} />
          <WaitingCard waiting={payload.waiting} />

          <article className="deck-card deck-pulse">
            <header className="deck-card-head">
              <h2>Recent Account Pulse</h2>
              <Evidence state="DERIVED" />
            </header>
            {payload.pulse.length === 0 ? (
              <p className="muted">No recent changes recorded for this version.</p>
            ) : (
              <ul className="deck-list">
                {payload.pulse.map((item, index) => (
                  <li key={`${item.identityKey}-${item.observedAt ?? index}`}>
                    <button type="button" className="deck-link" onClick={() => onOpenCharacter(item.identityKey)}>{item.characterName}</button>
                    <span className="muted"> · {item.realm}</span>
                    <span> — {item.summary.join(", ")}</span>
                    <span className="muted"> · {item.observedAt !== undefined ? formatAgeSeconds(now - item.observedAt) : "time unknown"}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        </div>
      )}
    </section>
  );
}

function Delta({ label, change, money }: { label: string; change: { state: string; delta?: number } | undefined; money?: boolean }) {
  const formatted = formatDeckDelta(change, money ? (v) => formatCopper(v) : String);
  return (
    <div className="deck-delta">
      <span className="muted">{label}</span>
      <strong className={`deck-tone-${formatted.tone}`}>{formatted.text}</strong>
    </div>
  );
}

function SessionCard({ session }: { session: CommandDeckPayload["session"] }) {
  return (
    <article className="deck-card">
      <header className="deck-card-head">
        <h2>Session Delta</h2>
        <Evidence state={session?.evidence ?? "UNKNOWN"} />
      </header>
      <p className="deck-sub">{sessionHeadline(session)}</p>
      {session?.state === "COMPARED" ? (
        <>
          <div className="deck-deltas">
            <Delta label="Level" change={session.level} />
            <Delta label="XP" change={session.xp} />
            <Delta label="Gold" change={session.goldCopper} money />
            <Delta label="Free bag slots" change={session.bagFreeSlots} />
          </div>
          {(session.level?.delta ?? 0) > 0 && (session.xp?.delta ?? 0) < 0 && (
            <p className="muted deck-foot">XP dropped because the character levelled; the XP bar restarted.</p>
          )}
          {session.location && (
            <p className="deck-line">
              <span className="muted">Location: </span>
              {session.location.state !== "COMPARED" ? session.location.state.toLowerCase().replace(/_/g, " ")
                : session.location.changed ? `${session.location.fromZone ?? "?"} → ${session.location.toZone ?? "?"}` : "unchanged"}
            </p>
          )}
          <QuestLines quests={session.quests} />
          <ListLine label="New bag items" list={session.newItems} render={(item) => `${item.name ?? item.itemRef ?? "item"} +${item.deltaQty}`} />
          <ListLine label="New spells" list={session.newSpells} render={(item) => `${item.name}${item.detail ? ` (${item.detail})` : ""}`} />
          <p className="muted deck-foot">Compared snapshot #{session.from?.snapshotId} → #{session.to?.snapshotId}.</p>
        </>
      ) : (
        <p className="muted">{session?.reason ?? "No comparison available."}</p>
      )}
    </article>
  );
}

function QuestLines({ quests }: { quests: NonNullable<CommandDeckPayload["session"]>["quests"] }) {
  if (!quests) return null;
  return (
    <div className="deck-line">
      <span className="muted">Quests: </span>
      {quests.activeTo !== undefined && quests.activeFrom !== undefined
        ? `active ${quests.activeFrom} → ${quests.activeTo}`
        : "active log unknown"}
      {quests.newlyCompleted !== undefined && <>; turned in (completed history) {quests.newlyCompleted.length}</>}
      {quests.leftActiveLog && quests.leftActiveLog.length > 0 && <>; left log: {quests.leftActiveLog.map((q) => q.name).join(", ")}</>}
      {quests.newActive && quests.newActive.length > 0 && <>; newly active: {quests.newActive.map((q) => q.name).join(", ")}</>}
      {quests.reason && <span className="muted"> — {quests.reason}</span>}
    </div>
  );
}

function ListLine<T>({ label, list, render }: { label: string; list: { state: string; items?: T[]; reason?: string } | undefined; render: (item: T) => string }) {
  if (!list) return null;
  return (
    <div className="deck-line">
      <span className="muted">{label}: </span>
      {list.items === undefined ? <span>{list.state.toLowerCase().replace(/_/g, " ")}{list.reason ? ` — ${list.reason}` : ""}</span>
        : list.items.length === 0 ? "none" : list.items.map(render).join(", ")}
    </div>
  );
}

const KIND_LABEL: Record<DeckErrandAction["kind"], string> = { VENDOR: "Vendor", MAIL: "Mail", POUCH: "Spare bag", GEAR_MAIL: "Gear mail", UNDETERMINED: "Undetermined" };

function ErrandCard({ errand, copied, onCopy }: { errand: CommandDeckPayload["errand"]; copied: boolean; onCopy: (text: string) => void }) {
  const plan = errand?.bagPlan;
  return (
    <article className="deck-card">
      <header className="deck-card-head">
        <h2>Next Town / Errand Stop</h2>
        <Evidence state={errand?.state ?? "UNKNOWN"} />
      </header>
      {!errand || errand.state === "UNKNOWN" ? (
        <p className="muted">{errand?.reason ?? "No errand plan available."}</p>
      ) : errand.actions.length === 0 ? (
        <p className="muted">No vendor or mail actions from the current plan.</p>
      ) : (
        <ul className="deck-list">
          {errand.actions.map((action, index) => (
            <li key={index}>
              <span className={`deck-pill ${action.kind === "VENDOR" ? "warn" : "ok"}`}>{KIND_LABEL[action.kind]}</span>{" "}
              {action.quantity !== undefined ? `${action.quantity}× ` : ""}{action.name ?? (action.itemId !== undefined ? `item ${action.itemId}` : "item")}
              {action.recipient && <> → {action.recipient.mailName ?? action.recipient.name ?? "recipient unknown"}</>}
            </li>
          ))}
        </ul>
      )}
      {errand && (
        <p className="muted deck-foot">
          Keep {errand.counts.keep} · undetermined {errand.counts.undetermined}
          {errand.buildVerification && errand.buildVerification !== "VERIFIED" ? " · unverified build" : ""}
        </p>
      )}
      {errand && errand.undetermined.length > 0 && (
        <details className="deck-details">
          <summary>Undetermined ({errand.counts.undetermined})</summary>
          <ul className="deck-list">
            {errand.undetermined.map((row, index) => <li key={index}>{row.name ?? "item"}<span className="muted"> — {row.reason ?? "reason unknown"}</span></li>)}
          </ul>
        </details>
      )}
      {errand && errand.attention.length > 0 && (
        <ul className="deck-list deck-attention">
          {errand.attention.map((reason, index) => <li key={index}>⚠ {reason.text}</li>)}
        </ul>
      )}
      {plan?.text && (
        <div className="deck-bagplan">
          <div className="deck-card-head">
            <span>BAGPLAN_V1{plan.state === "PARTIAL" ? " (partial)" : ""}</span>
            <button type="button" onClick={() => onCopy(plan.text!)}>{copied ? "Copied" : "Copy"}</button>
          </div>
          <pre>{plan.text}</pre>
          {plan.omitted.length > 0 && <p className="muted">{plan.omitted.length} action(s) omitted: {plan.omitted.map((o) => `${o.name ?? "item"} (${o.reason})`).join("; ")}</p>}
        </div>
      )}
      {errand?.notes.map((note, index) => <p key={index} className="muted deck-foot">{note}</p>)}
    </article>
  );
}

function WinSection({ title, section }: { title: string; section: DeckWinSection | undefined }) {
  return (
    <div className="deck-win">
      <div className="deck-card-head">
        <h3>{title}</h3>
        <Evidence state={section?.state ?? "UNKNOWN"} />
      </div>
      {!section || section.items.length === 0 ? (
        <p className="muted">{section?.reason ?? "Unknown"}</p>
      ) : (
        <ul className="deck-list">
          {section.items.map((item, index) => (
            <li key={index}>
              {item.title}
              {item.holder && <span className="muted"> · held by {item.holder.name} ({item.holder.realm})</span>}
              {item.detail && <div className="muted deck-foot">{item.detail}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WaitingCard({ waiting }: { waiting: CommandDeckPayload["waiting"] }) {
  return (
    <article className="deck-card">
      <header className="deck-card-head">
        <h2>Waiting on Your Account</h2>
      </header>
      <WinSection title="Gear upgrades" section={waiting?.gear} />
      <WinSection title="Crafted upgrades" section={waiting?.crafted} />
      <WinSection title="Trainer" section={waiting?.trainer} />
      <WinSection title="Learnable recipes" section={waiting?.recipes} />
    </article>
  );
}

