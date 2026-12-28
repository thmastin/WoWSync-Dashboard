import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CommandDeckPayload, DeckErrand, DeckErrandAction, DeckPilot, DeckWinSection } from "@wowsync-dashboard/core/commandDeck.ts";
import { fetchCommandDeck, describeApiError } from "../api.ts";
import { formatAgeSeconds } from "../format.ts";
import {
  DECK_POLL_MS,
  bagGauge,
  classColor,
  coinParts,
  deckIsEmpty,
  errandStopFor,
  evidenceLabel,
  formatDeckDelta,
  formatSpan,
  sessionHeadline,
  shouldPoll,
  type ErrandStop,
} from "../commandDeckView.ts";
import { VERSION_LABELS, WOW_VERSIONS } from "../versions.ts";
import type { VersionOrUnknown } from "../types.ts";
import "../commandDeck.css";

interface Props {
  version: VersionOrUnknown;
  pinnedIdentityKey?: string;
  refreshTick: number;
  onPin: (identityKey: string | undefined) => void;
  onOpenCharacter: (identityKey: string) => void;
  onExit: () => void;
  onSwitchVersion: (version: VersionOrUnknown) => void;
}

const DECK_VERSION_ORDER = ["forever", "classic-era", "tbc-anniversary", "retail"].filter((v) => (WOW_VERSIONS as readonly string[]).includes(v)) as typeof WOW_VERSIONS;
const VERSION_PILL: Record<string, string> = { forever: "Forever", "classic-era": "Classic Era", "tbc-anniversary": "TBC", retail: "Retail" };

function Pip({ state }: { state: string | undefined }) {
  const label = evidenceLabel(state);
  return (
    <span className={`cd-pip cd-pip-${label.toLowerCase()}`} title={`Evidence: ${label}`}>
      <i aria-hidden="true" />
      {label.replace("_", " ")}
    </span>
  );
}

function Coins({ copper, signed }: { copper: number; signed?: "up" | "down" | "flat" }) {
  const parts = coinParts(copper);
  const prefix = signed === "up" ? "+" : signed === "down" || parts.negative ? "−" : "";
  return (
    <span className="cd-coins">
      {prefix}
      {parts.gold > 0 && <><b className="cd-g">{parts.gold.toLocaleString()}</b><em className="cd-g">g</em></>}
      {(parts.gold > 0 || parts.silver > 0) && <><b className="cd-s">{parts.silver}</b><em className="cd-s">s</em></>}
      <b className="cd-c">{parts.copper}</b><em className="cd-c">c</em>
    </span>
  );
}

