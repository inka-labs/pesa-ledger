/** The ledger's local HTTP API. Every call carries the session cookie (same origin); a 401 means
 *  the browser isn't signed in, which App shows as such. */

import type { Rates } from "./model/money";
import type { Ledger, Settings, YearDoc } from "./model/types";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Called when the server answers 423: the PIN lock closed the ledger (ui/Lock.tsx shows the lock screen). */
let onLocked: (() => void) | null = null;
export function whenLocked(fn: (() => void) | null) { onLocked = fn; }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await send(path, init);
  return (r.status === 204 ? undefined : await r.json()) as T;
}

/** A file the server makes (the Excel workbook), as a Blob to save. */
async function file(path: string, init?: RequestInit): Promise<Blob> {
  return (await send(path, init)).blob();
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...init });
  } catch {
    throw new ApiError(0, "Pesa Ledger isn't running. Start it again with `pixi run open`.");
  }
  if (!r.ok) {
    let detail = "";
    try {
      detail = (await r.json()).detail;
    } catch {
      /* not JSON */
    }
    if (r.status === 423 && !path.startsWith("/api/lock")) onLocked?.();
    throw new ApiError(r.status, detail || r.statusText);
  }
  return r;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export type Version = { version: string; name: string; platform: string; home: string; autostart: { supported: boolean; enabled: boolean } };
/** `problems`: files the server couldn't read and set aside (it never overwrites them). */
export type Stored = { settings: Settings | null; years: Record<string, Partial<YearDoc>>; problems?: string[] };
export type Backup = { name: string; kind: string; taken: string; years: string[]; size: number; check?: { ok: boolean; problem?: string } };

export type UpdateJob = {
  state: "idle" | "downloading" | "installing" | "failed";
  stage: "download" | "verify" | "backup" | "install" | "restart" | null;
  stage_percent: number | null;
  percent: number;
  version: string | null;
  error: string | null;
};
/** backend/pesa_ledger/updates.py status() */
export type UpdateStatus = {
  current: string;
  /** false for a copy run from its source folder: it reports updates but doesn't install them */
  installed: boolean;
  /** the daily check is on */
  check: boolean;
  checked_at: string | null;
  error: string | null;
  latest: { version: string; notes: string; published_at: string | null; page: string | null } | null;
  available: boolean;
  can_install: boolean;
  job: UpdateJob;
  failed_attempt: { version: string; from: string; at: string; step?: string | null } | null;
};

/** backend/pesa_ledger/lock.py status() */
export type LockStatus = { set: boolean; unlocked: boolean; idle_minutes: number; idle_choices: number[]; digits: [number, number] };
export type BackupContent = { settings: Settings | null; years: Record<string, Partial<YearDoc>>; taken: string };

export const api = {
  version: () => call<Version>("/api/version"),
  ledger: () => call<Stored>("/api/ledger"),
  putSettings: (s: Settings) => call<Settings>("/api/settings", json("PUT", s)),
  putYear: (y: string, doc: YearDoc) => call<YearDoc>(`/api/years/${y}`, json("PUT", doc)),
  deleteYear: (y: string) => call<void>(`/api/years/${y}`, { method: "DELETE" }),
  backups: () => call<{ backups: Backup[]; folder: string }>("/api/backups"),
  backupNow: () => call<{ name: string }>("/api/backups", { method: "POST" }),
  workbook: (spec: unknown) => file("/api/export/xlsx", json("POST", spec)),
  backup: (name: string) => call<BackupContent>(`/api/backups/${encodeURIComponent(name)}`),
  restore: (name: string) => call<Stored>(`/api/backups/${encodeURIComponent(name)}/restore`, { method: "POST" }),
  rates: (base: string, refresh = false) => call<Rates>(`/api/rates?base=${encodeURIComponent(base)}${refresh ? "&refresh=true" : ""}`),
  reveal: () => call<void>("/api/reveal", { method: "POST" }),
  quit: () => call<void>("/api/quit", { method: "POST" }),
  lock: () => call<LockStatus>("/api/lock"),
  unlock: (pin: string) => call<{ unlocked: boolean }>("/api/lock/unlock", json("POST", { pin })),
  lockNow: () => call<LockStatus>("/api/lock/now", { method: "POST" }),
  lockTouch: () => call<LockStatus>("/api/lock/touch", { method: "POST" }),
  setPin: (next: string, current?: string, idle_minutes?: number) => call<LockStatus>("/api/lock/pin", json("PUT", { new: next, current, idle_minutes })),
  setLockIdle: (minutes: number) => call<LockStatus>("/api/lock/idle", json("PUT", { minutes })),
  removePin: (current: string) => call<LockStatus>("/api/lock/remove", json("POST", { current })),
  updates: () => call<UpdateStatus>("/api/updates"),
  checkUpdates: () => call<UpdateStatus>("/api/updates/check", { method: "POST" }),
  setUpdatePrefs: (check: boolean) => call<UpdateStatus>("/api/updates/prefs", json("PUT", { check })),
  installUpdate: () => call<UpdateJob>("/api/updates/install", { method: "POST" }),
  setAutostart: (enabled: boolean) => call<{ enabled: boolean; message: string }>("/api/autostart", json("PUT", { enabled })),
};

export function normalise(stored: Stored): Ledger | null {
  if (!stored.settings) return null;
  const years: Ledger["years"] = {};
  for (const [y, d] of Object.entries(stored.years))
    years[y] = { actual: d.actual ?? {}, budget: d.budget ?? {}, plan: d.plan ?? {}, notes: d.notes ?? {}, oneoff: d.oneoff ?? {}, balances: d.balances ?? {}, entries: d.entries ?? {} };
  const st = stored.settings;
  // a ledger from before several currencies keeps its one second currency as the first of the list
  const alts = st.alts?.length ? st.alts : st.alt?.code ? [st.alt] : [];
  return { settings: { ...st, goals: st.goals ?? [], accounts: st.accounts ?? [], alts, alt: null }, years };
}
