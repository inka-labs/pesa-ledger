/** Planning a month, guided: start from what's expected to come in, take a rule (50/30/20 and the others in
 *  allocation.ts), and propose a budget for every category from what's known about it: its budget if it has
 *  one, else its "every month" amount, else its usual month (the middle of its last three), else nothing. What's
 *  left unassigned is shown until every shilling has a job, and "the rest" can be put in one category. */

import { bucketOf, type Bucket, type Rule } from "./allocation";
import { usual } from "./insights";
import type { Book } from "./ledger";
import type { Category } from "./types";

export type PlanSource = "budget" | "repeat" | "usual" | "none";
export type PlanRow = { cat: Category; amount: number; source: PlanSource; bucket: string | null; usual: number };
export type BucketPlan = { bucket: Bucket; target: number; planned: number };
export type MonthPlan = { income: number; rows: PlanRow[]; buckets: BucketPlan[]; planned: number; unassigned: number };

/** Round a suggestion the way people budget: to the 100 (to the 10 under 1,000). */
export function roundBudget(v: number): number {
  if (v <= 0) return 0;
  return v < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
}

/** The categories a month's plan covers: money out and set aside, not archived, not one-off. */
export function planCats(book: Book): Category[] {
  return book.settings.cats.filter((c) => !c.archived && !c.oneoff && book.budgeted(c.id));
}

export function proposeMonthPlan(book: Book, y: number, m: number, rule: Rule | null): PlanRow[] {
  return planCats(book).map((c) => {
    const u = usual(book, { y, m }, c.id).amount;
    const bucket = rule ? bucketOf(book, rule, c.id) : null;
    const set = book.planMonthly(y, m, c.id);
    if (set != null && (book.planAnnual(y, c.id) != null || book.budgetOverride(y, m, c.id) != null)) return { cat: c, amount: set, source: "budget" as const, bucket, usual: u };
    if (c.repeat) return { cat: c, amount: c.repeat, source: "repeat" as const, bucket, usual: u };
    if (u > 0) return { cat: c, amount: roundBudget(u), source: "usual" as const, bucket, usual: u };
    return { cat: c, amount: 0, source: "none" as const, bucket, usual: u };
  });
}

/** The plan's totals: per bucket against the rule's share of income, and what's still without a job. */
export function summarise(income: number, rows: PlanRow[], rule: Rule | null): MonthPlan {
  const planned = rows.reduce((a, r) => a + r.amount, 0);
  const buckets = (rule?.buckets ?? []).map((b) => ({
    bucket: b,
    target: Math.round((b.pct / 100) * income),
    planned: rows.filter((r) => r.bucket === b.id).reduce((a, r) => a + r.amount, 0),
  }));
  return { income, rows, buckets, planned, unassigned: income - planned };
}

/** Put whatever is left (or over) into one category, so nothing is left without a job. */
export function giveTheRest(rows: PlanRow[], cid: string, unassigned: number): PlanRow[] {
  return rows.map((r) => (r.cat.id === cid ? { ...r, amount: Math.max(0, r.amount + unassigned) } : r));
}

/** Where "the rest" usually goes: the first savings category (money set aside), else the first one. */
export function restTarget(book: Book, rows: PlanRow[]): string | null {
  return rows.find((r) => book.effectOf(r.cat.id) === "aside")?.cat.id ?? rows[0]?.cat.id ?? null;
}