function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function CommandDeck({ version, pinnedIdentityKey, refreshTick, onPin, onOpenCharacter, onExit, onSwitchVersion }: Props) {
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
    const refreshIfVisible = () => {
      if (shouldPoll(document.hidden)) setTick((t) => t + 1);
    };
    const id = window.setInterval(refreshIfVisible, DECK_POLL_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("focus", refreshIfVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("focus", refreshIfVisible);
    };
  }, []);

  const copyPlan = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }, []);

  const active = payload?.active;
  const syncedAt = active?.lastObservedAt;
  const pinned = payload?.selection.mode === "PINNED" && payload.selection.pinMatched;

  return (
    <div className="cd-root">
      <header className="cd-rail">
        <div className="cd-rail-left">
          <button type="button" className="cd-exit" onClick={onExit}>← Dashboard</button>
          <span className="cd-brand">COMMAND<b>DECK</b></span>
          <nav className="cd-versions" aria-label="WoW version">
            {DECK_VERSION_ORDER.map((v) => (
              <button
                key={v}
                type="button"
                className={v === version ? "cd-vpill active" : "cd-vpill"}
                aria-pressed={v === version}
                title={VERSION_LABELS[v]}
                onClick={() => { if (v !== version) onSwitchVersion(v); }}
              >
                {VERSION_PILL[v] ?? VERSION_LABELS[v]}
              </button>
            ))}
          </nav>
        </div>
        <div className="cd-rail-right">
          <button
            type="button"
            className={autoFollow ? "cd-follow on" : "cd-follow"}
            aria-pressed={autoFollow}
            onClick={() => onPin(undefined)}
            title="Lock onto whichever character synced most recently"
          >
            <i aria-hidden="true" />
            Auto-follow {autoFollow ? "ON" : "OFF"}
          </button>
          <select
            className="cd-select"
            value={pinnedIdentityKey ?? ""}
            onChange={(e) => onPin(e.target.value || undefined)}
            aria-label="Pin a character"
          >
            <option value="">Newest sync (auto)</option>
            {(payload?.roster ?? []).map((entry) => (
              <option key={entry.identityKey} value={entry.identityKey}>
                {entry.displayName} · {entry.realm}{entry.level !== undefined ? ` · L${entry.level}` : ""}
              </option>
            ))}
          </select>
          <div className={`cd-sync cd-sync-${active?.freshness ?? "unknown"}`} title={loading ? "Refreshing" : undefined}>
            <i className={loading ? "cd-dot loading" : "cd-dot"} aria-hidden="true" />
            <span>{syncedAt !== undefined ? `synced ${formatAgeSeconds(now - syncedAt)}` : "sync unknown"}</span>
          </div>
          <button type="button" className="cd-refresh" onClick={() => setTick((t) => t + 1)} aria-label="Refresh" title="Refresh">⟳</button>
        </div>
      </header>

      {payload?.selection.note && <p className="cd-banner warn">{payload.selection.note}</p>}
      {error && <p className="cd-banner bad" role="alert">{error}{payload ? " Showing the last successful load." : ""}</p>}

      {!payload && !error && <div className="cd-empty"><p>Acquiring telemetry…</p></div>}
      {payload && deckIsEmpty(payload) && (
        <div className="cd-empty">
          <span className="cd-kicker">NO SIGNAL</span>
          <h1>No characters in {VERSION_LABELS[version] ?? version}</h1>
          <p>{payload.reason ?? "Nothing has been imported for this version."}</p>
        </div>
      )}

      {payload && active && (
        <>
          <HeroBand pilot={active} pinned={!!pinned} onOpenCharacter={onOpenCharacter} />
          <main className="cd-split">
            <div className="cd-col cd-col-ops">
              <SessionPanel session={payload.session} />
              <ErrandPanel errand={payload.errand} copied={copied} onCopy={copyPlan} />
            </div>
            <div className="cd-col cd-col-intel">
              <WaitingPanel waiting={payload.waiting} />
              <PulsePanel pulse={payload.pulse} now={now} onOpenCharacter={onOpenCharacter} />
            </div>
          </main>
        </>
      )}
    </div>
  );
}

