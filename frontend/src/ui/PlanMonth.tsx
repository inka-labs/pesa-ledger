/** "Plan the month", guided (model/monthplan.ts): what's coming in, a rule to split it by, and a proposed budget
 *  for every category, adjusted until nothing is left without a job. Nothing changes until "Use this plan". */

import { useMemo, useState } from "react";
import { useApp } from "../context";
import { CUSTOM_ID, RULES, ruleById } from "../model/allocation";
import { setMonthOnly, setUsualBudget } from "../model/edit";
import { money } from "../model/format";
import { MONTHS, MONTHS_LONG, prevYM } from "../model/ledger";
import { giveTheRest, proposeMonthPlan, restTarget, summarise, type PlanRow, type PlanSource } from "../model/monthplan";
import { AmountInput } from "./bits";
import { Sheet } from "./Sheet";

const SOURCE: Record<PlanSource, string> = { budget: "your budget", repeat: "every month", usual: "your usual month", none: "" };

export function PlanMonth({ y, m, onClose }: { y: number; m: number; onClose: () => void }) {
  const { book, change, notify } = useApp();
  const t = book.monthTotals(y, m);
  const expected = book.expectedIncome();
  const [income, setIncome] = useState<number>(t.income > 0 ? t.income : Math.round(expected.amount));
  const savedRule = book.settings.allocation?.rule;
  const ruleChoices = [...RULES, ...(ruleById(book, CUSTOM_ID) ? [ruleById(book, CUSTOM_ID)!] : [])];
  const [ruleId, setRuleId] = useState<string>(savedRule && ruleById(book, savedRule) ? savedRule : "50-30-20");
  const rule = ruleById(book, ruleId);
  const [rows, setRows] = useState<PlanRow[]>(() => proposeMonthPlan(book, y, m, rule));
  // a new rule re-sorts the categories into its buckets, keeping the amounts
  const placed = useMemo(() => {
    const fresh = proposeMonthPlan(book, y, m, rule);
    return rows.map((r) => ({ ...r, bucket: fresh.find((f) => f.cat.id === r.cat.id)?.bucket ?? null }));
  }, [rows, rule, book, y, m]);
  const plan = summarise(income, placed, rule);
  const [restTo, setRestTo] = useState<string>(() => restTarget(book, rows) ?? "");
  const setAmount = (cid: string, v: number | null) => setRows((rs) => rs.map((r) => (r.cat.id === cid ? { ...r, amount: Math.max(0, v ?? 0) } : r)));
  const prev = prevYM({ y, m });

  const apply = () => {
    let n = 0;
    change((l) => {
      for (const r of plan.rows) {
        const now = book.planMonthly(y, m, r.cat.id);
        if ((now ?? 0) === r.amount && (now != null || r.amount === 0)) continue;
        if (now == null && r.amount === 0) continue;
        n++;
        if (book.budgetOverride(y, m, r.cat.id) != null) setMonthOnly(l, y, m, r.cat.id, r.amount);
        else setUsualBudget(l, y, r.cat.id, r.amount);
      }
    }, [`y:${y}`]);
    notify(n ? `${MONTHS_LONG[m - 1]}'s plan is set: ${n} budget${n === 1 ? "" : "s"} changed.` : "Nothing to change: the budget already matches this plan.", n > 0);
    onClose();
  };

  // categories by the rule's buckets (or one list without a rule), biggest first inside each
  const sections = rule
    ? [...rule.buckets.map((b) => ({ id: b.id, title: b.name, sub: `${b.pct}% · ${b.kind === "max" ? "at most" : b.kind === "min" ? "at least" : "about"} ${money((b.pct / 100) * income)}` })),
       { id: "", title: "Not in this rule", sub: "" }]
    : [{ id: "", title: "Categories", sub: "" }];
  const left = plan.unassigned;
  const tone = Math.abs(left) < 1 ? "good" : left > 0 ? "warn" : "bad";

  return (
    <Sheet title={`Plan ${MONTHS_LONG[m - 1]} ${y}`} onClose={onClose} onSubmit={() => undefined}
      footer={
        <div className="plan-foot">
          <div className={`plan-left ${tone}`} role="status">
            {tone === "good" ? <><b>Every shilling has a job.</b> <span className="muted">{money(plan.planned)} planned of {money(income)}</span></>
              : left > 0 ? <><b className="num">{money(left)}</b> without a job yet</>
              : <><b className="num">{money(-left)}</b> more than comes in</>}
          </div>
          {tone !== "good" && plan.rows.length > 0 && (
            <div className="bar small">
              <span>{left > 0 ? "Put it in" : "Take it from"}</span>
              <select value={restTo} aria-label={left > 0 ? "Put the rest in" : "Take it from"} onChange={(e) => setRestTo(e.target.value)}>
                {plan.rows.map((r) => <option key={r.cat.id} value={r.cat.id}>{r.cat.name}</option>)}
              </select>
              <button type="button" className="btn" disabled={!restTo} onClick={() => setRows((rs) => giveTheRest(rs, restTo, left))}>{left > 0 ? "Give it the rest" : "Take it out"}</button>
            </div>
          )}
          <div className="bar">
            <button type="button" className="btn primary" onClick={apply}>Use this plan</button>
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          </div>
        </div>
      }>
      <section className="plan-step">
        <span className="plan-n" aria-hidden>1</span>
        <div>
          <label className="lbl" htmlFor="plan-income">What's coming in</label>
          <AmountInput id="plan-income" value={income} label={`Income for ${MONTHS_LONG[m - 1]}`} onCommit={(v) => setIncome(Math.max(0, v ?? 0))} />
          <span className="small muted">
            {t.income > 0 ? `What's recorded for ${MONTHS[m - 1]} so far.` : expected.months ? `Your average over the last ${expected.months === 1 ? "month" : `${expected.months} months`} with income.` : "Type what you expect to come in."}
          </span>
        </div>
      </section>

      <section className="plan-step">
        <span className="plan-n" aria-hidden>2</span>
        <div>
          <label className="lbl" htmlFor="plan-rule">Split it by</label>
          <select id="plan-rule" value={ruleId} onChange={(e) => setRuleId(e.target.value)}>
            {ruleChoices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          {rule && <span className="small muted">{rule.idea}</span>}
          {plan.buckets.length > 0 && (
            <div className="plan-buckets">
              {plan.buckets.map((b) => {
                const share = b.target > 0 ? b.planned / b.target : 0;
                const off = b.bucket.kind === "max" ? b.planned > b.target * 1.02 : b.bucket.kind === "min" ? b.planned < b.target * 0.98 : Math.abs(b.planned - b.target) > b.target * 0.05;
                return (
                  <div key={b.bucket.id} className="plan-bucket" data-off={off ? "" : undefined}>
                    <span className="small"><b>{b.bucket.name}</b> <span className="muted">{b.bucket.pct}%</span></span>
                    <span className="plan-meter" aria-hidden><i style={{ width: `${Math.min(100, share * 100)}%` }} /></span>
                    <span className="small num">{money(b.planned)} <span className="muted">of {money(b.target)}</span></span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="plan-step">
        <span className="plan-n" aria-hidden>3</span>
        <div>
          <span className="lbl">Each category</span>
          <span className="small muted">Suggested from your budget, your "every month" amounts, or your usual month. Change any of them.</span>
          {sections.map((s) => {
            const list = placed.filter((r) => (r.bucket ?? "") === s.id).sort((a, b) => b.amount - a.amount);
            if (!list.length) return null;
            return (
              <div key={s.id || "none"} className="plan-sec">
                <div className="plan-sec-h"><b>{s.title}</b>{s.sub && <span className="muted small">{s.sub}</span>}</div>
                {list.map((r) => {
                  const last = book.actual(prev.y, prev.m, r.cat.id);
                  return (
                    <div key={r.cat.id} className="plan-row">
                      <span className="plan-name">{r.cat.name}
                        <span className="muted small">{SOURCE[r.source]}{r.source !== "usual" && r.usual > 0 ? `${SOURCE[r.source] ? " · " : ""}usually ${money(r.usual)}` : ""}{last != null ? ` · ${MONTHS[prev.m - 1]} ${money(last)}` : ""}</span>
                      </span>
                      <AmountInput value={r.amount || null} placeholder="–" label={`${r.cat.name} for ${MONTHS_LONG[m - 1]}`} onCommit={(v) => setAmount(r.cat.id, v)} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>
    </Sheet>
  );
}
