import { describe, expect, it } from "vitest";
import { addEntry } from "./edit";
import { starterSettings } from "./example";
import { Book, emptyYear } from "./ledger";
import { guessCategory, noteFrom, readQuick } from "./quickadd";
import type { Ledger } from "./types";

const DEC_3 = new Date(2026, 11, 3); // Thursday 3 December 2026
const fresh = (): Ledger => ({ settings: starterSettings(), years: { "2026": emptyYear() } });

describe("reading a quick-add line", () => {
  it("finds the amount and keeps the rest as words", () => {
    expect(readQuick("lunch 450", DEC_3)).toEqual({ amountText: "450", date: null, words: ["lunch"] });
    expect(readQuick("naivas 2,350", DEC_3).amountText).toBe("2,350");
    expect(readQuick("rent 40k", DEC_3).amountText).toBe("40000");
    expect(readQuick("fuel 2.5k", DEC_3).amountText).toBe("2500");
  });

  it("keeps another currency for the amount reader", () => {
    expect(readQuick("USD 20 netflix", DEC_3)).toMatchObject({ amountText: "USD 20", words: ["netflix"] });
    expect(readQuick("netflix $15", DEC_3).amountText).toBe("$15");
    expect(readQuick("20usd spotify", DEC_3).amountText).toBe("USD 20");
    expect(readQuick("450kes lunch", DEC_3).amountText).toBe("450");
  });

  it("takes three letters as a currency only when they are one", () => {
    expect(readQuick("tea 50", DEC_3)).toMatchObject({ amountText: "50", words: ["tea"] });
    expect(readQuick("zzz 300", DEC_3)).toMatchObject({ amountText: "300", words: ["zzz"] });
    expect(readQuick("300abc", DEC_3)).toMatchObject({ amountText: null, words: ["300abc"] });
    expect(readQuick("ugx 5000 boda", DEC_3).amountText).toBe("UGX 5000");
  });

  it("reads the day: today, yesterday, a weekday, an ordinal, a date", () => {
    const today = new Date(2026, 11, 3); // Thursday 3 December 2026
    expect(today.getDay()).toBe(4);
    expect(readQuick("lunch 450 yesterday", today).date).toEqual({ y: 2026, m: 12, d: 2 });
    expect(readQuick("lunch 450 today", today).date).toEqual({ y: 2026, m: 12, d: 3 });
    expect(readQuick("matatu 100 mon", today).date).toEqual({ y: 2026, m: 11, d: 30 });
    expect(readQuick("matatu 100 thu", today).date).toEqual({ y: 2026, m: 12, d: 3 });
    expect(readQuick("rent 40000 1st", today).date).toEqual({ y: 2026, m: 12, d: 1 });
    expect(readQuick("rent 40000 28th", today).date).toEqual({ y: 2026, m: 11, d: 28 }); // after today: last month
    expect(readQuick("gift 2000 25 nov", today).date).toEqual({ y: 2026, m: 11, d: 25 });
    expect(readQuick("gift 2000 dec 25", today).date).toEqual({ y: 2025, m: 12, d: 25 }); // not yet this year
    expect(readQuick("lunch 450 jana", today).date).toEqual({ y: 2026, m: 12, d: 2 }); // Swahili: yesterday
  });

  it("a yesterday on the 1st is last month's", () => {
    expect(readQuick("lunch 450 yesterday", new Date(2026, 11, 1)).date).toEqual({ y: 2026, m: 11, d: 30 });
  });

  it("has no amount when there's no number", () => {
    expect(readQuick("lunch with Sam", DEC_3).amountText).toBeNull();
  });
});

describe("guessing the category", () => {
  it("matches category names, whole or begun", () => {
    const book = new Book(fresh());
    expect(guessCategory(book, ["rent"])[0].cat.name).toBe("Rent");
    expect(guessCategory(book, ["groceries"])[0].cat.name).toBe("Food & groceries");
    expect(guessCategory(book, ["electric"])[0].cat.name).toBe("Electricity");
  });

  it("knows everyday names", () => {
    const book = new Book(fresh());
    expect(guessCategory(book, ["naivas"])[0].cat.name).toBe("Food & groceries");
    expect(guessCategory(book, ["matatu"])[0].cat.name).toBe("Transport");
    expect(guessCategory(book, ["kplc", "tokens"])[0].cat.name).toBe("Electricity");
    expect(guessCategory(book, ["netflix"])[0].cat.name).toBe("Subscriptions");
  });

  it("learns from what was added before, over the built-in names", () => {
    const l = fresh();
    // this person files lunch under Entertainment
    addEntry(l, 2026, 11, "snk_2", { amount: 600, note: "lunch with team" });
    addEntry(l, 2026, 11, "snk_2", { amount: 450, note: "Lunch" });
    expect(guessCategory(new Book(l), ["lunch"])[0].cat.name).toBe("Entertainment");
  });

  it("guesses nothing from words that say nothing", () => {
    expect(guessCategory(new Book(fresh()), ["for", "the"])).toEqual([]);
    expect(guessCategory(new Book(fresh()), ["zzqx"])).toEqual([]);
  });

  it("drops a note that only repeats the category's name", () => {
    const book = new Book(fresh());
    expect(noteFrom(["rent"], book.cats.ess_0)).toBe("");
    expect(noteFrom(["naivas", "weekly"], book.cats.ess_4)).toBe("naivas weekly");
  });
});
