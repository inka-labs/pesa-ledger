import { describe, expect, it } from "vitest";
import { RULES } from "./allocation";
import { setActual, setUsualBudget } from "./edit";
import { starterSettings } from "./example";
import { Book, emptyYear } from "./ledger";
import { giveTheRest, proposeMonthPlan, restTarget, roundBudget, summarise } from "./monthplan";
import type { Ledger } from "./types";

const fresh = (): Ledger => ({ settings: starterSettings(), years: { "2026": emptyYear() } });
const TODAY = { y: 2026, m: 12 };
const rule = RULES.find((r) => r.id === "50-30-20")!;

describe("planning a month, guided", () => {
  it("rounds suggestions the way people budget", () => {
    expect(roundBudget(37_834)).toBe(37_800);
    expect(roundBudget(456)).toBe(460);
    expect(roundBudget(-5)).toBe(0);
  });

  it("proposes a budget it has, else the every-month amount, else the usual month, else nothing", () => {
    const l = fresh();
    setUsualBudget(l, 2026, "ess_0", 40_000); // Rent has a budget
    l.settings.cats.find((c) => c.id === "ess_6")!.repeat = 2_400; // Subscriptions every month
    for (const [m, v] of [[9, 20_000], [10, 26_000], [11, 23_150]] as const) setActual(l, 2026, m, "ess_4", v); // food
    setActual(l, 2026, 11, "inc_0", 250_000);
    const rows = proposeMonthPlan(new Book(l, TODAY), 2026, 12, rule);
    const by = (cid: string) => rows.find((r) => r.cat.id === cid)!;
    expect(by("ess_0")).toMatchObject({ amount: 40_000, source: "budget" });
    expect(by("ess_6")).toMatchObject({ amount: 2_400, source: "repeat" });
    expect(by("ess_4")).toMatchObject({ amount: 23_200, source: "usual" }); // the middle of 20,000, 26,000, 23,150
    expect(by("ess_1")).toMatchObject({ amount: 0, source: "none" });
    expect(rows.some((r) => r.cat.id === "inc_0")).toBe(false); // income isn't budgeted
  });

  it("totals the plan by the rule's buckets and says what's still without a job", () => {
    const l = fresh();
    setUsualBudget(l, 2026, "ess_0", 40_000);
    setUsualBudget(l, 2026, "sav_0", 30_000);
    const book = new Book(l, TODAY);
    const plan = summarise(200_000, proposeMonthPlan(book, 2026, 12, rule), rule);
    expect(plan.planned).toBe(70_000);
    expect(plan.unassigned).toBe(130_000);
    const save = plan.buckets.find((b) => b.bucket.id === "save")!;
    expect(save).toMatchObject({ target: 40_000, planned: 30_000 });
  });

  it("gives the rest a job: by default the first savings category", () => {
    const l = fresh();
    setUsualBudget(l, 2026, "ess_0", 40_000);
    const book = new Book(l, TODAY);
    const rows = proposeMonthPlan(book, 2026, 12, rule);
    const to = restTarget(book, rows)!;
    expect(book.cats[to].name).toBe("Money market fund");
    const after = summarise(100_000, giveTheRest(rows, to, 60_000), rule);
    expect(after.unassigned).toBe(0);
    // over income: the rest is taken back out of it, never below nothing
    expect(giveTheRest(rows, to, -5_000).find((r) => r.cat.id === to)!.amount).toBe(0);
  });
});
