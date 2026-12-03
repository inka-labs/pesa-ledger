import { describe, expect, it } from "vitest";
import { setActual } from "./edit";
import { starterSettings } from "./example";
import { emptyYear } from "./ledger";
import { restoreChange } from "./restore";
import type { Ledger } from "./types";

const fresh = (): Ledger => ({ settings: starterSettings(), years: { "2026": emptyYear() } });

describe("what restoring a backup would change", () => {
  it("says when nothing would change", () => {
    const l = fresh();
    setActual(l, 2026, 3, "ess_0", 18_000);
    expect(restoreChange(l, structuredClone(l)).same).toBe(true);
  });

  it("counts the figures that differ, year by year, with each side's totals", () => {
    const now = fresh(), then = fresh();
    setActual(now, 2026, 3, "ess_0", 25_000);
    setActual(then, 2026, 3, "ess_0", 18_000);
    setActual(then, 2026, 4, "ess_0", 18_000);
    const c = restoreChange(now, then);
    expect(c.same).toBe(false);
    expect(c.years).toHaveLength(1);
    expect(c.years[0].figures).toBe(2);
    expect(c.years[0].now!.spent).toBe(25_000);
    expect(c.years[0].then!.spent).toBe(36_000);
    expect(c.years[0].then!.months).toBe(2);
  });

  it("shows years only one side has, newest first", () => {
    const now = fresh(), then = fresh();
    then.years["2025"] = emptyYear();
    setActual(then, 2025, 12, "ess_0", 17_000);
    now.years["2027"] = emptyYear();
    const c = restoreChange(now, then);
    expect(c.years.map((y) => y.year)).toEqual(["2027", "2026", "2025"]);
    expect(c.years[0].then).toBeNull();
    expect(c.years[2].now).toBeNull();
  });

  it("names categories only one side has", () => {
    const now = fresh(), then = fresh();
    now.settings.cats.push({ id: "new1", name: "Gym", group: now.settings.cats[0].group });
    const c = restoreChange(now, then);
    expect(c.catsOnlyNow).toEqual(["Gym"]);
    expect(c.catsOnlyThen).toEqual([]);
    expect(c.same).toBe(false);
  });
});
