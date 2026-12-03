import { describe, expect, it } from "vitest";
import { starterSettings } from "./example";
import { col, expensesCSV, field, figuresCSV, monthsCSV, toCSV, yearWorkbook } from "./exports";
import { Book, emptyYear, mk } from "./ledger";
import type { Ledger } from "./types";

const TODAY = { y: 2026, m: 12 };

/** 2025 in full, 2026 Jan–Nov: salary 100k, rent 30k, food 20k, savings 10k; a few expenses added by hand. */
function ledger(): Ledger {
  const years: Ledger["years"] = {};
  for (const y of [2025, 2026]) {
    const yd = emptyYear();
    for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) yd.actual[mk(m)] = { inc_0: 100_000, ess_0: 30_000, ess_4: 20_000, sav_0: 10_000 };
    yd.plan = { ess_0: 360_000, ess_4: 240_000 };
    years[String(y)] = yd;
  }
  years["2026"].entries = { "11": { ess_4: [{ amount: 2_350, note: "Naivas", day: 2 }, { amount: 450, note: "=cmd|' /C calc'!A0", day: 1 }] } };
  const settings = starterSettings();
  settings.accounts = [{ id: "mmf", name: "MMF", cats: ["sav_0"] }, { id: "loan", name: "Loan", debt: true, cats: [] }];
  years["2026"].balances = { "01": { mmf: 100_000, loan: 50_000 }, "11": { mmf: 200_000, loan: 20_000 } };
  return { settings, years };
}

describe("tidy CSVs", () => {
  it("quotes what needs it and keeps formula-looking text as text", () => {
    expect(field("Food, groceries")).toBe('"Food, groceries"');
    expect(field('say "hi"')).toBe('"say ""hi"""');
    expect(field("=1+1")).toBe("'=1+1");
    expect(field("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(field(-500)).toBe("-500");
    expect(field(null)).toBe("");
  });

  it("starts with a byte-order mark for Excel and ends lines the Windows way", () => {
    const t = toCSV(["a", "b"], [[1, "x"]]);
    expect(t.charCodeAt(0)).toBe(0xfeff);
    expect(t.slice(1)).toBe("a,b\r\n1,x\r\n");
  });

  it("has one row per month and category with a figure or a budget", () => {
    const lines = figuresCSV(new Book(ledger(), TODAY)).trimEnd().split("\r\n");
    expect(lines[0]).toBe("﻿period,year,month,group,type,category,actual,budget,one_off");
    expect(lines).toContain("2026-03,2026,3,Essentials,Money out,Rent,30000,30000,");
    expect(lines).toContain("2026-03,2026,3,Income,Money in,Salary,100000,,");
    // December 2026: budgets but no figures yet
    expect(lines).toContain("2026-12,2026,12,Essentials,Money out,Rent,,30000,");
  });

  it("totals each month and lists expenses by date, safely", () => {
    const months = monthsCSV(new Book(ledger(), TODAY)).trim().split("\r\n");
    expect(months[1]).toBe("2025-01,2025,1,100000,10000,50000,40000,0.1,");
    const ex = expensesCSV(new Book(ledger(), TODAY)).trim().split("\r\n");
    expect(ex[1]).toBe(`2026-11-01,2026,11,1,Essentials,Food & groceries,450,'=cmd|' /C calc'!A0`);
    expect(ex[2]).toBe("2026-11-02,2026,11,2,Essentials,Food & groceries,2350,Naivas");
  });
});

describe("the Excel workbook", () => {
  const wb = yearWorkbook(new Book(ledger(), TODAY), 2026);
  const sheet = (name: string) => wb.sheets.find((s) => s.name === name)!;

  it("has the sheets that have something to show", () => {
    expect(wb.filename).toBe("pesa-ledger-2026");
    expect(wb.sheets.map((s) => s.name)).toEqual(["Summary", "Month by month", "Categories", "Budget vs actual", "Net worth", "Expenses", "Health"]);
  });

  it("totals with formulas, in the right cells", () => {
    expect(col(1)).toBe("A");
    expect(col(26)).toBe("Z");
    expect(col(28)).toBe("AB");
    const mbm = sheet("Month by month");
    expect(mbm.rows[0].slice(0, 6)).toEqual(["Jan", 100000, 10000, 50000, { f: "B2-C2-D2" }, { f: 'IF(B2=0,"",C2/B2)' }]);
    expect(mbm.rows[12][1]).toEqual({ f: "SUM(B2:B13)" });
    const cats = sheet("Categories");
    const n = cats.rows.length - 3; // categories, then income / saved / spent totals
    const rent = cats.rows.findIndex((r) => r[1] === "Rent");
    expect(cats.rows[rent][15]).toEqual({ f: `SUM(D${rent + 2}:O${rent + 2})` });
    expect(cats.rows[rent][16]).toBe(360000);
    expect(cats.rows[n + 2][0]).toBe("Total money out");
    expect(cats.rows[n + 2][15]).toEqual({ f: `SUMIF($C$2:$C$${n + 1},"Money out",P2:P${n + 1})` });
  });

  it("compares the same months of last year on the summary", () => {
    const s = sheet("Summary");
    expect(s.columns[1].title).toBe("2026 (Jan–Nov)");
    expect(s.rows[0][2]).toBe(1_100_000); // 2025 Jan–Nov income
    expect(s.row_format).toEqual({ 4: "pct" });
  });

  it("works out net worth from assets and debts", () => {
    const nw = sheet("Net worth");
    expect(nw.columns.map((c) => c.title)).toEqual(["End of", "MMF", "Loan (owed)", "Assets", "Debts", "Net worth"]);
    expect(nw.rows[1]).toEqual(["Feb", 100000, 50000, { f: "SUM(B3:B3)" }, { f: "SUM(C3:C3)" }, { f: "D3-E3" }]);
  });
});
