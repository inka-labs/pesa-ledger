/** Downloads for spreadsheets: an Excel workbook of one year (written by the server, backend/pesa_ledger/
 *  workbook.py, from the tables worked out here) and tidy CSVs of every year, one row per figure, ready for
 *  a pivot table or pandas. The figures and the budget rules stay in one place: the Book. */

import { EFFECTS, MONTHS, mk } from "./ledger";
import type { Book } from "./ledger";
import { healthChecks } from "./health";
import type { Effect } from "./types";

export type Cell = number | string | null | { f: string };
export type Column = { title: string; format?: "text" | "money" | "pct" | "num" | "int"; width?: number };
export type SheetSpec = {
  name: string; columns: Column[]; rows: Cell[][];
  /** rows (0 = the first under the header) shown as totals */
  totals?: number[];
  /** rows whose numbers read differently from their columns */
  row_format?: Record<number, NonNullable<Column["format"]>>;
  freeze_cols?: number; filter?: boolean; note?: string;
};
export type WorkbookSpec = { filename: string; sheets: SheetSpec[] };

const TYPE: Record<Effect, string> = Object.fromEntries(EFFECTS.map((e) => [e.id, e.label])) as Record<Effect, string>;
const money2 = (v: number) => Math.round(v * 100) / 100;
/** Every year with anything in it, oldest first. */
const yearsUp = (book: Book) => [...book.knownYears()].sort((a, b) => a - b);

