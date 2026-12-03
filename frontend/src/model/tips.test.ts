import { describe, expect, it } from "vitest";
import { starterSettings } from "./example";
import { debtCats, healthChecks, yearsTo } from "./health";
import { Book, emptyYear, mk } from "./ledger";
import { setAmountsHidden } from "./format";
import { tips } from "./tips";
import type { Ledger } from "./types";

const TODAY = { y: 2026, m: 12 };

/** 2025 and Jan–Nov 2026: salary 100k (110k in 2026), side income 10k, rent 30k, food 20k, transport 5k,
 *  savings 10k, a loan repayment 15k a month. Food is budgeted 30k a month all along. */
function ledger(): Ledger {
  const settings = starterSettings();
  settings.cats.push({ id: "loan", name: "Car loan", group: "ess" });
  const years: Ledger["years"] = {};
  for (const y of [2025, 2026]) {
    const yd = emptyYear();
    const last = y === 2026 ? 11 : 12;
    for (let m = 1; m <= last; m++) {
      yd.actual[mk(m)] = { inc_0: y === 2026 ? 110_000 : 100_000, inc_1: 10_000, ess_0: 30_000, ess_4: 20_000, ess_5: 5_000, sav_0: 10_000, loan: 15_000 };
    }
    yd.plan = { ess_0: 360_000, ess_4: 360_000, ess_5: 60_000, sav_0: 120_000, loan: 180_000 };
    years[String(y)] = yd;
  }
  return { settings, years };
}

const check = (l: Ledger, id: string) => healthChecks(new Book(l, TODAY)).find((c) => c.id === id);

describe("the new health checks", () => {
  it("finds debt repayments by name and grades them against income", () => {
    const l = ledger();
    expect(debtCats(new Book(l, TODAY))).toEqual(["loan"]);
    const c = check(l, "debt")!;
    expect(c.value).toBe("13%"); // 15k of 120k
    expect(c.tone).toBe("good");
  });

  it("compares income with last year, in real terms once inflation is known", () => {
    const l = ledger();
    expect(check(l, "earning")).toMatchObject({ value: "+9%", tone: "info" }); // 120k against 110k
    l.settings.health = { inflation: 12 };
    expect(check(l, "earning")).toMatchObject({ value: "−3% real", tone: "warn" });
  });

  it("says how much of the income comes from one source", () => {
    expect(check(ledger(), "sources")!.value).toBe("92% from one");
  });

  it("measures net worth and years of spending once balances are recorded", () => {
    const l = ledger();
    l.settings.accounts = [{ id: "mmf", name: "MMF", cats: ["sav_0"] }];
    l.years["2025"].balances = { "12": { mmf: 500_000 } };
    l.years["2026"].balances = { "11": { mmf: 620_000 } };
    const nw = check(l, "networth")!;
    expect(nw.value).toBe("+120,000");
    expect(nw.tone).toBe("good");
    const fi = check(l, "fi")!;
    expect(fi.value).toBe("0.7 years"); // 620k against 70k × 12 = 840k spent a year
  });

  it("counts years to 25 times spending with compound growth", () => {
    expect(yearsTo(100, 100, 10)).toBe(0);
    expect(yearsTo(100, 0, 10, 0)).toBe(10);
    expect(yearsTo(100, 0, 0)).toBe(Infinity);
    expect(yearsTo(1_000, 0, 100, 0.05)).toBeCloseTo(8.31, 1);
  });

  it("hides the amounts in its sentences too", () => {
    setAmountsHidden(true);
    try {
      expect(check(ledger(), "debt")!.detail).not.toMatch(/\d{2},\d{3}/);
    } finally {
      setAmountsHidden(false);
    }
  });
});

describe("tips", () => {
  it("finds a budget that's never used up and what lowering it frees", () => {
    const t = tips(new Book(ledger(), TODAY)).find((x) => x.cid === "ess_4")!;
    expect(t.kind).toBe("slack");
    expect(t.monthly).toBe(30_000 - 22_000); // budget 30k, costs 20k: 22k still leaves room
  });

  it("finds spending that has crept up, ahead of its budget", () => {
    const l = ledger();
    for (const m of [9, 10, 11]) l.years["2026"].actual[mk(m)].ess_5 = 9_000;
    const t = tips(new Book(l, TODAY)).find((x) => x.cid === "ess_5")!;
    expect(t.kind).toBe("creep");
    expect(t.monthly).toBe(4_000);
  });

  it("finds a budget that's always passed", () => {
    const l = ledger();
    l.years["2026"].plan.ess_5 = 24_000; // 2k a month against 5k spent
    const t = tips(new Book(l, TODAY)).find((x) => x.cid === "ess_5")!;
    expect(t).toMatchObject({ kind: "over", monthly: 0 });
  });

  it("finds money left without a job", () => {
    const t = tips(new Book(ledger(), TODAY)).find((x) => x.kind === "idle")!;
    expect(t.monthly).toBe(40_000); // 120k in, 10k saved, 70k spent
    expect(t.text).toContain("from 8% to 42%");
  });

  it("puts what frees the most first, and budgets to make real last", () => {
    const l = ledger();
    l.years["2026"].plan.ess_5 = 24_000;
    const kinds = tips(new Book(l, TODAY)).map((t) => t.kind);
    expect(kinds[0]).toBe("idle");
    expect(kinds.at(-1)).toBe("over");
  });
});
