/** The year in review (model/yearreview.ts): the year against the one before, to read through once or print and
 *  keep. Everything compares the same months of both years; one-offs are listed on their own. */

import { useState } from "react";
import { FileSpreadsheet, Printer, Sparkles } from "lucide-react";
import { useApp } from "../context";
import { money } from "../model/format";
import { MONTHS, MONTHS_LONG } from "../model/ledger";
import { defaultReviewYear, yearReview, type CatMove } from "../model/yearreview";
import { Delta, EmptyState, GoLink, Kpi } from "../ui/bits";
import { downloadWorkbook } from "../ui/download";

const pc = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
const TONE = { good: "Good", warn: "Watch", bad: "Needs attention", info: "For context" } as const;

export function ReviewView() {
  const { book, go, notify } = useApp();
  const years = [...book.knownYears()].filter((y) => y <= book.today.y && book.lastDataMonth(y) > 0);
  const [y, setY] = useState(() => defaultReviewYear(book));
  const r = yearReview(book, y);
  const prev = y - 1;

  if (!r) {
    return (
      <>
        <div className="panel-h"><h2>Year in review</h2></div>
        <EmptyState icon={Sparkles} title="A year in review, once there's a year to look back on"
          action={<button className="btn primary" onClick={() => go("month", { ...book.today })}>Record this month</button>}>
          Record a few months and this page lays the year out against the one before: what came in, what went where, the budget,
          net worth, goals and health, ready to print.
        </EmptyState>
      </>
    );
  }
  const span = r.full ? String(y) : `Jan–${MONTHS[r.upto - 1]} ${y}`;
  const vs = r.full ? String(prev) : `Jan–${MONTHS[r.upto - 1]} ${prev}`;

  return (
    <div className="review">
      <div className="panel-h">
        <h2>{y} in review</h2>
        <span className="muted">{r.full ? `The whole year against ${prev}` : `January to ${MONTHS_LONG[r.upto - 1]}, against the same months of ${prev}`}. One-offs left out.</span>
        <div className="end no-print">
          <select aria-label="Year" value={y} onChange={(e) => setY(Number(e.target.value))}>
            {years.map((yy) => <option key={yy} value={yy}>{yy}</option>)}
          </select>
          <button className="btn" onClick={() => downloadWorkbook(book, y).catch((e) => notify(`The workbook couldn't be made: ${(e as Error).message}`))}>
            <FileSpreadsheet size={14} aria-hidden /> Workbook</button>
          <button className="btn" onClick={() => window.print()}><Printer size={14} aria-hidden /> Print or save as PDF</button>
        </div>
      </div>

      <p className="review-line">{r.line}</p>

      <div className="kpis">
        {(["income", "saved", "spent", "left"] as const).map((k, i) => (
          <Kpi key={k} label={{ income: "Came in", saved: "Set aside", spent: "Spent", left: "Left over" }[k]} value={r.totals[k].now} lead={i === 3}>
            {r.hasLastYear && <Delta cur={r.totals[k].now} prev={r.totals[k].then} upGood={k !== "spent"} label={String(prev)} />}
            {r.hasLastYear && <span className="muted">{money(r.totals[k].then)} in {prev}</span>}
          </Kpi>
        ))}
      </div>

      <div className="review-grid">
        <section className="panel rv-card">
          <h3>Saving</h3>
          <dl className="rv-facts">
            <Fact label="Share of income set aside" now={pc(r.savingsRate.now)} then={r.hasLastYear ? pc(r.savingsRate.then) : null} />
            <Fact label="Months that took more than came in" now={String(r.monthsInRed.now)} then={r.hasLastYear ? String(r.monthsInRed.then) : null} />
            {r.best && <Fact label="Best month for saving" now={`${MONTHS_LONG[r.best.m - 1]}, ${pc(r.best.value)}`} />}
            {r.costliest && <Fact label="Month that cost the most" now={`${MONTHS_LONG[r.costliest.m - 1]}, ${money(r.costliest.value)}`} />}
          </dl>
        </section>

        {r.hasLastYear && (r.up.length > 0 || r.down.length > 0 || r.newThisYear.length > 0) && (
          <section className="panel rv-card">
            <h3>What changed most</h3>
            <span className="small muted">Spending by category, {span} against {vs}</span>
            {r.up.length > 0 && <Moves title="Up" list={r.up} />}
            {r.down.length > 0 && <Moves title="Down" list={r.down} />}
            {r.newThisYear.length > 0 && <Moves title={`New in ${y}`} list={r.newThisYear} />}
          </section>
        )}

        {r.budget && (
          <section className="panel rv-card">
            <h3>The budget</h3>
            <p className="rv-big"><b className="num">{r.budget.within}</b> of {r.budget.months} months <span className="muted">kept spending within budget</span></p>
            {r.budget.over.length > 0 && <><span className="lbl">Over for the year</span>
              <ul className="rv-list">{r.budget.over.map((x) => <li key={x.c.id}><span>{x.c.name}</span><b className="num d-bad">+{money(x.by)}</b></li>)}</ul></>}
            {r.budget.under.length > 0 && <><span className="lbl">Under for the year</span>
              <ul className="rv-list">{r.budget.under.map((x) => <li key={x.c.id}><span>{x.c.name}</span><b className="num d-good">−{money(x.by)}</b></li>)}</ul></>}
          </section>
        )}

        {r.netWorth && (
          <section className="panel rv-card">
            <h3>Net worth</h3>
            <p className="rv-big"><span className="num">{money(r.netWorth.start)}</span> → <b className="num">{money(r.netWorth.end)}</b></p>
            <dl className="rv-facts">
              <Fact label={`Change in ${y}${r.full ? "" : " so far"}`} now={`${r.netWorth.change >= 0 ? "+" : "−"}${money(Math.abs(r.netWorth.change))}`}
                then={r.netWorth.lastChange == null ? null : `${r.netWorth.lastChange >= 0 ? "+" : "−"}${money(Math.abs(r.netWorth.lastChange))}`} thenLabel={`in ${prev}`} />
            </dl>
          </section>
        )}

        {r.goals.length > 0 && (
          <section className="panel rv-card">
            <h3>Goals</h3>
            <ul className="rv-goals">
              {r.goals.map((g) => (
                <li key={g.name}>
                  <span className="rv-goal-h"><b>{g.name}</b>{g.reached && <span className="hchip good">Reached</span>}</span>
                  <span className="rv-meter" aria-hidden><i style={{ width: `${Math.min(100, (g.saved / g.target) * 100)}%` }} /></span>
                  <span className="small muted">{money(g.putIn)} put in during {y}; {money(g.saved)} of {money(g.target)} now</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {r.entries && (
          <section className="panel rv-card">
            <h3>Expenses you added</h3>
            <p className="rv-big"><b className="num">{r.entries.count}</b> <span className="muted">expenses, on {r.entries.days} different days</span></p>
            {r.entries.places.length > 0 && <><span className="lbl">Named most</span>
              <ul className="rv-list">{r.entries.places.map((p) => <li key={p.name}><span>{p.name} <span className="muted small">× {p.times}</span></span><b className="num">{money(p.amount)}</b></li>)}</ul></>}
          </section>
        )}

        {r.oneOffs.length > 0 && (
          <section className="panel rv-card">
            <h3>One-offs</h3>
            <span className="small muted">Left out of the comparisons above</span>
            <ul className="rv-list">{r.oneOffs.map((o, i) => <li key={i}><span>{o.c.name} <span className="muted small">{MONTHS[o.m - 1]}</span></span><b className="num">{money(o.amount)}</b></li>)}</ul>
          </section>
        )}
      </div>

      {r.health.length > 0 && (
        <section className="panel rv-health">
          <div className="panel-h"><h3>Health, a year apart</h3><span className="muted small">Each check over the 12 months to the end of {prev}, and to {r.full ? `the end of ${y}` : "now"}</span></div>
          <div className="table-wrap">
            <table className="rv-table">
              <thead><tr><th>Check</th>{r.hasLastYear && <th>End of {prev}</th>}<th>{r.full ? `End of ${y}` : "Now"}</th></tr></thead>
              <tbody>
                {r.health.map((h) => (
                  <tr key={h.id}>
                    <td>{h.title}</td>
                    {r.hasLastYear && <td>{h.then ? <><span className="num">{h.then.value}</span> <span className={`hchip ${h.then.tone}`}>{TONE[h.then.tone]}</span></> : <span className="muted">–</span>}</td>}
                    <td>{h.now ? <><span className="num">{h.now.value}</span> <span className={`hchip ${h.now.tone}`}>{TONE[h.now.tone]}</span></> : <span className="muted">–</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {r.next.length > 0 && (
        <section className="panel rv-next">
          <div className="panel-h"><h3>For {y + 1}</h3><span className="muted small">What would free the most, from Health</span></div>
          <ol className="tip-list">
            {r.next.map((t) => (
              <li key={`${t.kind}-${t.cid ?? t.aid ?? ""}`} className="tip">
                <div className="tip-body"><b>{t.title}</b><p>{t.text}</p></div>
                <div className="tip-side">{t.monthly > 0 && <span className="tip-gain"><b className="num">{money(t.monthly)}</b><span className="muted small"> a month</span></span>}</div>
              </li>
            ))}
          </ol>
          <div className="bar no-print">
            <button className="btn primary" onClick={() => go("budget", { planYear: y + 1, planMonth: 1 })}>Plan January {y + 1}</button>
            <GoLink onClick={() => go("health")}>All of Health</GoLink>
          </div>
        </section>
      )}
      <p className="small muted print-only">Pesa Ledger · printed {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>
    </div>
  );
}

function Fact({ label, now, then, thenLabel = "the year before" }: { label: string; now: string; then?: string | null; thenLabel?: string }) {
  return (
    <div className="rv-fact">
      <dt>{label}</dt>
      <dd><b className="num">{now}</b>{then != null && <span className="muted small"> · {then} {thenLabel}</span>}</dd>
    </div>
  );
}

function Moves({ title, list }: { title: string; list: CatMove[] }) {
  return (
    <>
      <span className="lbl">{title}</span>
      <ul className="rv-list">
        {list.map((x) => (
          <li key={x.c.id}>
            <span>{x.c.name} <span className="muted small">{money(x.then)} → {money(x.now)}</span></span>
            <b className={`num ${x.d > 0 ? "d-bad" : "d-good"}`}>{x.d > 0 ? "+" : "−"}{money(Math.abs(x.d))}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

