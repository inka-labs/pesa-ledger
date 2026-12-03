/** The year in review: everything about one year against the year before, in one place to read or print.
 *  For a year still running, both years are measured over the same months (January to the last month with
 *  figures), so the comparison is like for like. One-offs are left out of the comparisons and listed on their
 *  own: a car bought this year would otherwise read as a spending problem. */

import { Book, MONTHS_LONG, addMonths } from "./ledger";
import { healthChecks, type Check } from "./health";
import { money } from "./format";
import { tips, type Tip } from "./tips";
import type { Category, Totals, YM } from "./types";

export type Pair = { now: number; then: number };
export type CatMove = { c: Category; now: number; then: number; d: number };
export type MonthNote = { m: number; value: number };
export type HealthPair = { id: string; title: string; now: Check | null; then: Check | null };

export type YearReview = {
  y: number;
  /** months compared: January to `upto` of both years */
  upto: number;
  full: boolean;
  hasLastYear: boolean;
  totals: { income: Pair; saved: Pair; spent: Pair; left: Pair };
  savingsRate: { now: number | null; then: number | null };
  monthsInRed: { now: number; then: number };
  best: MonthNote | null;   // highest share of income saved
  costliest: MonthNote | null; // most spent
  up: CatMove[];
  down: CatMove[];
  newThisYear: CatMove[];
  budget: { months: number; within: number; over: { c: Category; by: number }[]; under: { c: Category; by: number }[] } | null;
  oneOffs: { c: Category; m: number; amount: number; note?: string }[];
  netWorth: { start: number; end: number; change: number; lastChange: number | null } | null;
  goals: { name: string; putIn: number; saved: number; target: number; reached: boolean }[];
  health: HealthPair[];
  entries: { count: number; days: number; places: { name: string; times: number; amount: number }[] } | null;
  next: Tip[];
  /** the year in one sentence */
  line: string;
};

const pc = (x: number) => `${Math.round(x * 100)}%`;
const change = (p: Pair) => (p.then ? (p.now - p.then) / Math.abs(p.then) : null);
const signed = (x: number | null) => (x == null ? "" : ` (${x >= 0 ? "+" : "−"}${pc(Math.abs(x))})`);

function lastMonthWith(book: Book, y: number): number {
  const last = book.lastDataMonth(y);
  return y < book.today.y && last ? 12 : last;
}

