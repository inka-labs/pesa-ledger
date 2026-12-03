/** Is the money going where it should? Each check compares the ledger with a common rule of thumb and says
 *  good / warn / bad, with the figures behind it. One-offs are left out throughout: they'd make a usual
 *  month look unusual. Rules: savings ≥ 20% of income (50/30/20), rent ≤ 30% of income, an emergency fund
 *  of at least 6 months of essential costs (more when income varies), spending growing no faster than income,
 *  debt repayments under 20% of income (lenders stop at about 36%), net worth growing, income keeping ahead of
 *  inflation, and how far net worth is from 25 years of spending (the 4% rule). */

import { money } from "./format";
import { addMonths, Book, MONTHS, nextYM, fmtYM } from "./ledger";
import { allocate, period, ruleById } from "./allocation";
import type { YM } from "./types";

export type Tone = "good" | "warn" | "bad" | "info";
export type CheckId = "savings" | "ef" | "fixed" | "rent" | "growth" | "negative" | "funds" | "income" | "rule"
  | "debt" | "networth" | "fi" | "earning" | "sources";
export type Check = {
  id: CheckId;
  title: string;
  /** the headline figure, e.g. "34%" or "2.6 months" */
  value: string;
  tone: Tone;
  /** one or two sentences: what it means, with the figures */
  detail: string;
  /** the rule it's measured against */
  rule: string;
  /** what to set up first, when the check can't run */
  setup?: string;
};

const pc = (x: number) => `${Math.round(x * 100)}%`;
// money() so "Hide amounts" covers these sentences too
const k = (v: number) => money(v);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/** The figures the checks share: the last 12 months that have any figures, one-offs left out. This month
 *  counts only once some income is in: before the salary lands, it would read as a month in the red and
 *  pull the lowest income down. */
export function healthStats(book: Book) {
  const R = book.regular;
  const window: { ym: YM; t: ReturnType<Book["monthTotals"]> }[] = [];
  for (let i = 11; i >= 0; i--) {
    const ym = addMonths(book.today, -i);
    const t = R.monthTotals(ym.y, ym.m);
    if (t.has && (i > 0 || t.income > 0)) window.push({ ym, t });
  }
  const incomes = window.map((w) => w.t.income).filter((v) => v > 0);
  const avgIncome = mean(incomes);
  const sd = Math.sqrt(mean(incomes.map((v) => (v - avgIncome) ** 2)));
  const totalIncome = window.reduce((s, w) => s + w.t.income, 0);
  const totalSaved = window.reduce((s, w) => s + w.t.saved, 0);
  const totalSpent = window.reduce((s, w) => s + w.t.spent, 0);

  // essential costs a month: the higher of the last three recorded months and next month's budget,
  // so a new, higher rent counts from the month it's budgeted
  const outGroups = book.settings.groups.filter((g) => book.effectOfGroup(g) === "out").map((g) => g.id);
  const essential = (book.settings.health?.essential ?? outGroups).filter((id) => book.groups[id]);
  const ess = (t: { byGroup: Record<string, number> }) => essential.reduce((s, id) => s + (t.byGroup[id] || 0), 0);
  const recent = window.slice(-3).map((w) => ess(w.t));
  const next = nextYM(book.today);
  const nextPlan = ess(book.planRange(next.y, next.m, next.m));
  const essentials = Math.max(mean(recent), nextPlan);

  return {
    window, months: window.length, avgIncome, typicalIncome: median(incomes), lowIncome: incomes.length ? Math.min(...incomes) : 0,
    cv: avgIncome ? sd / avgIncome : 0, savingsRate: totalIncome ? totalSaved / totalIncome : 0, totalIncome, totalSaved, totalSpent,
    essential, essentials, essentialsFromBudget: nextPlan > mean(recent),
    negative: window.filter((w) => w.t.left < 0).map((w) => w.ym),
  };
}

/** How many months of essential costs the fund should hold, by how much income varies. */
export function efTargetMonths(cv: number): number {
  return cv < 0.2 ? 6 : cv < 0.4 ? 9 : 12;
}