function HeroBand({ pilot, pinned, onOpenCharacter }: { pilot: DeckPilot; pinned: boolean; onOpenCharacter: (k: string) => void }) {
  const gauge = bagGauge(pilot.bags);
  const color = classColor(pilot.class);
  const loc = pilot.location;
  const zone = loc.state === "UNKNOWN" ? undefined : loc.zone;
  const subzone = loc.state === "UNKNOWN" ? undefined : loc.subzone && loc.subzone !== loc.zone ? loc.subzone : undefined;
  return (
    <section className="cd-hero" style={{ ["--class" as string]: color } as CSSProperties} aria-label="Active pilot">
      <div className="cd-hero-id">
        <div className="cd-kicker">ACTIVE PILOT <span className="cd-mode">{pinned ? "PINNED" : "AUTO-FOLLOW"}</span></div>
        <div className="cd-hero-name-row">
          <h1 className="cd-hero-name">{pilot.displayName}</h1>
          <span className="cd-level">{pilot.level !== undefined ? <><small>LVL</small>{pilot.level}</> : <><small>LVL</small>?</>}</span>
        </div>
        <div className="cd-hero-meta">
          {[pilot.realm, pilot.faction, pilot.class ? titleCase(pilot.class) : undefined].filter(Boolean).map((part, i) => (
            <span key={i}>{part}</span>
          ))}
        </div>
        <div className="cd-hero-zone">
          <span className="cd-zone-label">ZONE</span>
          {zone ? <strong>{zone}</strong> : <strong className="cd-unknown">Unknown</strong>}
          {subzone && <span className="cd-subzone">{subzone}</span>}
          {loc.state === "LAST_SEEN" && <Pip state="LAST_SEEN" />}
        </div>
        <button type="button" className="cd-detail" onClick={() => onOpenCharacter(pilot.identityKey)}>Character detail →</button>
      </div>

      <div className="cd-hero-gold">
        <div className="cd-kicker">GOLD <Pip state={pilot.gold.state} /></div>
        {pilot.gold.state === "UNKNOWN" || pilot.gold.value === undefined
          ? <div className="cd-big cd-unknown">UNKNOWN</div>
          : <div className="cd-big"><Coins copper={pilot.gold.value} /></div>}
      </div>

      <div className={`cd-hero-bags cd-bags-${gauge.pressure.toLowerCase()}`}>
        <div className="cd-kicker">BAGS {gauge.state === "UNKNOWN" ? <Pip state="UNKNOWN" /> : <span className={`cd-pressure cd-pressure-${gauge.pressure.toLowerCase()}`}>{gauge.pressure === "TIGHT" ? `TIGHT ≤${gauge.threshold ?? "?"}` : "OK"}</span>}</div>
        {gauge.state === "KNOWN" ? (
          <>
            <div className="cd-big"><b>{gauge.free}</b><small> free</small><span className="cd-of"> / {gauge.total}</span></div>
            <div className="cd-gauge" role="meter" aria-valuemin={0} aria-valuemax={gauge.total} aria-valuenow={gauge.used} aria-label="Bag slots used">
              <div className="cd-gauge-used" style={{ width: `${gauge.usedPercent}%` }} />
              {gauge.threshold !== undefined && gauge.total !== undefined && (
                <div className="cd-gauge-threshold" style={{ left: `${Math.max(0, Math.min(100, ((gauge.total - gauge.threshold) / gauge.total) * 100))}%` }} title={`Tight at ${gauge.threshold} free slots`} />
              )}
            </div>
            <div className="cd-gauge-legend"><span>{gauge.used} used</span><span>{gauge.usedPercent}% full</span></div>
          </>
        ) : (
          <>
            <div className="cd-big cd-unknown">UNKNOWN</div>
            <div className="cd-gauge cd-gauge-unknown" aria-label="Bag slots unknown" />
            <div className="cd-gauge-legend"><span>bag slots not observed</span></div>
          </>
        )}
      </div>
    </section>
  );
}