/** Column letter: 1 -> A, 27 -> AA. */
export function col(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const q = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;

/** The months of `y` the figures cover: all twelve for a past year, up to the last month with figures for this
 *  one (as the Year page does), so "against last year" compares the same months. */
function monthsOf(book: Book, y: number): number {
  return y < book.today.y ? 12 : book.lastDataMonth(y);
}

/** Categories in the order the pages show them: by group, then as listed. */
function orderedCats(book: Book) {
  return book.settings.groups.flatMap((g) => book.settings.cats.filter((c) => c.group === g.id && book.effectOf(c.id) !== "none"));
}

export function yearWorkbook(book: Book, y: number): WorkbookSpec {
  const upto = Math.max(1, monthsOf(book, y) || 12);
  const sheets: SheetSpec[] = [];

  // Month by month: rows 2–13 are January–December, row 14 the totals
  const MBM = "Month by month";
  const mbm: Cell[][] = [];
  for (let m = 1; m <= 12; m++) {
    const t = book.monthTotals(y, m);
    const r = m + 1;
    const plan = book.planRange(y, m, m);
    mbm.push(t.has
      ? [MONTHS[m - 1], money2(t.income), money2(t.saved), money2(t.spent), { f: `B${r}-C${r}-D${r}` }, { f: `IF(B${r}=0,"",C${r}/B${r})` },
         plan.has ? money2(plan.saved + plan.spent) : null, t.oneOff.any ? money2(t.oneOff.income + t.oneOff.saved + t.oneOff.spent) : null]
      : [MONTHS[m - 1], null, null, null, null, null, plan.has ? money2(plan.saved + plan.spent) : null, null]);
  }
  mbm.push(["Total", { f: "SUM(B2:B13)" }, { f: "SUM(C2:C13)" }, { f: "SUM(D2:D13)" }, { f: "B14-C14-D14" }, { f: `IF(B14=0,"",C14/B14)` }, { f: "SUM(G2:G13)" }, { f: "SUM(H2:H13)" }]);
  const mbmSheet: SheetSpec = {
    name: MBM,
    columns: [{ title: "Month" }, { title: "Income", format: "money" }, { title: "Saved", format: "money" }, { title: "Spent", format: "money" },
      { title: "Left", format: "money" }, { title: "Savings rate", format: "pct" }, { title: "Budget (save + spend)", format: "money" }, { title: "Of which one-off", format: "money" }],
    rows: mbm, totals: [12],
    note: `${y}. Left is income − saved − spent. One-offs are included in the figures; the last column says how much of each month was one-off.`,
  };

  // Categories: one row per category, January–December, total, budget, left of budget; totals by type below
  const cats = orderedCats(book);
  const CAT = "Categories";
  const catRows: Cell[][] = cats.map((c, i) => {
    const r = i + 2;
    const months = Array.from({ length: 12 }, (_, j) => { const v = book.actual(y, j + 1, c.id); return v == null ? null : money2(v); });
    const budget = book.effectOf(c.id) === "in" ? null : book.planYear(y, c.id);
    return [book.groups[c.group]?.name ?? "", c.name, TYPE[book.effectOf(c.id)], ...months, { f: `SUM(D${r}:O${r})` },
      budget == null ? null : money2(budget), budget == null ? null : { f: `Q${r}-P${r}` }];
  });
  const last = cats.length + 1;
  const byType = (["in", "aside", "out"] as Effect[]).map((e) => [
    `Total ${TYPE[e].toLowerCase()}`, "", "",
    ...Array.from({ length: 14 }, (_, j) => { const L = col(4 + j); return cats.length ? { f: `SUMIF($C$2:$C$${last},"${TYPE[e]}",${L}2:${L}${last})` } : 0; }),
    e === "in" ? null : cats.length ? { f: `Q${last + (e === "aside" ? 2 : 3)}-P${last + (e === "aside" ? 2 : 3)}` } : null,
  ] as Cell[]);
  const catSheet: SheetSpec = {
    name: CAT,
    columns: [{ title: "Group" }, { title: "Category" }, { title: "Type" }, ...MONTHS.map((m) => ({ title: m, format: "money" as const })),
      { title: "Total", format: "money" }, { title: "Budget", format: "money" }, { title: "Left of budget", format: "money" }],
    rows: [...catRows, ...byType], totals: [cats.length, cats.length + 1, cats.length + 2], freeze_cols: 2, filter: true,
    note: "Income isn't budgeted. Left of budget is negative when a category went over.",
  };

  // Budget against what happened, to date
  const BVA = "Budget vs actual";
  const bvaCats = cats.filter((c) => book.budgeted(c.id));
  const bvaRows: Cell[][] = bvaCats.map((c, i) => {
    const r = i + 2;
    let b = 0, a = 0;
    for (let m = 1; m <= upto; m++) { b += book.planMonthly(y, m, c.id) ?? 0; a += book.actual(y, m, c.id) ?? 0; }
    return [book.groups[c.group]?.name ?? "", c.name, money2(b), money2(a), { f: `C${r}-D${r}` }, { f: `IF(C${r}=0,"",D${r}/C${r})` }];
  });
  const bl = bvaCats.length + 1;
  if (bvaCats.length) bvaRows.push(["Total", "", { f: `SUM(C2:C${bl})` }, { f: `SUM(D2:D${bl})` }, { f: `C${bl + 1}-D${bl + 1}` }, { f: `IF(C${bl + 1}=0,"",D${bl + 1}/C${bl + 1})` }]);
  const bvaSheet: SheetSpec = {
    name: BVA,
    columns: [{ title: "Group" }, { title: "Category" }, { title: `Budget Jan–${MONTHS[upto - 1]}`, format: "money" }, { title: `Actual Jan–${MONTHS[upto - 1]}`, format: "money" },
      { title: "Left", format: "money" }, { title: "Used", format: "pct" }],
    rows: bvaRows, totals: bvaCats.length ? [bvaCats.length] : [], freeze_cols: 2, filter: bvaCats.length > 0,
    note: "Saving and spending categories. Used over 100% means over budget.",
  };

  // Summary: this year against the same months of the one before
  const SUM = "Summary";
  const now = book.rangeTotals(y, 1, upto), then = book.rangeTotals(y - 1, 1, upto);
  const ref = (c: string) => ({ f: `${q(CAT)}!${c}` });
  const sumCol = (row: number) => `P${row}`; // the Total column in Categories
  const typeRow = (e: Effect) => last + 1 + ["in", "aside", "out"].indexOf(e);
  const sRows: Cell[][] = [
    ["Income", ref(sumCol(typeRow("in"))), money2(then.income)],
    ["Saved", ref(sumCol(typeRow("aside"))), money2(then.saved)],
    ["Spent", ref(sumCol(typeRow("out"))), money2(then.spent)],
    ["Left", { f: "B2-B3-B4" }, { f: "C2-C3-C4" }],
    ["Savings rate", { f: `IF(B2=0,"",B3/B2)` }, { f: `IF(C2=0,"",C3/C2)` }],
  ];
  const groupRows = book.settings.groups.filter((g) => book.effectOfGroup(g) !== "none" && ((now.byGroup[g.id] || 0) || (then.byGroup[g.id] || 0)));
  for (const g of groupRows) sRows.push([g.name, money2(now.byGroup[g.id] || 0), money2(then.byGroup[g.id] || 0)]);
  sRows.forEach((r, i) => {
    const n = i + 2;
    if (i === 4) r.push({ f: `IF(OR(B${n}="",C${n}=""),"",B${n}-C${n})` }, null); // the change in points
    else r.push({ f: `B${n}-C${n}` }, { f: `IF(C${n}=0,"",(B${n}-C${n})/ABS(C${n}))` });
  });
  const span = upto === 12 ? "" : ` (Jan–${MONTHS[upto - 1]})`;
  const sumSheet: SheetSpec = {
    name: SUM,
    columns: [{ title: "" }, { title: `${y}${span}`, format: "money" }, { title: `${y - 1}${span}`, format: "money" }, { title: "Change", format: "money" }, { title: "Change %", format: "pct" }],
    rows: sRows, totals: [3], row_format: { 4: "pct" },
    note: `${upto === 12 ? `${y} against ${y - 1}` : `January to ${MONTHS[upto - 1]} of each year, so the two compare like for like`}. Rows after the savings rate are groups.`,
  };
  sheets.push(sumSheet, mbmSheet, catSheet, bvaSheet);

  // Net worth: each account's balance at the end of each month (carried forward), assets − debts
  const accounts = book.accounts(true).filter((a) => Array.from({ length: 12 }, (_, j) => book.balance(y, j + 1, a.id)).some((v) => v != null) || book.balanceAsOf({ y, m: 1 }, a.id));
  if (accounts.length) {
    const assets = accounts.filter((a) => !a.debt), debts = accounts.filter((a) => a.debt);
    const all = [...assets, ...debts];
    const nAsset = assets.length, nAll = all.length;
    const rows: Cell[][] = [];
    for (let m = 1; m <= upto; m++) {
      const r = m + 1;
      const vals = all.map((a) => { const b = book.balanceAsOf({ y, m }, a.id); return b ? money2(b.value) : null; });
      const aCol = col(nAll + 2), dCol = col(nAll + 3);
      rows.push([MONTHS[m - 1], ...vals,
        nAsset ? { f: `SUM(B${r}:${col(nAsset + 1)}${r})` } : 0,
        debts.length ? { f: `SUM(${col(nAsset + 2)}${r}:${col(nAll + 1)}${r})` } : 0,
        { f: `${aCol}${r}-${dCol}${r}` }]);
    }
    sheets.push({
      name: "Net worth",
      columns: [{ title: "End of" }, ...assets.map((a) => ({ title: a.name, format: "money" as const })), ...debts.map((a) => ({ title: `${a.name} (owed)`, format: "money" as const })),
        { title: "Assets", format: "money" }, { title: "Debts", format: "money" }, { title: "Net worth", format: "money" }],
      rows, note: "A month without a new balance carries the last one forward.",
    });
  }

  // Expenses added one at a time
  const ex: Cell[][] = [];
  for (let m = 1; m <= 12; m++) {
    const byCat = book.year(y)?.entries?.[mk(m)] ?? {};
    for (const [cid, list] of Object.entries(byCat)) {
      const c = book.cats[cid];
      for (const e of list) ex.push([e.day ? `${y}-${mk(m)}-${String(e.day).padStart(2, "0")}` : `${y}-${mk(m)}`, c ? book.groups[c.group]?.name ?? "" : "", c?.name ?? cid, money2(e.amount), e.note ?? ""]);
    }
  }
  if (ex.length) {
    ex.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    sheets.push({
      name: "Expenses", columns: [{ title: "Date" }, { title: "Group" }, { title: "Category" }, { title: "Amount", format: "money" }, { title: "Note" }],
      rows: [...ex, ["Total", "", "", { f: `SUM(D2:D${ex.length + 1})` }, ""]], totals: [ex.length], filter: true, freeze_cols: 0,
    });
  }

  // Health, as it reads now
  if (y === book.today.y) {
    const checks = healthChecks(book);
    if (checks.length) sheets.push({
      name: "Health",
      columns: [{ title: "Check" }, { title: "Status" }, { title: "Figure" }, { title: "What it means", width: 70 }, { title: "Rule", width: 50 }],
      rows: checks.map((c) => [c.title, { good: "Good", warn: "Watch", bad: "Needs attention", info: "For context" }[c.tone], c.value, c.detail, c.rule]),
      freeze_cols: 1, note: `As it read on ${new Date().toISOString().slice(0, 10)}: the last 12 months, one-offs left out.`,
    });
  }
  return { filename: `pesa-ledger-${y}`, sheets };
}

// Tidy CSVs --------------------------------------------------------------------------------------------

/** A CSV field: quoted when needed; text that a spreadsheet would run as a formula is kept as text. */
export function field(v: string | number | null | undefined): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(money2(v)) : "";
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** With a byte-order mark, so Excel reads names like "Café" right. */
export function toCSV(header: string[], rows: (string | number | null)[][]): string {
  return "﻿" + [header.join(","), ...rows.map((r) => r.map(field).join(","))].join("\r\n") + "\r\n";
}

/** Every month and category with a figure or a budget: one row each. */
export function figuresCSV(book: Book): string {
  const rows: (string | number | null)[][] = [];
  for (const y of yearsUp(book)) {
    for (let m = 1; m <= 12; m++) {
      for (const c of orderedCats(book)) {
        const a = book.actual(y, m, c.id);
        const b = book.budgeted(c.id) ? book.planMonthly(y, m, c.id) : null;
        if (a == null && b == null) continue;
        const one = book.oneOffPart(y, m, c.id);
        rows.push([`${y}-${mk(m)}`, y, m, book.groups[c.group]?.name ?? "", TYPE[book.effectOf(c.id)], c.name, a, b, one || null]);
      }
    }
  }
  return toCSV(["period", "year", "month", "group", "type", "category", "actual", "budget", "one_off"], rows);
}

/** Each month's totals. */
export function monthsCSV(book: Book): string {
  const rows: (string | number | null)[][] = [];
  for (const y of yearsUp(book))
    for (let m = 1; m <= 12; m++) {
      const t = book.monthTotals(y, m);
      if (!t.has) continue;
      rows.push([`${y}-${mk(m)}`, y, m, t.income, t.saved, t.spent, t.left, t.income ? Math.round((t.saved / t.income) * 1000) / 1000 : null, t.oneOff.any ? t.oneOff.income + t.oneOff.saved + t.oneOff.spent : null]);
    }
  return toCSV(["period", "year", "month", "income", "saved", "spent", "left", "savings_rate", "one_off"], rows);
}

/** Every expense added one at a time. */
export function expensesCSV(book: Book): string {
  const rows: (string | number | null)[][] = [];
  for (const y of yearsUp(book))
    for (let m = 1; m <= 12; m++)
      for (const [cid, list] of Object.entries(book.year(y)?.entries?.[mk(m)] ?? {})) {
        const c = book.cats[cid];
        for (const e of list) rows.push([e.day ? `${y}-${mk(m)}-${String(e.day).padStart(2, "0")}` : "", y, m, e.day ?? null, c ? book.groups[c.group]?.name ?? "" : "", c?.name ?? cid, e.amount, e.note ?? ""]);
      }
  rows.sort((a, b) => (Number(a[1]) - Number(b[1])) || (Number(a[2]) - Number(b[2])) || (Number(a[3] ?? 0) - Number(b[3] ?? 0)));
  return toCSV(["date", "year", "month", "day", "group", "category", "amount", "note"], rows);
}

/** Every balance recorded on Net worth (as recorded, not carried forward). */
export function balancesCSV(book: Book): string {
  const rows: (string | number | null)[][] = [];
  for (const y of yearsUp(book))
    for (let m = 1; m <= 12; m++)
      for (const a of book.accounts(true)) {
        const v = book.balance(y, m, a.id);
        if (v != null) rows.push([`${y}-${mk(m)}`, y, m, a.name, a.debt ? "debt" : "asset", v]);
      }
  return toCSV(["period", "year", "month", "account", "kind", "balance"], rows);
}
