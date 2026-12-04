/** Health: is the money going where it should? Each check grades the last 12 months (one-offs left out)
 *  against a common rule of thumb, says why, and links to where to act. The panel at the bottom says
 *  which account is the emergency fund, which groups are essential costs, which category is rent, and this
 *  year's inflation. "Where to look first" (model/tips.ts) lists the changes that would free the most each month. */

import { useApp, type Tab, type View } from "../context";
import { healthChecks, healthStats, rentCategory, type Check, type CheckId, type Tone } from "../model/health";
import { money } from "../model/format";
import { tips, type Tip } from "../model/tips";
import type { HealthSettings, Ledger } from "../model/types";
import { EmptyState, GoLink, Swatch } from "../ui/bits";
import { CircleAlert, CircleCheck, HeartPulse, Info, Lightbulb, TriangleAlert } from "lucide-react";

const TONE: Record<Tone, { icon: React.ReactNode; label: string }> = {
  good: { icon: <CircleCheck size={13} strokeWidth={2.4} />, label: "Good" },
  warn: { icon: <CircleAlert size={13} strokeWidth={2.4} />, label: "Watch" },
  bad: { icon: <TriangleAlert size={13} strokeWidth={2.4} />, label: "Needs attention" },
  info: { icon: <Info size={13} strokeWidth={2.4} />, label: "For context" },
};

