// A newer Pesa Ledger (backend/pesa_ledger/updates.py): the note across the top of every page, the screen
// that holds while it installs, and Settings → General → Updates. One store, so they always agree.
//
// An update goes through five stages shown as one bar that only moves forward: Downloading, Checking the
// download, Backing up the ledger, Installing, Restarting. The server reports the first three while it still
// runs. Then the installer stops it, so the page works the rest out from /api/version: no answer, or the old
// version answering, is "Installing"; the new version answering is the end. Meanwhile the bar creeps forward
// inside the Installing share, slower and slower, and never reaches the end by itself.
import { useEffect, useSyncExternalStore } from "react";
import { ArrowUpCircle, Check, X } from "lucide-react";
import { api, type UpdateJob, type UpdateStatus } from "../api";

type StageKey = NonNullable<UpdateJob["stage"]>;
export const STAGES: { key: StageKey; name: string }[] = [
  { key: "download", name: "Downloading" },
  { key: "verify", name: "Checking the download" },
  { key: "backup", name: "Backing up your ledger" },
  { key: "install", name: "Installing" },
  { key: "restart", name: "Restarting" },
];
const INSTALL_FROM = 60, INSTALL_TO = 95; // updates.py SHARES
const TICK_MS = 700;
const STUCK_AFTER_MS = 8 * 60_000; // the first install of new packages can take minutes
const LATER = "pesa-ledger.updateLater"; // the version someone answered "Later" to, in this browser

export type Progress = {
  stage: StageKey | "done";
  percent: number;
  detail: string;
  elapsed: number;
  failed: { stage: StageKey; reason: string } | null;
};

type State = { status: UpdateStatus | null; progress: Progress | null; updating: boolean; stuck: boolean; error: string; later: string | null };

/** The bar during the stages nobody can report: towards the end of the Installing share, never reaching it. */
export function creep(secondsInstalling: number): number {
  return INSTALL_FROM + (INSTALL_TO - 1 - INSTALL_FROM) * (1 - Math.exp(-secondsInstalling / 90));
}

let state: State = { status: null, progress: null, updating: false, stuck: false, error: "", later: readLater() };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

function readLater(): string | null {
  try { return localStorage.getItem(LATER); } catch { return null; }
}

function detailOf(job: UpdateJob): string {
  if (job.stage === "download") return job.stage_percent != null ? `Downloading… ${job.stage_percent}%` : "Downloading…";
  if (job.stage === "verify") return "Checking it's from Pesa Ledger and arrived whole…";
  if (job.stage === "backup") return "Backing up your ledger…";
  return "";
}

let timer: number | null = null;

/** Watch an update until the new version answers (or it fails). */
function watch(target: string, since = Date.now()) {
  if (timer !== null) window.clearInterval(timer);
  let installingSince: number | null = null;
  let busy = false;
  const step = (next: Partial<Progress>) => {
    const before = state.progress;
    const percent = Math.max(before?.percent ?? 0, next.percent ?? 0);
    set({ progress: { stage: "download", detail: "", failed: null, ...before, ...next, percent, elapsed: Math.round((Date.now() - since) / 1000) } });
  };
  const tick = async () => {
    if (busy || !state.updating) return;
    busy = true;
    try {
      const version = await api.version().catch(() => null);
      if (version?.version === target) {
        if (timer !== null) window.clearInterval(timer);
        step({ stage: "done", percent: 100, detail: `Updated to ${target}.` });
        window.setTimeout(() => window.location.reload(), 1200);
        return;
      }
      const status = version ? await api.updates().catch(() => null) : null;
      if (status) set({ status });
      const job = status?.job;
      if (job?.state === "failed") {
        if (timer !== null) window.clearInterval(timer);
        const at = job.stage ?? "download";
        step({ stage: at, percent: job.percent, failed: { stage: at, reason: job.error ?? "The update didn't work." } });
        set({ updating: false });
        return;
      }
      if (job?.state === "downloading" && job.stage) {
        step({ stage: job.stage, percent: job.percent, detail: detailOf(job) });
      } else {
        // the installer has started, or the server is down while it works: nobody can report this part
        installingSince ??= Date.now();
        const secs = (Date.now() - installingSince) / 1000;
        step({ stage: "install", detail: "", percent: creep(secs) });
      }
      if (Date.now() - since > STUCK_AFTER_MS) set({ stuck: true });
    } finally {
      busy = false;
    }
  };
  timer = window.setInterval(() => void tick(), TICK_MS);
  void tick();
}