/** The emergency fund's balance: an account's latest balance or a goal's progress. */
export function emergencyFund(book: Book): { name: string; amount: number } | null {
  const ef = book.settings.health?.ef;
  if (!ef) return null;
  const id = ef.slice(2);
  if (ef.startsWith("a:")) {
    const a = book.accounts(true).find((x) => x.id === id);
    const b = a && book.balanceAsOf(book.today, a.id);
    return a ? { name: a.name, amount: b?.value ?? 0 } : null;
  }
  const g = book.settings.goals.find((x) => x.id === id);
  return g ? { name: g.name, amount: book.goal(g).saved } : null;
}

export function rentCategory(book: Book) {
  const id = book.settings.health?.rent;
  if (id && book.cats[id]) return book.cats[id];
  return book.settings.cats.find((c) => /\brent\b/i.test(c.name) && book.effectOf(c.id) === "out") ?? null;
}

/** Money lenders' names and words that mark a category as paying off a debt, besides the categories linked to a
 *  debt account on Net worth. Fuliza, M-Shwari, KCB M-Pesa, Tala, Branch and Hustler Fund are mobile loans. */
const DEBT_WORDS = /\b(loan|loans|debt|debts|repay\w*|mortgage|credit card|hire purchase|hp|fuliza|m-?shwari|kcb m-?pesa|tala|branch|zenka|hustler fund|okolea|sacco loan|helb|overdraft)\b/i;

/** The categories that pay off debts: linked to a debt account, or named like a loan. */
export function debtCats(book: Book): string[] {
  const linked = new Set(book.accounts(true).filter((a) => a.debt).flatMap((a) => a.cats));
  return book.settings.cats
    .filter((c) => book.effectOf(c.id) !== "in" && (linked.has(c.id) || DEBT_WORDS.test(c.name) || DEBT_WORDS.test(book.groups[c.group]?.name ?? "")))
    .map((c) => c.id);
}

/** Net worth now and at the earliest month of the last 12 that has one (at least 3 months back). */
export function netWorthChange(book: Book) {
  const now = book.netWorth(book.today);
  if (!now) return null;
  for (let i = 12; i >= 3; i--) {
    const ym = addMonths(book.today, -i);
    const then = book.netWorth(ym);
    if (then) return { now: now.total, then: then.total, months: i, from: ym, debts: now.debts };
  }
  return null;
}

/** Years until savings reach `target`, starting from `have`, adding `perYear` at the end of each year and
 *  growing at `r` a year after inflation. Infinity when it never gets there. */
export function yearsTo(target: number, have: number, perYear: number, r = 0.05): number {
  if (have >= target) return 0;
  if (r === 0) return perYear > 0 ? (target - have) / perYear : Infinity;
  const top = target * r + perYear, bottom = have * r + perYear;
  if (bottom <= 0 || top <= 0) return Infinity;
  return Math.log(top / bottom) / Math.log(1 + r);
}