export function yearReview(book: Book, y: number): YearReview | null {
  const R = book.regular;
  const upto = lastMonthWith(book, y);
  if (!upto) return null;
  // a year still running is never "the whole year", even once December has figures
  const full = upto === 12 && y < book.today.y;
  const now = R.rangeTotals(y, 1, upto), then = R.rangeTotals(y - 1, 1, upto);
  const hasLastYear = then.has;
  const pair = (k: keyof Pick<Totals, "income" | "saved" | "spent" | "left">): Pair => ({ now: now[k], then: then[k] });
  const totals = { income: pair("income"), saved: pair("saved"), spent: pair("spent"), left: pair("left") };
  const rate = (t: Totals) => (t.income > 0 ? t.saved / t.income : null);

  const monthly = (yy: number) => Array.from({ length: upto }, (_, i) => ({ m: i + 1, t: R.monthTotals(yy, i + 1) })).filter((x) => x.t.has);
  const ms = monthly(y), msThen = monthly(y - 1);
  const withIncome = ms.filter((x) => x.t.income > 0);
  const best = withIncome.length ? withIncome.reduce((a, b) => (b.t.saved / b.t.income > a.t.saved / a.t.income ? b : a)) : null;
  const costliest = ms.length ? ms.reduce((a, b) => (b.t.spent > a.t.spent ? b : a)) : null;

  // categories that moved most against last year (money out), and the ones new this year
  const outCats = book.settings.cats.filter((c) => book.effectOf(c.id) === "out" && !c.oneoff);
  const moves = outCats.map((c) => ({ c, now: now.byCat[c.id] || 0, then: then.byCat[c.id] || 0 })).map((x) => ({ ...x, d: x.now - x.then }));
  const floor = Math.max(1000, now.spent * 0.005);
  const up = hasLastYear ? moves.filter((x) => x.then > 0 && x.d >= floor).sort((a, b) => b.d - a.d).slice(0, 5) : [];
  const down = hasLastYear ? moves.filter((x) => x.d <= -floor).sort((a, b) => a.d - b.d).slice(0, 5) : [];
  const newThisYear = hasLastYear ? moves.filter((x) => x.then === 0 && x.now >= floor).sort((a, b) => b.now - a.now).slice(0, 5) : [];

  // budget: months spending stayed within its budget, and the categories furthest over and under for the year
  let budget: YearReview["budget"] = null;
  if (book.hasAnyBudget(y)) {
    const months = ms.map((x) => book.spendingVsBudget(y, x.m)).filter((v) => v.budget > 0);
    const per = book.settings.cats.filter((c) => book.budgeted(c.id) && book.effectOf(c.id) === "out" && !c.oneoff).map((c) => {
      let b = 0, a = 0;
      for (let m = 1; m <= upto; m++) { b += book.planMonthly(y, m, c.id) ?? 0; a += book.actual(y, m, c.id) ?? 0; }
      return { c, b, a };
    }).filter((x) => x.b > 0);
    budget = {
      months: months.length,
      within: months.filter((v) => v.spent <= v.budget).length,
      over: per.filter((x) => x.a > x.b * 1.05).map((x) => ({ c: x.c, by: x.a - x.b })).sort((p, q) => q.by - p.by).slice(0, 4),
      under: per.filter((x) => x.a < x.b * 0.9).map((x) => ({ c: x.c, by: x.b - x.a })).sort((p, q) => q.by - p.by).slice(0, 4),
    };
  }

  const oneOffs: YearReview["oneOffs"] = [];
  for (let m = 1; m <= 12; m++)
    for (const c of book.settings.cats.filter((x) => x.oneoff)) {
      const a = book.actual(y, m, c.id);
      if (a) oneOffs.push({ c, m, amount: a, note: book.year(y)?.notes?.[String(m).padStart(2, "0")] });
    }

  // net worth from the end of last year to the end of this one (or now)
  const endYM: YM = { y, m: upto };
  const nwEnd = book.netWorth(endYM), nwStart = book.netWorth({ y: y - 1, m: 12 }), nwBefore = book.netWorth({ y: y - 2, m: 12 });
  const netWorth = nwEnd && nwStart ? {
    start: nwStart.total, end: nwEnd.total, change: nwEnd.total - nwStart.total,
    lastChange: nwBefore ? nwStart.total - nwBefore.total : null,
  } : null;

  // goals: what went in during the year, and where each stands
  const goals = book.settings.goals.map((g) => {
    let putIn = 0;
    for (let m = 1; m <= upto; m++) for (const cid of g.cats) putIn += book.actual(y, m, cid) ?? 0;
    for (const d of g.deposits ?? []) if (d.ym.startsWith(`${y}-`)) putIn += d.amount;
    const st = book.goal(g);
    return { name: g.name, putIn, saved: st.saved, target: g.target, reached: st.saved >= g.target };
  }).filter((g) => g.putIn > 0 || g.reached);

  // health as it read at the end of last year against now (or the end of this year)
  const bookAt = (ym: YM) => new Book(book.ledger, ym);
  const hNow = healthChecks(bookAt(full ? { y, m: 12 } : book.today));
  const hThen = hasLastYear ? healthChecks(bookAt({ y: y - 1, m: 12 })) : [];
  const ids = [...new Set([...hNow.map((c) => c.id), ...hThen.map((c) => c.id)])];
  const health = ids.map((id) => {
    const n = hNow.find((c) => c.id === id) ?? null, t = hThen.find((c) => c.id === id) ?? null;
    return { id, title: (n ?? t)!.title, now: n, then: t };
  });

  // expenses added one at a time: how many, on how many days, and the places named most
  const entries = (() => {
    let count = 0;
    const days = new Set<string>();
    const places = new Map<string, { name: string; times: number; amount: number }>();
    for (let m = 1; m <= 12; m++)
      for (const list of Object.values(book.year(y)?.entries?.[String(m).padStart(2, "0")] ?? {}))
        for (const e of list) {
          count++;
          if (e.day) days.add(`${m}-${e.day}`);
          const name = (e.note ?? "").trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{N}&'-]/gu, "");
          if (!name || name.length < 3 || /^\d/.test(name)) continue;
          const key = name.toLowerCase();
          const p = places.get(key) ?? { name: name[0].toUpperCase() + name.slice(1), times: 0, amount: 0 };
          p.times++; p.amount += e.amount;
          places.set(key, p);
        }
    return count ? { count, days: days.size, places: [...places.values()].filter((p) => p.times >= 2).sort((a, b) => b.times - a.times || b.amount - a.amount).slice(0, 5) } : null;
  })();

  // what to change next: today's tips when reviewing this year, nothing for a year long gone
  const next = y >= addMonths(book.today, -1).y ? tips(book).slice(0, 3) : [];

  const span = full ? String(y) : `January to ${MONTHS_LONG[upto - 1]} ${y}`;
  const sr = rate(now), srThen = rate(then);
  const rateText = sr != null ? `, ${pc(sr)} of it${srThen != null && hasLastYear ? ` (${pc(srThen)} the year before)` : ""}` : "";
  const line = `${span}: ${money(now.income)} came in${hasLastYear ? signed(change(totals.income)) : ""}, ${money(now.saved)} set aside${rateText}, `
    + `and ${money(now.spent)} spent${hasLastYear ? signed(change(totals.spent)) : ""}.`;

  return {
    y, upto, full, hasLastYear, totals,
    savingsRate: { now: sr, then: srThen },
    monthsInRed: { now: ms.filter((x) => x.t.left < 0).length, then: msThen.filter((x) => x.t.left < 0).length },
    best: best ? { m: best.m, value: best.t.saved / best.t.income } : null,
    costliest: costliest ? { m: costliest.m, value: costliest.t.spent } : null,
    up, down, newThisYear, budget, oneOffs, netWorth, goals, health, entries, next, line,
  };
}

/** The year to review by default: last year in January (this one has barely started), else this one. */
export function defaultReviewYear(book: Book): number {
  return book.today.m === 1 || !book.lastDataMonth(book.today.y) ? book.today.y - 1 : book.today.y;
}