export const updates = {
  async load() {
    try { set({ status: await api.updates() }); } catch { /* an older server, or signed out: no notice */ }
  },
  async check() {
    set({ error: "" });
    try { set({ status: await api.checkUpdates() }); } catch (e) { set({ error: (e as Error).message }); }
  },
  async setCheck(on: boolean) {
    try { set({ status: await api.setUpdatePrefs(on) }); } catch (e) { set({ error: (e as Error).message }); }
  },
  /** Save what's still unsaved, then ask the server to update. */
  async install(saveNow: () => Promise<boolean>) {
    const target = state.status?.latest?.version;
    if (!target) return;
    set({ error: "" });
    if (!(await saveNow())) {
      set({ error: "Your latest changes aren't saved yet. Update once they are (the dot at the top turns green)." });
      return;
    }
    set({ updating: true, stuck: false, progress: { stage: "download", percent: 0, detail: "Starting…", elapsed: 0, failed: null } });
    try {
      await api.installUpdate();
    } catch (e) {
      set({ updating: false, progress: null, error: (e as Error).message });
      return;
    }
    watch(target);
  },
  dismiss() { set({ progress: null, updating: false, stuck: false }); void updates.load(); },
  later(version: string) {
    try { localStorage.setItem(LATER, version); } catch { /* asked again next time: fine */ }
    set({ later: version });
  },
};

export function useUpdates(): State {
  return useSyncExternalStore(subscribe, () => state);
}