export function healthChecks(book: Book): Check[] {
  const s = healthStats(book);
  const out: Check[] = [];
  if (!s.months) return out;
  const R = book.regular;

  // 1. Savings rate
  out.push({
    id: "savings", title: "Savings rate", value: pc(s.savingsRate),
    tone: s.savingsRate >= 0.2 ? "good" : s.savingsRate >= 0.1 ? "warn" : "bad",
    rule: "Save at least 20% of income (the 50/30/20 rule)",
    detail: `Over the last ${s.months} months you set aside ${k(s.savingsRate * s.totalIncome)} of ${k(s.totalIncome)} that came in.`,
  });

  // 2. Emergency fund cover
  const ef = emergencyFund(book);
  const target = efTargetMonths(s.cv);
  if (!ef) {
    out.push({ id: "ef", title: "Emergency fund", value: "–", tone: "info", rule: "At least 6 months of essential costs",
      detail: "Choose the account or goal that holds your emergency fund to see how many months it would cover.", setup: "Choose your emergency fund" });
  } else {
    const cover = s.essentials ? ef.amount / s.essentials : 0;
    out.push({
      id: "ef", title: "Emergency fund", value: `${cover.toFixed(1)} months`,
      tone: cover >= target ? "good" : cover >= 3 ? "warn" : "bad",
      rule: `At least 6 months of essential costs${target > 6 ? `; ${target} with income that varies as much as yours` : ""}`,
      detail: `${ef.name} holds ${k(ef.amount)}. Essential costs run about ${k(s.essentials)} a month${s.essentialsFromBudget ? " (next month's budget)" : ""}, so 6 months is ${k(6 * s.essentials)}${target > 6 ? ` and ${target} months is ${k(target * s.essentials)}` : ""}.`,
    });
  }

  // 3. Essential costs against a weak month
  if (s.lowIncome > 0) {
    const r = s.essentials / s.lowIncome;
    out.push({
      id: "fixed", title: "Essentials in a weak month", value: pc(r),
      tone: r <= 0.6 ? "good" : r <= 1 ? "warn" : "bad",
      rule: "Essential costs well within your lowest month's income (under 60%)",
      detail: `Essentials of about ${k(s.essentials)} a month against your lowest month of ${k(s.lowIncome)}${r > 1 ? `: a month like that falls ${k(s.essentials - s.lowIncome)} short, which the emergency fund has to cover` : ""}. In a typical month (${k(s.typicalIncome)}) they're ${pc(s.essentials / s.typicalIncome)}.`,
    });
  }

  // 4. Rent
  const rent = rentCategory(book);
  if (!rent) {
    out.push({ id: "rent", title: "Rent", value: "–", tone: "info", rule: "Rent at most 30% of income",
      detail: "Choose your rent category to compare it with your income.", setup: "Choose your rent category" });
  } else if (s.avgIncome > 0) {
    const next = nextYM(book.today);
    let amount = book.planMonthly(next.y, next.m, rent.id);
    if (amount == null) for (let i = 0; i < 12 && amount == null; i++) { const p = addMonths(book.today, -i); amount = R.actual(p.y, p.m, rent.id); }
    if (amount != null) {
      const r = amount / s.avgIncome;
      out.push({
        id: "rent", title: "Rent", value: pc(r),
        tone: r <= 0.3 ? "good" : r <= 0.4 ? "warn" : "bad",
        rule: "Rent at most 30% of income",
        detail: `${rent.name} at ${k(amount)} a month against average income of ${k(s.avgIncome)}. In your lowest month it would be ${pc(amount / s.lowIncome)}.`,
      });
    }
  }

  // 5. Spending growing faster than income (this year to date against the same months last year)
  const y = book.today.y, upto = book.today.m;
  const now = R.rangeTotals(y, 1, upto), then = R.rangeTotals(y - 1, 1, upto);
  if (now.has && then.has && then.income > 0 && then.spent > 0) {
    const gi = (now.income - then.income) / then.income, gs = (now.spent - then.spent) / then.spent;
    const faster = book.settings.groups
      .filter((g) => book.effectOfGroup(g) === "out" && (then.byGroup[g.id] || 0) > 0)
      .map((g) => ({ g, r: ((now.byGroup[g.id] || 0) - then.byGroup[g.id]) / then.byGroup[g.id] }))
      .filter((x) => x.r > gi + 0.02)
      .sort((a, b) => b.r - a.r);
    const sign = (x: number) => `${x >= 0 ? "+" : "−"}${pc(Math.abs(x))}`;
    out.push({
      id: "growth", title: "Spending vs income", value: `${sign(gs)} vs ${sign(gi)}`,
      tone: gs <= gi + 0.02 ? "good" : gs <= gi + 0.1 ? "warn" : "bad",
      rule: "Spending growing no faster than income",
      detail: `Jan–${MONTHS[upto - 1]} against the same months of ${y - 1}: spending ${sign(gs)}, income ${sign(gi)}.${faster.length ? ` Growing faster than income: ${faster.slice(0, 3).map((x) => `${x.g.name} (${sign(x.r)})`).join(", ")}.` : ""}`,
    });
  }

  // 6. Months that went negative
  const n = s.negative.length;
  out.push({
    id: "negative", title: "Months in the red", value: String(n),
    tone: n === 0 ? "good" : n <= 2 ? "warn" : "bad",
    rule: "Spend and save no more than comes in each month",
    detail: n ? `${s.negative.map(fmtYM).join(", ")} took more than came in, leaving one-offs aside.` : `None of the last ${s.months} months took more than came in.`,
  });

  // 7. Sinking funds
  const funds = book.settings.cats.filter((c) => c.fund && !c.archived).map((c) => ({ c, f: book.fund(c.id)! }));
  if (funds.length) {
    const short = funds.filter((x) => x.f.status === "short" || x.f.status === "overdue");
    const over = funds.filter((x) => x.f.over > 0);
    out.push({
      id: "funds", title: "Sinking funds", value: `${funds.length - short.length} of ${funds.length} on track`,
      tone: funds.some((x) => x.f.status === "overdue") ? "bad" : short.length ? "warn" : "good",
      rule: "Each fund holds its bill by the time it's due",
      detail: [
        short.length ? `Short: ${short.map((x) => `${x.c.name} by ${k(x.f.short)}`).join(", ")}.` : "",
        over.length ? `More than needed: ${over.map((x) => `${x.c.name} by ${k(x.f.over)}`).join(", ")}, which could go elsewhere.` : "",
      ].filter(Boolean).join(" ") || "Every fund will hold its bill in time.",
    });
  }

  // 8. The allocation rule they chose (50/30/20 and the like), over the last 12 months
  const rule = ruleById(book, book.settings.allocation?.rule);
  const year = period(book, "12m").actual;
  if (rule && year && year.income > 0) {
    const a = allocate(book, rule, year);
    const off = a.rows.filter((r) => r.tone !== "good");
    out.push({
      id: "rule", title: `Matches ${rule.name}`, value: `${a.score} of ${a.rows.length} on target`,
      tone: a.rows.some((r) => r.tone === "bad") ? "bad" : off.length ? "warn" : "good",
      rule: `${rule.name}: ${rule.buckets.map((b) => `${b.name} ${b.kind === "max" ? "≤" : b.kind === "min" ? "≥" : "≈"} ${b.pct}%`).join(", ")}`,
      detail: off.length
        ? `${off.map((r) => `${r.bucket.name} is ${pc(r.share)} (aim ${r.bucket.kind === "max" ? "at most" : r.bucket.kind === "min" ? "at least" : "about"} ${r.bucket.pct}%)`).join("; ")}.`
        : `Every bucket is where ${rule.name} puts it: ${a.rows.map((r) => `${r.bucket.name} ${pc(r.share)}`).join(", ")}.`,
    });
  }

  // 9. How much income varies
  if (s.months >= 3 && s.avgIncome > 0) {
    out.push({
      id: "income", title: "Income", value: s.cv < 0.2 ? "Steady" : s.cv < 0.4 ? "Varies" : "Varies a lot",
      tone: "info", rule: "The more income varies, the bigger the emergency fund should be",
      detail: `Average ${k(s.avgIncome)} a month, typical ${k(s.typicalIncome)}, lowest ${k(s.lowIncome)} (it moves about ±${pc(s.cv)}). Plan essentials from the typical or lowest month, not the average.`,
    });
  }
  // 10. Debt repayments against income (the debt-service ratio lenders use)
  const dcats = debtCats(book);
  const debtAccounts = book.accounts().filter((a) => a.debt);
  const owed = debtAccounts.reduce((sum, a) => sum + (book.balanceAsOf(book.today, a.id)?.value ?? 0), 0);
  const repaid = s.window.reduce((sum, w) => sum + dcats.reduce((x, cid) => x + (w.t.byCat[cid] || 0), 0), 0);
  if ((repaid > 0 || owed > 0) && s.totalIncome > 0) {
    const r = repaid / s.totalIncome;
    out.push({
      id: "debt", title: "Debt repayments", value: pc(r),
      tone: r <= 0.2 ? "good" : r <= 0.36 ? "warn" : "bad",
      rule: "Debt repayments under 20% of income; lenders stop lending at about 36%",
      detail: `${repaid ? `About ${k(repaid / s.months)} a month went to paying off debts over the last ${s.months} months` : "Nothing recorded as paying off a debt in the last 12 months"}${owed > 0 ? `, and ${k(owed)} is still owed${s.avgIncome ? ` (${(owed / s.avgIncome).toFixed(1)} months of income)` : ""}` : ""}.`,
    });
  }

  // 11. Net worth over the last year
  const nw = netWorthChange(book);
  if (nw) {
    const d = nw.now - nw.then;
    const rel = nw.then !== 0 ? d / Math.abs(nw.then) : null;
    const savedSince = s.window.filter((w) => w.ym.y * 12 + w.ym.m > nw.from.y * 12 + nw.from.m).reduce((x, w) => x + w.t.saved, 0);
    out.push({
      id: "networth", title: "Net worth", value: `${d >= 0 ? "+" : "−"}${k(Math.abs(d))}`,
      tone: rel == null ? (d > 0 ? "good" : "warn") : rel > 0.01 ? "good" : rel >= -0.01 ? "warn" : "bad",
      rule: "Net worth growing year on year: what you own rising, what you owe falling",
      detail: `From ${k(nw.then)} at the end of ${fmtYM(nw.from)} to ${k(nw.now)} now${rel != null ? ` (${d >= 0 ? "+" : "−"}${pc(Math.abs(rel))})` : ""}. You set aside ${k(savedSince)} in those ${nw.months} months${d > savedSince ? `; the other ${k(d - savedSince)} is returns, interest or debts paid down` : ""}.`,
    });

    // 12. How many years of spending net worth covers, and how far 25 years of it is
    const perYearSpent = (s.totalSpent / s.months) * 12;
    const perYearSaved = (s.totalSaved / s.months) * 12;
    if (perYearSpent > 0) {
      const years = nw.now / perYearSpent;
      const target = 25 * perYearSpent;
      const n = yearsTo(target, Math.max(0, nw.now), perYearSaved);
      out.push({
        id: "fi", title: "Years of spending saved", value: `${years.toFixed(1)} years`,
        tone: years >= 25 ? "good" : "info",
        rule: "25 years of spending is enough to live off its returns (the 4% rule)",
        detail: `Net worth of ${k(nw.now)} against spending of about ${k(perYearSpent)} a year. 25 years of it is ${k(target)}.${years >= 25 ? "" : Number.isFinite(n) ? ` Saving ${k(perYearSaved)} a year, growing 5% a year above inflation, gets there in about ${Math.ceil(n)} years.` : " At the current rate of saving it isn't reached."}`,
      });
    }
  }

  // 13. Income this year against last, in real terms when inflation is known
  const lastWithIncome = R.monthTotals(y, upto).income > 0 ? upto : upto - 1;
  if (lastWithIncome >= 1) {
    const a = R.rangeTotals(y, 1, lastWithIncome).income, b = R.rangeTotals(y - 1, 1, lastWithIncome).income;
    if (a > 0 && b > 0) {
      const g = (a - b) / b;
      const inf = book.settings.health?.inflation;
      const real = inf != null ? (1 + g) / (1 + inf / 100) - 1 : null;
      const sign = (x: number) => `${x >= 0 ? "+" : "−"}${pc(Math.abs(x))}`;
      out.push({
        id: "earning", title: "Income growth", value: real != null ? `${sign(real)} real` : sign(g),
        tone: real == null ? "info" : real >= 0 ? "good" : real >= -0.03 ? "warn" : "bad",
        rule: "Income rising at least as fast as prices",
        detail: `Jan–${MONTHS[lastWithIncome - 1]} ${y}: ${k(a)} came in, against ${k(b)} in the same months of ${y - 1} (${sign(g)}).${inf != null ? ` With prices up ${inf}% that's ${sign(real!)} in what it buys.` : " Add this year's inflation in the setup below to see it in real terms."}`,
      });
    }
  }

  // 14. How much rides on one source of income
  const inCats = book.settings.cats.filter((c) => book.effectOf(c.id) === "in");
  const bySource = inCats.map((c) => ({ c, v: s.window.reduce((x, w) => x + (w.t.byCat[c.id] || 0), 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  if (bySource.length && s.totalIncome > 0) {
    const top = bySource[0], share = top.v / s.totalIncome;
    out.push({
      id: "sources", title: "Sources of income", value: bySource.length === 1 ? "One" : `${pc(share)} from one`,
      tone: "info",
      rule: "A second source of income makes losing one easier to get through",
      detail: bySource.length === 1
        ? `All of the last ${s.months} months' income came from ${top.c.name}. The emergency fund is what covers a month without it.`
        : `${top.c.name} brought in ${pc(share)} of it over the last ${s.months} months; ${bySource.slice(1, 4).map((x) => `${x.c.name} ${pc(x.v / s.totalIncome)}`).join(", ")}.`,
    });
  }
  return out;
}