function titleCase(value: string): string {
  return value.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

function PanelHead({ index, title, state, aside }: { index: string; title: string; state?: string; aside?: ReactNode }) {
  return (
    <header className="cd-panel-head">
      <span className="cd-index">{index}</span>
      <h2>{title}</h2>
      <span className="cd-head-right">{aside}{state !== undefined && <Pip state={state} />}</span>
    </header>
  );
}

function Stat({ label, change, money, note }: { label: string; change: { state: string; delta?: number; from?: number; to?: number } | undefined; money?: boolean; note?: string }) {
  const formatted = formatDeckDelta(change, String);
  const compared = change?.state === "COMPARED" && change.delta !== undefined;
  return (
    <div className={`cd-stat cd-tone-${formatted.tone}`}>
      <span className="cd-stat-label">{label}</span>
      <strong className="cd-stat-value">
        {!compared ? formatted.text
          : change!.delta === 0 ? "±0"
          : money ? <Coins copper={change!.delta!} signed={change!.delta! > 0 ? "up" : "down"} />
          : formatted.text}
      </strong>
      {compared && change!.from !== undefined && change!.to !== undefined && !money && (
        <span className="cd-stat-range">{change!.from.toLocaleString()} → {change!.to.toLocaleString()}</span>
      )}
      {note && <span className="cd-stat-note">{note}</span>}
    </div>
  );
}

function SessionPanel({ session }: { session: CommandDeckPayload["session"] }) {
  const compared = session?.state === "COMPARED";
  const levelUp = (session?.level?.delta ?? 0) > 0 && (session?.xp?.delta ?? 0) < 0;
  return (
    <section className="cd-panel">
      <PanelHead index="01" title="Session Telemetry" state={session?.evidence ?? "UNKNOWN"} aside={<span className="cd-head-note">{sessionHeadline(session)}</span>} />
      {compared ? (
        <>
          <div className="cd-stats">
            <Stat label="LEVEL" change={session!.level} />
            <Stat label="XP" change={session!.xp} note={levelUp ? "reset on level-up" : undefined} />
            <Stat label="GOLD" change={session!.goldCopper} money />
            <Stat label="FREE BAGS" change={session!.bagFreeSlots} />
            <div className="cd-stat cd-stat-window">
              <span className="cd-stat-label">WINDOW</span>
              <strong className="cd-stat-value">{session!.elapsedSeconds !== undefined ? formatSpan(session!.elapsedSeconds) : "—"}</strong>
              <span className="cd-stat-range">{session!.snapshotsInSession ?? "?"} snap{session!.snapshotsInSession === 1 ? "" : "s"}</span>
              <span className="cd-stat-range">#{session!.from?.snapshotId} → #{session!.to?.snapshotId}</span>
            </div>
          </div>
          <dl className="cd-feed">
            {session!.location && (
              <div>
                <dt>Location</dt>
                <dd>{session!.location.state !== "COMPARED" ? <span className="cd-unknown">{session!.location.state.toLowerCase().replace(/_/g, " ")}</span>
                  : session!.location.changed ? <>{session!.location.fromZone ?? "?"} <span className="cd-arrow">→</span> {session!.location.toZone ?? "?"}</> : <span className="cd-dim">unchanged</span>}</dd>
              </div>
            )}
            <FeedList label="Looted" list={session!.newItems} render={(item) => <>{item.name ?? item.itemRef ?? "item"} <b className="cd-qty">+{item.deltaQty}</b></>} />
            <FeedList label="Spells" list={session!.newSpells} render={(item) => <>{item.name}{item.detail ? <span className="cd-dim"> {item.detail}</span> : null}</>} />
            <QuestFeed quests={session!.quests} />
          </dl>
        </>
      ) : (
        <div className="cd-quiet">
          <span className="cd-quiet-mark" aria-hidden="true">◌</span>
          <div>
            <strong>{session?.state === "NO_SNAPSHOT" ? "No snapshots yet" : "Single snapshot"}</strong>
            <p>{session?.reason ?? "No comparison available."}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function FeedList<T>({ label, list, render }: { label: string; list: { state: string; items?: T[]; reason?: string } | undefined; render: (item: T) => ReactNode }) {
  if (!list) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {list.items === undefined ? <span className="cd-unknown" title={list.reason}>{list.state.toLowerCase().replace(/_/g, " ")}</span>
          : list.items.length === 0 ? <span className="cd-dim">none</span>
          : <span className="cd-tags">{list.items.map((item, i) => <span key={i} className="cd-tag">{render(item)}</span>)}</span>}
      </dd>
    </div>
  );
}

function QuestFeed({ quests }: { quests: NonNullable<CommandDeckPayload["session"]>["quests"] }) {
  if (!quests) return null;
  const activeKnown = quests.activeTo !== undefined && quests.activeFrom !== undefined;
  return (
    <div>
      <dt>Quests</dt>
      <dd>
        {quests.state === "UNKNOWN" && !activeKnown && quests.newlyCompleted === undefined ? (
          <span className="cd-unknown" title={quests.reason}>unknown</span>
        ) : (
          <span className="cd-quest-bits">
            <span>{activeKnown ? <>active <b>{quests.activeFrom}</b> → <b>{quests.activeTo}</b></> : <span className="cd-unknown">active log unknown</span>}</span>
            {quests.newlyCompleted !== undefined && <span>turned in <b>{quests.newlyCompleted.length}</b></span>}
            {quests.leftActiveLog && quests.leftActiveLog.length > 0 && <span>left log: {quests.leftActiveLog.map((q) => q.name).join(", ")}</span>}
            {quests.newActive && quests.newActive.length > 0 && <span>newly active: {quests.newActive.map((q) => q.name).join(", ")}</span>}
          </span>
        )}
        {quests.reason && (quests.state !== "UNKNOWN" || activeKnown) && <div className="cd-dim cd-small">{quests.reason}</div>}
      </dd>
    </div>
  );
}

const STOP_LABEL: Record<ErrandStop, string> = { VENDOR: "Vendor", MAILBOX: "Mailbox", BAGS_GEAR: "Bags & Gear" };
const STOP_GLYPH: Record<ErrandStop, string> = { VENDOR: "◆", MAILBOX: "✉", BAGS_GEAR: "▣" };
const KIND_NOTE: Partial<Record<DeckErrandAction["kind"], string>> = { POUCH: "spare bag", GEAR_MAIL: "gear" };

function ErrandPanel({ errand, copied, onCopy }: { errand: DeckErrand | undefined; copied: boolean; onCopy: (text: string) => void }) {
  const plan = errand?.bagPlan;
  const stops: ErrandStop[] = ["VENDOR", "MAILBOX", "BAGS_GEAR"];
  const grouped = new Map<ErrandStop, DeckErrandAction[]>(stops.map((s) => [s, []]));
  for (const action of errand?.actions ?? []) grouped.get(errandStopFor(action.kind))!.push(action);
  const unknown = !errand || errand.state === "UNKNOWN";
  return (
    <section className="cd-panel">
      <PanelHead index="02" title="Next Town / Errand Stop" state={errand?.state ?? "UNKNOWN"} aside={errand?.buildVerification && errand.buildVerification !== "VERIFIED" ? <span className="cd-head-note warn">unverified build</span> : undefined} />
      {errand && errand.attention.length > 0 && (
        <ul className="cd-alerts">
          {errand.attention.map((reason, index) => <li key={index}><span aria-hidden="true">▲</span>{reason.text}</li>)}
        </ul>
      )}
      {unknown ? (
        <div className="cd-quiet"><span className="cd-quiet-mark" aria-hidden="true">◌</span><div><strong>Errand plan unavailable</strong><p>{errand?.reason ?? "No errand plan available."}</p></div></div>
      ) : (
        <div className="cd-stops">
          {stops.map((stop) => {
            const rows = grouped.get(stop)!;
            return (
              <div key={stop} className={rows.length ? "cd-stop" : "cd-stop cd-stop-empty"}>
                <div className="cd-stop-head">
                  <span className="cd-stop-glyph" aria-hidden="true">{STOP_GLYPH[stop]}</span>
                  <span className="cd-stop-name">{STOP_LABEL[stop]}</span>
                  <span className="cd-count">{rows.length}</span>
                </div>
                {rows.length > 0 && (
                  <ul className="cd-stop-rows">
                    {rows.map((action, index) => (
                      <li key={index}>
                        <span className="cd-qty">{action.quantity !== undefined ? `${action.quantity}×` : "?×"}</span>
                        <span className="cd-item">{action.name ?? (action.itemId !== undefined ? `item ${action.itemId}` : "item")}</span>
                        {KIND_NOTE[action.kind] && <span className="cd-kind">{KIND_NOTE[action.kind]}</span>}
                        {action.recipient && <span className="cd-recipient">→ {action.recipient.mailName ?? action.recipient.name ?? "recipient unknown"}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          {errand!.actions.length === 0 && <p className="cd-dim cd-small cd-stops-note">No vendor or mail actions from the current plan.</p>}
        </div>
      )}
      {errand && !unknown && (
        <div className="cd-errand-foot">
          <span>keep <b>{errand.counts.keep}</b></span>
          <span>undetermined <b>{errand.counts.undetermined}</b></span>
        </div>
      )}
      {errand && errand.undetermined.length > 0 && (
        <details className="cd-details">
          <summary>Undetermined ({errand.counts.undetermined})</summary>
          <ul>
            {errand.undetermined.map((row, index) => <li key={index}><span>{row.name ?? "item"}</span><span className="cd-dim">{row.reason ?? "reason unknown"}</span></li>)}
          </ul>
        </details>
      )}
      {plan?.text && (
        <div className="cd-bagplan">
          <div className="cd-bagplan-head">
            <span className="cd-bagplan-title">BAGPLAN_V1{plan.state === "PARTIAL" ? " · partial" : ""}</span>
            <span className="cd-dim cd-small">{plan.lineCount} line{plan.lineCount === 1 ? "" : "s"}</span>
            <button type="button" className={copied ? "cd-copy done" : "cd-copy"} onClick={() => onCopy(plan.text!)}>{copied ? "Copied ✓" : "Copy BAGPLAN_V1"}</button>
          </div>
          <pre>{plan.text}</pre>
          {plan.omitted.length > 0 && <p className="cd-dim cd-small">{plan.omitted.length} action(s) omitted: {plan.omitted.map((o) => `${o.name ?? "item"} (${o.reason})`).join("; ")}</p>}
        </div>
      )}
      {errand?.notes.map((note, index) => <p key={index} className="cd-dim cd-small cd-note">{note}</p>)}
    </section>
  );
}

function IntelSection({ title, section }: { title: string; section: DeckWinSection | undefined }) {
  const items = section?.items ?? [];
  const state = section?.state ?? "UNKNOWN";
  if (items.length === 0) {
    return (
      <div className="cd-intel-row">
        <div className="cd-intel-line">
          <span className="cd-intel-title">{title}</span>
          <span className="cd-count cd-count-zero">{section ? 0 : "—"}</span>
          <Pip state={state} />
        </div>
        <p className="cd-dim cd-small">{section?.reason ?? "Unknown"}</p>
      </div>
    );
  }
  return (
    <div className="cd-intel-row cd-intel-hot">
      <div className="cd-intel-line">
        <span className="cd-intel-title">{title}</span>
        <span className="cd-count cd-count-hot">{items.length}</span>
        <Pip state={state} />
      </div>
      <ul className="cd-intel-items">
        {items.map((item, index) => (
          <li key={index}>
            <div className="cd-intel-item-title">
              {item.title}
              {item.holder && <span className="cd-holder">held by {item.holder.name} · {item.holder.realm}</span>}
              {item.evidence !== state && <Pip state={item.evidence} />}
            </div>
            {item.detail && <div className="cd-dim cd-small">{item.detail}</div>}
          </li>
        ))}
      </ul>
      {section?.reason && <p className="cd-dim cd-small">{section.reason}</p>}
    </div>
  );
}

function WaitingPanel({ waiting }: { waiting: CommandDeckPayload["waiting"] }) {
  const total = waiting ? [waiting.gear, waiting.crafted, waiting.trainer, waiting.recipes].reduce((sum, s) => sum + s.items.length, 0) : 0;
  return (
    <section className="cd-panel">
      <PanelHead index="03" title="Waiting on Your Account" aside={<span className={total ? "cd-count cd-count-hot" : "cd-count"}>{total}</span>} />
      <IntelSection title="Gear upgrades" section={waiting?.gear} />
      <IntelSection title="Crafted upgrades" section={waiting?.crafted} />
      <IntelSection title="Trainer" section={waiting?.trainer} />
      <IntelSection title="Learnable recipes" section={waiting?.recipes} />
    </section>
  );
}

function PulsePanel({ pulse, now, onOpenCharacter }: { pulse: CommandDeckPayload["pulse"]; now: number; onOpenCharacter: (k: string) => void }) {
  return (
    <section className="cd-panel">
      <PanelHead index="04" title="Account Pulse" state="DERIVED" />
      {pulse.length === 0 ? (
        <p className="cd-dim cd-small cd-note">No recent changes recorded for this version.</p>
      ) : (
        <ol className="cd-ticker">
          {pulse.map((item, index) => (
            <li key={`${item.identityKey}-${item.observedAt ?? index}`}>
              <span className="cd-ticker-time">{item.observedAt !== undefined ? formatAgeSeconds(now - item.observedAt) : "time ?"}</span>
              <span className="cd-ticker-body">
                <button type="button" className="cd-ticker-name" onClick={() => onOpenCharacter(item.identityKey)}>{item.characterName}</button>
                <span className="cd-dim"> {item.realm}</span>
                <span className="cd-ticker-summary">{item.summary.join(" · ")}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