export function HealthView() {
  const { book, go } = useApp();
  const checks = healthChecks(book);
  const stats = healthStats(book);
  const count = (t: Tone) => checks.filter((c) => c.tone === t).length;
  const today = book.today;
  const firstNeg = stats.negative[0];
  const actions: Partial<Record<CheckId, { label: string; tab: Tab; patch?: Partial<View> }>> = {
    savings: { label: "See the year", tab: "year", patch: { yearView: today.y } },
    ef: { label: "Net worth", tab: "networth" },
    fixed: { label: "Budget", tab: "budget", patch: { planYear: today.y } },
    rent: { label: "Budget", tab: "budget", patch: { planYear: today.y } },
    growth: { label: "Compare years", tab: "compare", patch: { cmpA: today.y, cmpB: today.y - 1, cmpMetric: "spent", cmpSame: true, regular: true } },
    negative: firstNeg ? { label: `Open ${firstNeg.m}/${firstNeg.y}`, tab: "month", patch: { ...firstNeg } } : undefined,
    funds: { label: "Sinking funds", tab: "funds" },
    rule: { label: "Allocation", tab: "allocation" },
    debt: { label: "Net worth", tab: "networth" },
    networth: { label: "Net worth", tab: "networth" },
    fi: { label: "Net worth", tab: "networth" },
    earning: { label: "Compare years", tab: "compare", patch: { cmpA: today.y, cmpB: today.y - 1, cmpMetric: "income", cmpSame: true, regular: true } },
    sources: { label: "See the year", tab: "year", patch: { yearView: today.y } },
  };
  const needsSetup = checks.some((c) => c.setup);

  return (
    <>
      <div className="panel-h">
        <h2>Health</h2>
        <span className="muted">The last {stats.months} months against common rules of thumb, one-offs left out</span>
      </div>
      {!checks.length ? (
        <EmptyState icon={HeartPulse} title="Your money's health, once there's a month to look at" action={<button className="btn primary" onClick={() => go("month", { ...book.today })}>Record this month</button>}>
          Record a few months and this page checks them against common rules of thumb: how much you save, how long your emergency fund would last, whether rent and essentials fit your income.
        </EmptyState>
      ) : (
        <>
          <div className="health-sum">
            {(["bad", "warn", "good"] as const).map((t) => count(t) > 0 && (
              <span key={t} className={`hchip ${t}`}><span aria-hidden>{TONE[t].icon}</span> {count(t)} {TONE[t].label.toLowerCase()}</span>
            ))}
          </div>
          <Tips />
          <div className="health-grid">
            {[...checks].sort((a, b) => order(a) - order(b)).map((c) => {
              const act = actions[c.id];
              return (
                <article key={c.id} className={`hcard ${c.tone}`}>
                  <div className="hcard-h">
                    <span className={`hchip ${c.tone}`}><span aria-hidden>{TONE[c.tone].icon}</span> {TONE[c.tone].label}</span>
                    <h3>{c.title}</h3>
                  </div>
                  <div className="hval">{c.value}</div>
                  <p>{c.detail}</p>
                  <p className="small muted">Rule: {c.rule}</p>
                  <div className="bar">
                    {c.setup && <a className="btn" href="#health-setup">{c.setup}</a>}
                    {!c.setup && act && <GoLink onClick={() => go(act.tab, act.patch)}>{act.label}</GoLink>}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
      <HealthSetup open={needsSetup} essentialsAmount={stats.essentials} />
    </>
  );
}

const order = (c: Check) => ({ bad: 0, warn: 1, good: 2, info: 3 })[c.tone];

/** "Where to look first": the changes that would free the most, each with a link to where to make it. */
function Tips() {
  const { book, go } = useApp();
  const list = tips(book).slice(0, 5);
  if (!list.length) return null;
  const today = book.today;
  const act = (t: Tip): { label: string; run: () => void } => {
    if (t.kind === "interest" || t.kind === "ef") return { label: "Net worth", run: () => go("networth") };
    if (t.kind === "creep" && t.cid) return { label: "See it this month", run: () => go("month", { ...today, focusCat: t.cid }) };
    if (t.kind === "idle") return { label: "Plan next month", run: () => go("budget", { planYear: today.m === 12 ? today.y + 1 : today.y, planMonth: today.m === 12 ? 1 : today.m + 1 }) };
    return { label: "Budget", run: () => go("budget", { planYear: today.y }) };
  };
  const total = list.reduce((s, t) => s + t.monthly, 0);
  return (
    <section className="panel tips" aria-labelledby="tips-h">
      <div className="panel-h">
        <h3 id="tips-h"><Lightbulb size={16} aria-hidden /> Where to look first</h3>
        {total > 0 && <span className="muted small">Together these could free about <b className="num">{money(total)}</b> a month</span>}
      </div>
      <ol className="tip-list">
        {list.map((t) => {
          const a = act(t);
          return (
            <li key={`${t.kind}-${t.cid ?? t.aid ?? ""}`} className={`tip ${t.kind}`}>
              <div className="tip-body">
                <b>{t.title}</b>
                <p>{t.text}</p>
              </div>
              <div className="tip-side">
                {t.monthly > 0 ? <span className="tip-gain"><b className="num">{money(t.monthly)}</b><span className="muted small"> a month</span></span>
                  : t.once ? <span className="tip-gain"><b className="num">{money(t.once)}</b><span className="muted small"> once</span></span> : null}
                <GoLink onClick={a.run}>{a.label}</GoLink>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function HealthSetup({ open, essentialsAmount }: { open: boolean; essentialsAmount: number }) {
  const { book, change } = useApp();
  const h = book.settings.health ?? {};
  const outGroups = book.settings.groups.filter((g) => book.effectOfGroup(g) === "out");
  const essential = h.essential ?? outGroups.map((g) => g.id);
  const rent = rentCategory(book);
  const set = (patch: Partial<HealthSettings>) => change((l: Ledger) => { l.settings.health = { ...(l.settings.health ?? {}), ...patch }; }, ["settings"]);
  const toggle = (gid: string) => set({ essential: essential.includes(gid) ? essential.filter((x) => x !== gid) : [...essential, gid] });
  const accounts = book.accounts().filter((a) => !a.debt);
  return (
    <details className="panel hsetup" id="health-setup" open={open}>
      <summary><h3>What the checks use</h3><span className="muted small">Emergency fund, essential costs, rent and inflation</span></summary>
      <div className="form-grid">
        <label className="field"><span className="lbl">Emergency fund</span>
          <select value={h.ef ?? ""} onChange={(e) => set({ ef: e.target.value || null })}>
            <option value="">Choose…</option>
            {accounts.length > 0 && <optgroup label="Accounts (Net worth)">{accounts.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name}</option>)}</optgroup>}
            {book.settings.goals.length > 0 && <optgroup label="Goals">{book.settings.goals.map((g) => <option key={g.id} value={`g:${g.id}`}>{g.name}</option>)}</optgroup>}
          </select>
          <span className="small muted">An account uses its latest balance; a goal, what it has saved.</span>
        </label>
        <label className="field"><span className="lbl">Rent</span>
          <select value={h.rent ?? rent?.id ?? ""} onChange={(e) => set({ rent: e.target.value || null })}>
            <option value="">None</option>
            {book.settings.cats.filter((c) => book.effectOf(c.id) === "out" && !c.archived).map((c) => <option key={c.id} value={c.id}>{book.groups[c.group]?.name} · {c.name}</option>)}
          </select>
          <span className="small muted">Measured at next month's budget, or the latest figure.</span>
        </label>
        <label className="field"><span className="lbl">Inflation, last 12 months (%)</span>
          <input type="number" inputMode="decimal" step="0.1" min={-50} max={500} placeholder="e.g. 4.5" key={h.inflation ?? "none"}
            defaultValue={h.inflation ?? ""} aria-label="Inflation over the last 12 months, in percent"
            onBlur={(e) => { const v = e.target.value.trim() === "" ? null : Number(e.target.value); if (v === null || Number.isFinite(v)) set({ inflation: v == null ? null : Math.max(-50, Math.min(500, v)) }); }} />
          <span className="small muted">Kenya's is published each month by the KNBS (the consumer price index). It shows income growth in real terms.</span>
        </label>
      </div>
      <div className="field">
        <span className="lbl">Essential costs · about {money(essentialsAmount)} a month</span>
        <div className="pick-chips">
          {outGroups.map((g) => {
            const on = essential.includes(g.id);
            return <button type="button" key={g.id} className={`pick${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggle(g.id)}>{on && <span aria-hidden>✓ </span>}<Swatch g={g} /> {g.name}</button>;
          })}
        </div>
        <span className="small muted">The groups you'd still have to pay in a bad month. They size the emergency fund and the weak-month check.</span>
      </div>
    </details>
  );
}
