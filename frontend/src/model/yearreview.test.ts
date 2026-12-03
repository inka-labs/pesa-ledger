import { describe, expect, it } from "vitest";
import { starterSettings } from "./example";
import { Book, emptyYear, mk } from "./ledger";
import { defaultReviewYear, yearReview } from "./yearreview";
import type { Ledger } from "./types";

const TODAY = { y: 2026, m: 12 };

/** 2025 in full; 2026 Jan–Nov. Salary 100k → 110k, rent 30k, food 20k → 26k, transport 5k → 3k, savings 10k → 15k,
 *  internet new in 2026, and a one-off (a car) in March 2026. */
function ledger(): Ledger {
  const settings = starterSettings();
  settings.cats.push({ id: "car", name: "Car", group: "ess", oneoff: true });
  const years: Ledger["years"] = {};
  for (const y of [2025, 2026]) {
    const yd = emptyYear();
    const n = y === 2026;
    for (let m = 1; m <= (n ? 11 : 12); m++)
      yd.actual[mk(m)] = { inc_0: n ? 110_000 : 100_000, ess_0: 30_000, ess_4: n ? 26_000 : 20_000, ess_5: n ? 3_000 : 5_000, sav_0: n ? 15_000 : 10_000, ...(n ? { ess_3: 3_000 } : {}) };
    yd.plan = { ess_0: 360_000, ess_4: 264_000, ess_5: 60_000, sav_0: 120_000 };
    years[String(y)] = yd;
  }
  years["2026"].actual["03"].car = 900_000;
  years["2026"].entries = { "11": { ess_4: [{ amount: 2_000, note: "Naivas", day: 2 }, { amount: 3_000, note: "naivas Westlands", day: 9 }, { amount: 500, note: "lunch", day: 9 }] } };
  return { settings, years };
}

describe("the year in review", () => {
  const r = yearReview(new Book(ledger(), TODAY), 2026)!;

  it("compares the same months of both years, one-offs left out", () => {
    expect(r.upto).toBe(11);
    expect(r.full).toBe(false);
    expect(r.totals.income).toEqual({ now: 1_210_000, then: 1_100_000 });
    expect(r.totals.spent.now).toBe(11 * (30_000 + 26_000 + 3_000 + 3_000)); // the car isn't in it
    expect(r.oneOffs).toEqual([{ c: expect.objectContaining({ id: "car" }), m: 3, amount: 900_000, note: undefined }]);
  });

  it("says it in one line", () => {
    expect(r.line).toBe("January to November 2026: 1,210,000 came in (+10%), 165,000 set aside, 14% of it (10% the year before), and 682,000 spent (+13%).");
  });

  it("finds what went up, down and what's new", () => {
    expect(r.up.map((x) => [x.c.name, x.d])).toEqual([["Food & groceries", 66_000]]);
    expect(r.down.map((x) => [x.c.name, x.d])).toEqual([["Transport", -22_000]]);
    expect(r.newThisYear.map((x) => x.c.name)).toEqual(["Internet"]);
  });

  it("scores the budget by month and by category", () => {
    expect(r.budget!.months).toBe(11);
    expect(r.budget!.over.map((x) => x.c.name)).toEqual(["Food & groceries"]);
    expect(r.budget!.under.map((x) => x.c.name)).toEqual(["Transport"]);
  });

  it("counts the expenses added and the places named more than once", () => {
    expect(r.entries).toEqual({ count: 3, days: 2, places: [{ name: "Naivas", times: 2, amount: 5_000 }] });
  });

  it("sets the health checks a year apart", () => {
    const savings = r.health.find((h) => h.id === "savings")!;
    expect(savings.then!.value).toBe("10%");
    expect(savings.now!.value).toBe("14%");
  });

  it("reviews last year in January, this year otherwise", () => {
    expect(defaultReviewYear(new Book(ledger(), { y: 2027, m: 1 }))).toBe(2026);
    expect(defaultReviewYear(new Book(ledger(), TODAY))).toBe(2026);
  });

  it("has nothing to say about a year without figures", () => {
    expect(yearReview(new Book(ledger(), TODAY), 2024)).toBeNull();
  });
});
