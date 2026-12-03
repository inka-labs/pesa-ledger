// The PIN lock (backend/pesa_ledger/lock.py): the lock screen, locking by itself after a while unused, and
// Settings → General → PIN lock. The server checks every request; this is the page's side of it.
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Lock as LockIcon } from "lucide-react";
import { api, type LockStatus } from "../api";
import { NAME } from "../brand";

let status: LockStatus | null = null;
const listeners = new Set<() => void>();
const publish = (next: LockStatus | null) => { status = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export const lockState = {
  async load() { try { publish(await api.lock()); } catch { /* an older server: no lock */ } },
  set: publish,
};
export function useLockStatus(): LockStatus | null {
  return useSyncExternalStore(subscribe, () => status);
}

const TOUCH_EVERY_MS = 60_000;
const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"] as const;

/** Lock by itself after `minutes` without a key press, click or scroll; while it's used, tell the server now
 *  and then so its own idle clock (the real lock) doesn't run out under someone reading a page. */
export function useIdleLock(on: boolean, minutes: number, onIdle: () => void) {
  const last = useRef(Date.now());
  const touched = useRef(Date.now());
  const idle = useRef(onIdle);
  idle.current = onIdle;
  useEffect(() => {
    if (!on) return;
    last.current = Date.now();
    const used = () => { last.current = Date.now(); };
    ACTIVITY.forEach((e) => window.addEventListener(e, used, { passive: true }));
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - last.current >= minutes * 60_000) idle.current();
      else if (last.current > touched.current && now - touched.current >= TOUCH_EVERY_MS) {
        touched.current = now;
        void api.lockTouch().catch(() => undefined);
      }
    }, 5_000);
    return () => { ACTIVITY.forEach((e) => window.removeEventListener(e, used)); window.clearInterval(timer); };
  }, [on, minutes]);
}

function PinInput({ value, onChange, label, autoFocus, id }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean; id?: string }) {
  return (
    <input id={id} className="pin-input" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]*" maxLength={8}
      aria-label={label} autoFocus={autoFocus} value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 8))} />
  );
}

/** The whole page while the ledger is locked: nothing of it shows, only the PIN box. */
export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    try {
      await api.unlock(pin);
      setError("");
      void lockState.load();
      onUnlocked();
    } catch (err) {
      setError((err as Error).message);
      setPin("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={submit}>
        <span className="lock-mark" aria-hidden><LockIcon size={22} /></span>
        <h1>{NAME} is locked</h1>
        <label className="lbl" htmlFor="unlock-pin">Enter your PIN</label>
        <PinInput id="unlock-pin" value={pin} onChange={(v) => { setPin(v); setError(""); }} label="PIN" autoFocus />
        {error && <div className="notice err" role="alert">{error}</div>}
        <button className="btn primary" type="submit" disabled={!pin || busy}>{busy ? "Checking…" : "Unlock"}</button>
        <button className="link small" type="button" onClick={() => setForgot((f) => !f)} aria-expanded={forgot}>Forgot your PIN?</button>
        {forgot && (
          <p className="small muted">
            On this computer, quit {NAME}, then delete <code>lock.json</code> from its data folder (<code>.pesa-ledger</code> in your
            home folder) and open it again. Your figures stay as they are. The PIN keeps others out of the ledger in the browser;
            whoever can sign in to this computer as you can do this, so lock the computer itself too.
          </p>
        )}
      </form>
    </div>
  );
}

/** Settings → General → PIN lock. */
export function PinPanel({ onLockNow }: { onLockNow: () => void }) {
  const st = useLockStatus();
  const [mode, setMode] = useState<"" | "set" | "change" | "remove">("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  useEffect(() => { if (!st) void lockState.load(); }, [st]);
  if (!st) return null;
  const [min, max] = st.digits;
  const reset = () => { setMode(""); setCurrent(""); setNext(""); setAgain(""); };
  const fail = (e: unknown) => setMsg({ err: true, text: (e as Error).message });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (mode === "remove") {
        publish(await api.removePin(current));
        setMsg({ text: "The PIN is off. The ledger opens without one." });
      } else {
        if (next.length < min) return setMsg({ err: true, text: `Use ${min} to ${max} digits.` });
        if (next !== again) return setMsg({ err: true, text: "The two PINs aren't the same." });
        publish(await api.setPin(next, mode === "change" ? current : undefined));
        setMsg({ text: mode === "change" ? "PIN changed. Other browsers need the new one." : `PIN set. ${NAME} asks for it when it opens, and locks after ${st.idle_minutes} minutes unused.` });
      }
      reset();
    } catch (err) { fail(err); }
  };
  return (
    <div className="panel">
      <div className="panel-h"><h3>PIN lock</h3>
        {st.set && <div className="end"><button className="btn" onClick={onLockNow}><LockIcon size={14} aria-hidden /> Lock now</button></div>}</div>
      <p className="small muted">
        {st.set
          ? "The ledger asks for your PIN when it opens, and locks itself when it isn't used for a while."
          : "For a computer others use too: the ledger asks for a PIN when it opens and locks itself when it isn't used for a while."}
        {" "}It keeps people out of the ledger in the browser; it doesn't encrypt the files.
      </p>
      {msg && <div className={`notice${msg.err ? " err" : ""}`} role={msg.err ? "alert" : "status"}>{msg.text}</div>}
      {mode ? (
        <form className="pin-form" onSubmit={save}>
          {(mode === "change" || mode === "remove") && (
            <label className="field"><span className="lbl">Current PIN</span><PinInput value={current} onChange={setCurrent} label="Current PIN" autoFocus /></label>
          )}
          {mode !== "remove" && (
            <>
              <label className="field"><span className="lbl">{mode === "change" ? "New PIN" : "PIN"} <span className="muted">({min}–{max} digits)</span></span>
                <PinInput value={next} onChange={setNext} label="New PIN" autoFocus={mode === "set"} /></label>
              <label className="field"><span className="lbl">The same again</span><PinInput value={again} onChange={setAgain} label="New PIN again" /></label>
            </>
          )}
          <div className="bar">
            <button className={`btn ${mode === "remove" ? "danger" : "primary"}`} type="submit">{mode === "set" ? "Set PIN" : mode === "change" ? "Change PIN" : "Turn the PIN off"}</button>
            <button className="btn ghost" type="button" onClick={() => { reset(); setMsg(null); }}>Cancel</button>
          </div>
        </form>
      ) : st.set ? (
        <>
          <label className="bar small">Lock after
            <select value={st.idle_minutes} onChange={(e) => api.setLockIdle(Number(e.target.value)).then(publish).catch(fail)}>
              {st.idle_choices.map((m) => <option key={m} value={m}>{m} minutes</option>)}
            </select>
            unused
          </label>
          <div className="bar">
            <button className="btn" onClick={() => { setMsg(null); setMode("change"); }}>Change PIN</button>
            <button className="btn ghost danger" onClick={() => { setMsg(null); setMode("remove"); }}>Turn off…</button>
          </div>
        </>
      ) : (
        <div className="bar"><button className="btn" onClick={() => { setMsg(null); setMode("set"); }}>Set a PIN</button></div>
      )}
    </div>
  );
}
