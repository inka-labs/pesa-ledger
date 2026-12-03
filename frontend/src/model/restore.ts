/** What restoring a backup would change: the ledger now against the backup, year by year and in its set-up, so
 *  nobody restores the wrong one blind. Pure, like the rest of model/. */

import { Book } from "./ledger";
import type { Ledger, MonthMap } from "./types";

export type YearChange = {
  year: string;
  /** what each side holds for the year (null: the year isn't there) */
  now: { income: number; spent: number; saved: number; months: number } | null;
  then: { income: number; spent: number; saved: number; months: number } | null;
  /** figures (actuals and budgets) that differ between the two */
  figures: number;
  /** notes that differ */
  notes: number;
};

export type RestoreChange = {
  years: YearChange[];
  /** names of categories only one side has */
  catsOnlyNow: string[];
  catsOnlyThen: string[];
  goalsNow: number;
  goalsThen: number;
  currencyNow: string | null;
  currencyThen: string | null;
  /** nothing at all would change */
  same: boolean;
};

function cells(map: MonthMap | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const [m, row] of Object.entries(map ?? {}))
    for (const [cid, v] of Object.entries(row ?? {})) if (v != null) out.set(`${m}/${cid}`, v);
  return out;
}

function differing(a: Map<string, number>, b: Map<string, number>): number {
  let n = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) n++;
  return n;
}

function side(book: Book, y: number) {
  const doc = book.year(y);
  if (!doc) return null;
  const t = book.rangeTotals(y, 1, 12);
  const months = Object.values(doc.actual ?? {}).filter((row) => Object.values(row ?? {}).some((v) => v != null)).length;
  return { income: t.income, spent: t.spent, saved: t.saved, months };
}

export function restoreChange(now: Ledger | null, then: Ledger | null): RestoreChange {
  const bNow = now ? new Book(now) : null;
  const bThen = then ? new Book(then) : null;
  const years = [...new Set([...Object.keys(now?.years ?? {}), ...Object.keys(then?.years ?? {})])].sort().reverse();
  const rows: YearChange[] = years.map((year) => {
    const y = Number(year);
    const a = now?.years[year], b = then?.years[year];
    const figures = differing(cells(a?.actual), cells(b?.actual)) + differing(cells(a?.budget), cells(b?.budget))
      + differing(new Map(Object.entries(a?.plan ?? {})), new Map(Object.entries(b?.plan ?? {})));
    const notesA = a?.notes ?? {}, notesB = b?.notes ?? {};
    const notes = [...new Set([...Object.keys(notesA), ...Object.keys(notesB)])].filter((m) => (notesA[m] ?? "") !== (notesB[m] ?? "")).length;
    return { year, now: bNow ? side(bNow, y) : null, then: bThen ? side(bThen, y) : null, figures, notes };
  });
  const names = (l: Ledger | null) => new Set((l?.settings.cats ?? []).filter((c) => !c.archived).map((c) => c.name));
  const cn = names(now), ct = names(then);
  const change: RestoreChange = {
    years: rows,
    catsOnlyNow: [...cn].filter((n) => !ct.has(n)).sort(),
    catsOnlyThen: [...ct].filter((n) => !cn.has(n)).sort(),
    goalsNow: now?.settings.goals.length ?? 0,
    goalsThen: then?.settings.goals.length ?? 0,
    currencyNow: now?.settings.currency ?? null,
    currencyThen: then?.settings.currency ?? null,
    same: false,
  };
  change.same = JSON.stringify(now) === JSON.stringify(then)
    || (rows.every((r) => r.figures === 0 && r.notes === 0 && !!r.now === !!r.then) && !change.catsOnlyNow.length && !change.catsOnlyThen.length
      && change.goalsNow === change.goalsThen && change.currencyNow === change.currencyThen
      && JSON.stringify(now?.settings) === JSON.stringify(then?.settings));
  return change;
}