/** "today at 19:29" or "on 23 Nov". */
function whenChecked(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? `today at ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
    : `on ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

/** The screen that holds the app while it updates: the stages, one bar, and what's happening now. */
function UpdatingScreen({ version, progress, stuck, saveNow }: { version: string; progress: Progress; stuck: boolean; saveNow: () => Promise<boolean> }) {
  const at = progress.stage === "done" ? STAGES.length : STAGES.findIndex((s) => s.key === progress.stage);
  const failed = progress.failed;
  const title = failed ? `The update to ${version} didn't finish` : progress.stage === "done" ? `Updated to ${version}` : `Updating to ${version}`;
  const detail = failed ? failed.reason
    : progress.stage === "done" ? "Opening it again…"
    : stuck ? "This is taking longer than usual. If it doesn't finish, open Pesa Ledger again from Applications or the Start menu."
    : progress.stage === "install" || progress.stage === "restart" ? "Pesa Ledger restarts by itself and this page comes back."
    : progress.detail;
  return (
    <div className="hold" role="dialog" aria-modal="true" aria-labelledby="hold-title">
      <div className="hold-card">
        <h2 id="hold-title">{title}</h2>
        <div className="hold-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.percent)}
          aria-valuetext={failed ? "Stopped" : `${Math.round(progress.percent)}%`} data-failed={failed ? "" : undefined}>
          <span style={{ width: `${progress.percent}%` }} />
        </div>
        <p className="hold-detail" aria-live="polite">{detail}</p>
        <ol className="hold-stages">
          {STAGES.map((s, i) => {
            const st = failed?.stage === s.key ? "failed" : i < at ? "done" : i === at ? "current" : "waiting";
            return (
              <li key={s.key} data-s={st}>
                <span className="dot" aria-hidden>{st === "done" ? <Check size={12} /> : st === "failed" ? <X size={12} /> : null}</span>
                {s.name}<span className="sr-only">{st === "done" ? ", done" : st === "current" ? ", in progress" : st === "failed" ? ", failed" : ""}</span>
              </li>
            );
          })}
        </ol>
        <p className="small muted">{failed ? "Nothing was changed: you're still on the version you had." : "Your figures are kept: they live in your home folder, not in the app."}</p>
        {failed && (
          <div className="bar">
            <button className="btn primary" onClick={() => void updates.install(saveNow)}>Try again</button>
            <button className="btn ghost" onClick={updates.dismiss}>Close</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The note at the top of every page, and the screen while an update runs. */
export function UpdateNotice({ saveNow }: { saveNow: () => Promise<boolean> }) {
  const s = useUpdates();
  useEffect(() => { void updates.load(); }, []);
  if (s.progress && (s.updating || s.progress.failed))
    return <UpdatingScreen version={s.status?.job.version ?? s.status?.latest?.version ?? ""} progress={s.progress} stuck={s.stuck} saveNow={saveNow} />;
  const st = s.status;
  const version = st?.latest?.version;
  const failed = st?.failed_attempt;
  if (!st || !version || !st.available || !st.can_install) return null;
  if (s.later === version && !failed && !s.error) return null;
  return (
    <div className="banner update" role="region" aria-label="Update available">
      <ArrowUpCircle size={16} aria-hidden />
      <span>{s.error ? s.error : failed ? <>The update to {failed.version} didn't finish{failed.step ? ` (it stopped at “${failed.step}”)` : ""}. You're still on {st.current}.</>
        : <><b>Pesa Ledger {version} is ready.</b> It takes a minute or two and restarts the app; your figures are backed up first.</>}</span>
      <span className="bar">
        <a className="btn ghost" href="#settings">What's new</a>
        <button className="btn primary" onClick={() => void updates.install(saveNow)}>{failed || s.error ? "Try again" : "Update now"}</button>
        <button className="iconbtn" aria-label="Remind me later" title="Remind me later" onClick={() => updates.later(version)}><X size={15} /></button>
      </span>
    </div>
  );
}

/** Settings → General → Updates. */
export function UpdatesPanel({ saveNow }: { saveNow: () => Promise<boolean> }) {
  const s = useUpdates();
  const st = s.status;
  useEffect(() => { if (!st) void updates.load(); }, [st]);
  if (!st) return null;
  const latest = st.latest;
  return (
    <div className="panel">
      <div className="panel-h"><h3>Updates</h3>
        <div className="end"><button className="btn" onClick={() => void updates.check()}>Check now</button></div></div>
      <p className="small">
        You have version <b>{st.current}</b>.{" "}
        {st.available && latest ? <>Version <b>{latest.version}</b> is out.</> : st.checked_at && !st.error ? "That's the latest." : null}
        <span className="muted"> Last checked {whenChecked(st.checked_at)}.</span>
      </p>
      {st.error && <div className="notice err" role="alert">{st.error}</div>}
      {s.error && <div className="notice err" role="alert">{s.error}</div>}
      {st.available && latest && (
        <>
          {latest.notes && <pre className="release-notes">{latest.notes}</pre>}
          <div className="bar">
            {st.can_install && <button className="btn primary" onClick={() => void updates.install(saveNow)}>Update to {latest.version}</button>}
            {latest.page && <a className="btn ghost" href={latest.page} target="_blank" rel="noreferrer">Release page</a>}
          </div>
          {!st.installed && <p className="small muted">This copy runs from its source folder, so it doesn't update itself: pull the new version instead.</p>}
          {st.installed && !st.can_install && <p className="small muted">This version has no signed installer for this computer yet. Download it from the release page instead.</p>}
        </>
      )}
      <label className="bar small">
        <input type="checkbox" checked={st.check} onChange={(e) => void updates.setCheck(e.target.checked)} />
        Check for updates once a day
      </label>
      <p className="small muted">The check asks GitHub, where Pesa Ledger is published, for the latest version. Nothing about your money is sent. An update is installed only if it's signed by Pesa Ledger's publisher.</p>
    </div>
  );
}
