/** Where money could work harder: concrete changes, each with what it frees a month, from the last few finished
 *  months (one-offs left out). Budgets that are never used up, budgets that are always passed, everyday
 *  spending that has crept up, money left without a job, interest paid on debts, and an emergency fund
 *  holding well past its target. One tip per category at most; the ones that free the most come first. */

import { money } from "./format";
import { addMonths, type Book } from "./ledger";
import { emergencyFund, efTargetMonths, healthStats, rentCategory } from "./health";
import { planCats, roundBudget } from "./monthplan";
import type { YM } from "./types";

export type TipKind = "interest" | "creep" | "slack" | "idle" | "ef" | "over";
export type Tip = {
  kind: TipKind;
  cid?: string;
  aid?: string;
  title: string;
  text: string;
  /** what it frees each month (0 when it's about making the budget real, not freeing money) */
  monthly: number;
  /** a sum that could be put to work once, not each month */
  once?: number;
};

// money() so "Hide amounts" covers these sentences too
const k = (v: number) => money(v);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pc = (x: number) => `${Math.round(x * 100)}%`;

/** The finished months before this one that have figures, newest first, at most `n`. */
function finished(book: Book, n: number): YM[] {
  const out: YM[] = [];
  for (let i = 1; i <= 24 && out.length < n; i++) {
    const p = addMonths(book.today, -i);
    if (book.regular.monthTotals(p.y, p.m).has) out.push(p);
  }
  return out;
}

export function tips(book: Book): Tip[] {
  const R = book.regular;
  const out: Tip[] = [];
  const taken = new Set<string>();
  const six = finished(book, 6);
  const rent = rentCategory(book)?.id;

  // interest a debt charged over the last 12 months (Net worth: balance growth beyond repayments)
  for (const a of book.accounts().filter((x) => x.debt)) {
    let paid = 0;
    for (let i = 0; i < 12; i++) { const p = addMonths(book.today, -i); const g = book.growth(p.y, p.m, a.id); if (g && g > 0) paid += g; }
    if (paid >= 500) out.push({
      kind: "interest", aid: a.id, title: `${a.name}: interest`, monthly: paid / 12,
      text: `${a.name} charged about ${k(paid)} in interest over the last 12 months. Paying it off sooner saves that for certain, which beats what most savings earn.`,
    });
  }

  const everyday = planCats(book).filter((c) => book.effectOf(c.id) === "out" && !c.fund && c.id !== rent);

  // everyday spending that has crept up: the last 3 months against the 9 before
  for (const c of everyday) {
    const recent = [1, 2, 3].map((i) => addMonths(book.today, -i)).map((p) => R.actual(p.y, p.m, c.id) ?? 0);
    const before = Array.from({ length: 9 }, (_, j) => addMonths(book.today, -(j + 4))).filter((p) => R.monthTotals(p.y, p.m).has).map((p) => R.actual(p.y, p.m, c.id) ?? 0);
    if (before.length < 4) continue;
    const now = mean(recent), then = mean(before);
    if (then > 0 && now >= then * 1.25 && now - then >= 1000) {
      taken.add(c.id);
      out.push({
        kind: "creep", cid: c.id, title: `${c.name} has crept up`, monthly: now - then,
        text: `${c.name} has gone from about ${k(then)} a month to ${k(now)} over the last 3 months (${pc(now / then - 1)} more). Back to ${k(then)} would free ${k(now - then)} a month.`,
      });
    }
  }

  // budgets never used up, and budgets always passed, over the last six finished months
  for (const c of everyday) {
    if (taken.has(c.id)) continue;
    const rows = six.map((p) => ({ b: book.planMonthly(p.y, p.m, c.id) ?? 0, a: R.actual(p.y, p.m, c.id) ?? 0 })).filter((r) => r.b > 0);
    if (rows.length < 4) continue;
    const B = mean(rows.map((r) => r.b)), A = mean(rows.map((r) => r.a));
    const under = rows.filter((r) => r.a <= r.b * 0.7).length, over = rows.filter((r) => r.a > r.b * 1.05).length;
    if (under >= Math.ceil(rows.length * 0.66)) {
      const fit = roundBudget(A * 1.1);
      if (B - fit >= 500) {
        taken.add(c.id);
        out.push({
          kind: "slack", cid: c.id, title: `${c.name}: budget to spare`, monthly: B - fit,
          text: `${c.name} is budgeted about ${k(B)} a month but has cost about ${k(A)} over the last ${rows.length} months. A budget of ${k(fit)} still leaves room, and frees ${k(B - fit)} a month for savings.`,
        });
      }
    } else if (over >= Math.ceil(rows.length * 0.66) && A - B >= 500) {
      taken.add(c.id);
      out.push({
        kind: "over", cid: c.id, title: `${c.name}: budget too low`, monthly: 0,
        text: `${c.name} went over its budget in ${over} of the last ${rows.length} months, by about ${k(A - B)}. Set it near what it costs (${k(roundBudget(A))}) and take the difference from somewhere else, so the plan holds.`,
      });
    }
  }

  // money left over without a job, over the last three finished months
  const three = six.slice(0, 3);
  if (three.length === 3) {
    const t = three.map((p) => R.monthTotals(p.y, p.m));
    const left = mean(t.map((x) => x.left)), income = mean(t.map((x) => x.income)), saved = mean(t.map((x) => x.saved));
    if (income > 0 && left >= 1000 && left >= income * 0.03) out.push({
      kind: "idle", title: "Money without a job", monthly: left,
      text: `About ${k(left)} a month has been left over, not spent or set aside, over the last 3 months. Setting it aside when the month starts would take your savings rate from ${pc(saved / income)} to ${pc((saved + left) / income)}.`,
    });
  }

  // an emergency fund well past its target: the extra could earn more invested
  const ef = emergencyFund(book);
  if (ef) {
    const s = healthStats(book);
    const target = efTargetMonths(s.cv) * s.essentials;
    const extra = ef.amount - target - 3 * s.essentials;
    if (s.essentials > 0 && extra >= 10000) out.push({
      kind: "ef", title: `${ef.name}: more than it needs`, monthly: 0, once: ef.amount - target,
      text: `${ef.name} holds ${k(ef.amount)}, ${(ef.amount / s.essentials).toFixed(1)} months of essentials against a target of ${efTargetMonths(s.cv)}. The ${k(ef.amount - target)} above the target could be invested for more growth.`,
    });
  }

  // freeing tips by what they free, then the one-off sum, then the budgets to make real
  const order: Record<TipKind, number> = { interest: 0, creep: 0, slack: 0, idle: 0, ef: 1, over: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.monthly - a.monthly);
}
