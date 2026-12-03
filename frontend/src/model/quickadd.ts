/** Quick add: one line, the way people say it, read into an expense. "lunch 450 yesterday", "naivas 2,350 mon",
 *  "rent 40k 1st", "USD 20 netflix". It finds the amount, the day and the words; the category is guessed from
 *  the category names, from what the words meant in expenses added before (so it learns from use), and from a
 *  few everyday Kenyan names (Naivas, KPLC, matatu...). Pure: the page shows the reading before adding it. */

import type { Book } from "./ledger";
import type { Category, YM } from "./types";

export type QuickRead = {
  /** the amount as typed (with its currency, if any), for the page's own amount reader */
  amountText: string | null;
  /** the day it was spent, when the line said one ("yesterday", "mon", "3rd", "2 dec") */
  date: { y: number; m: number; d: number } | null;
  /** the line without the amount and the day: the note, and what the category is guessed from */
  words: string[];
};

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const MONTH_WORDS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
// currencies people here type before or after an amount; any other three letters are words ("zzz 300", "tea 50")
const CODES = new Set(("USD EUR GBP UGX TZS RWF BIF SSP SOS ETB CDF ZMW MWK BWP ZAR NGN GHS EGP MAD AED SAR QAR OMR KWD BHD " +
  "INR PKR CNY JPY HKD SGD MYR THB KRW AUD NZD CAD CHF SEK NOK DKK PLN CZK TRY BRL MXN").split(" "));
const isCode = (t: string) => CODES.has(t.toUpperCase());
const CURRENCY = /^(?:[A-Za-z]{3}|[$€£])$/;
const NUMBER = /^[-−]?(?:[$€£])?\d[\d,]*(?:\.\d+)?(?:k|K)?$/;
const ORDINAL = /^(\d{1,2})(?:st|nd|rd|th)$/i;
// filler words that say nothing about the category
const FILLER = new Set(["for", "at", "on", "the", "a", "an", "to", "from", "and", "of", "in", "my", "kes", "ksh", "kshs", "sh", "bob", "paid", "spent", "bought"]);

const ymd = (d: Date) => ({ y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() });

/** "2.5k" -> "2500", "1,250" stays as it is (the amount reader knows commas). */
function expandK(t: string): string {
  const m = t.match(/^([-−]?[$€£]?)(\d+(?:\.\d+)?)[kK]$/);
  return m ? `${m[1]}${Math.round(Number(m[2]) * 1000)}` : t;
}

export function readQuick(line: string, today = new Date()): QuickRead {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  let amountText: string | null = null;
  let date: QuickRead["date"] = null;
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i], low = t.toLowerCase().replace(/[.,;:!?]+$/, "");
    if (date == null && (low === "today" || low === "leo")) { date = ymd(today); continue; }
    if (date == null && (low === "yesterday" || low === "yday" || low === "jana")) { date = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)); continue; }
    if (date == null && low in WEEKDAYS) {
      const back = (today.getDay() - WEEKDAYS[low] + 7) % 7; // the last one: today if it's today
      date = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - back));
      continue;
    }
    const ord = low.match(ORDINAL);
    if (date == null && ord) {
      const d = Number(ord[1]);
      // a day after today means last month's ("28th" on 3 December is 28 November)
      const back = d > today.getDate() ? 1 : 0;
      const when = new Date(today.getFullYear(), today.getMonth() - back, d);
      if (d >= 1 && d <= 31 && when.getDate() === d) { date = ymd(when); continue; }
    }
    // "2 dec" / "dec 2"
    if (date == null && /^\d{1,2}$/.test(low) && (tokens[i + 1]?.toLowerCase() ?? "") in MONTH_WORDS) {
      date = dayOfMonth(Number(low), MONTH_WORDS[tokens[i + 1].toLowerCase()], today);
      if (date) { i++; continue; }
    }
    if (date == null && low in MONTH_WORDS && /^\d{1,2}(?:st|nd|rd|th)?$/i.test(tokens[i + 1] ?? "")) {
      date = dayOfMonth(parseInt(tokens[i + 1], 10), MONTH_WORDS[low], today);
      if (date) { i++; continue; }
    }
    if (amountText == null && CURRENCY.test(t) && (/^[$€£]$/.test(t) || isCode(t)) && NUMBER.test(tokens[i + 1] ?? "") && t.toLowerCase() !== "kes" && !(low in WEEKDAYS) && !(low in MONTH_WORDS)) {
      amountText = `${t.toUpperCase()} ${expandK(tokens[i + 1])}`;
      i++;
      continue;
    }
    if (amountText == null && NUMBER.test(t)) { amountText = expandK(t); continue; }
    const suffixed = t.match(/^(\d[\d,]*(?:\.\d+)?)([A-Za-z]{3})$/);
    if (amountText == null && (suffixed ? suffixed[2].toLowerCase() === "kes" || isCode(suffixed[2]) : /^\d[\d,]*(?:\.\d+)?[kK]$/.test(t))) { // "450kes", "20usd", "2k"
      const m = suffixed;
      amountText = m ? (m[2].toLowerCase() === "kes" ? m[1] : `${m[2].toUpperCase()} ${m[1]}`) : expandK(t);
      continue;
    }
    words.push(t);
  }
  return { amountText, date, words };
}

function dayOfMonth(d: number, m: number, today: Date): QuickRead["date"] {
  let y = today.getFullYear();
  if (new Date(y, m - 1, d) > today) y -= 1; // "28 dec" said in early December is last year's
  const when = new Date(y, m - 1, d);
  return when.getMonth() === m - 1 ? ymd(when) : null;
}

// Guessing the category ---------------------------------------------------------------------------

/** Everyday names that say what something is, matched against words in category names. */
const HINTS: Record<string, string[]> = {
  naivas: ["groceries", "food", "supermarket", "shopping"], carrefour: ["groceries", "food", "supermarket", "shopping"],
  quickmart: ["groceries", "food", "supermarket"], chandarana: ["groceries", "food", "supermarket"], cleanshelf: ["groceries", "food"],
  supermarket: ["groceries", "food"], mboga: ["groceries", "food"], unga: ["groceries", "food"],
  groceries: ["groceries", "food"], shopping: ["groceries", "shopping"],
  lunch: ["eating", "lunch", "food", "meals"], breakfast: ["eating", "food", "meals"], dinner: ["eating", "food", "meals"],
  coffee: ["eating", "coffee", "food"], java: ["eating", "coffee", "food"], kfc: ["eating", "food"], pizza: ["eating", "food"],
  matatu: ["transport", "fare", "travel"], fare: ["transport", "fare"], uber: ["transport", "taxi"], bolt: ["transport", "taxi"],
  boda: ["transport"], fuel: ["fuel", "transport", "car"], petrol: ["fuel", "transport", "car"],
  diesel: ["fuel", "transport", "car"], parking: ["parking", "transport", "car"], sgr: ["transport", "travel"],
  kplc: ["electricity", "power"], tokens: ["electricity", "power"], token: ["electricity", "power"], stima: ["electricity", "power"],
  water: ["water"], zuku: ["internet", "wifi"], wifi: ["internet", "wifi"], faiba: ["internet", "wifi"],
  safaricom: ["phone", "airtime", "internet"], airtime: ["airtime", "phone"], bundles: ["internet", "data", "phone"], data: ["internet", "data"],
  netflix: ["subscriptions", "entertainment"], showmax: ["subscriptions", "entertainment"], spotify: ["subscriptions", "entertainment"],
  dstv: ["subscriptions", "tv", "entertainment"], gotv: ["subscriptions", "tv", "entertainment"], youtube: ["subscriptions"],
  chemist: ["medical", "health", "pharmacy"], pharmacy: ["medical", "health", "pharmacy"], hospital: ["medical", "health"],
  doctor: ["medical", "health"], clinic: ["medical", "health"], nhif: ["medical", "health", "insurance"], sha: ["medical", "health"],
  rent: ["rent", "housing"], landlord: ["rent", "housing"], caretaker: ["rent", "housing"],
  school: ["school", "fees", "education"], fees: ["fees", "school", "education"], books: ["school", "education", "books"],
  mum: ["parents", "family"], mom: ["parents", "family"], dad: ["parents", "family"], baba: ["parents", "family"],
  shags: ["parents", "family"], sis: ["siblings", "family"], bro: ["siblings", "family"], harambee: ["gifts", "contributions", "family"],
  gift: ["gifts", "occasions"], birthday: ["gifts", "occasions"], wedding: ["gifts", "occasions"], church: ["giving", "tithe", "church"],
  tithe: ["tithe", "giving", "church"], offering: ["giving", "church", "tithe"], movie: ["entertainment"], cinema: ["entertainment"],
  salon: ["personal", "grooming"], barber: ["personal", "grooming"], gym: ["gym", "fitness", "health"],
  mmf: ["money market", "investments", "savings"], sacco: ["sacco", "savings"], salary: ["salary", "income"],
};

const nameWords = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
const keyWords = (words: string[]) => words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, "")).filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w));

/** What each word has meant before: word -> category id -> times, from every note of every added expense. */
export function learnedWords(book: Book): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const doc of Object.values(book.ledger.years))
    for (const month of Object.values(doc.entries ?? {}))
      for (const [cid, list] of Object.entries(month ?? {}))
        for (const e of list ?? []) {
          for (const w of new Set(keyWords((e.note ?? "").split(/\s+/)))) {
            const per = out.get(w) ?? new Map<string, number>();
            per.set(cid, (per.get(cid) ?? 0) + 1);
            out.set(w, per);
          }
        }
  return out;
}

export type Guess = { cat: Category; score: number; why: "learned" | "name" | "hint" };

/** The likeliest categories for these words, best first. Money out and set aside first; money in only when the
 *  words say so ("salary"). */
export function guessCategory(book: Book, words: string[], learned = learnedWords(book)): Guess[] {
  const keys = keyWords(words);
  if (!keys.length) return [];
  const cats = book.settings.cats.filter((c) => !c.archived && book.effectOf(c.id) !== "none");
  const scores = new Map<string, { score: number; why: Guess["why"] }>();
  const add = (cid: string, s: number, why: Guess["why"]) => {
    const cur = scores.get(cid);
    if (!cur) scores.set(cid, { score: s, why });
    else { cur.score += s; if (s > 0 && why === "learned") cur.why = why; }
  };
  for (const k of keys) {
    // learned: how often this word went to each category, as a share
    const per = learned.get(k);
    if (per) {
      const total = [...per.values()].reduce((a, b) => a + b, 0);
      for (const [cid, n] of per) if (book.cats[cid] && !book.cats[cid].archived) add(cid, 4 * (n / total) * Math.min(1, total / 2), "learned");
    }
    for (const c of cats) {
      const cw = nameWords(c.name), gw = nameWords(book.settings.groups.find((g) => g.id === c.group)?.name ?? "");
      if (cw.includes(k)) add(c.id, 3, "name");
      else if (k.length >= 3 && cw.some((w) => w.startsWith(k) || (w.length >= 4 && k.startsWith(w)))) add(c.id, 1.6, "name");
      if (gw.includes(k)) add(c.id, 0.4, "name");
      const hint = HINTS[k];
      if (hint?.length) {
        const i = hint.findIndex((h) => cw.includes(h) || nameWords(c.name).join(" ").includes(h));
        if (i >= 0) add(c.id, 2 - i * 0.3, "hint");
      }
    }
  }
  return [...scores.entries()]
    .map(([cid, s]) => ({ cat: book.cats[cid], score: s.score - (book.effectOf(cid) === "in" ? 0.5 : 0), why: s.why }))
    .filter((g) => g.cat && g.score >= 1)
    .sort((a, b) => b.score - a.score);
}

/** The note to keep: the words, unless they only repeat the category's name ("rent" on Rent). */
export function noteFrom(words: string[], cat: Category | null): string {
  const text = words.join(" ").trim();
  if (!cat) return text;
  const keys = keyWords(words), cw = nameWords(cat.name);
  return keys.length && keys.every((k) => cw.includes(k)) ? "" : text;
}

/** The month an expense belongs in, from its date (or the month on screen when it has none). */
export function monthOf(read: QuickRead, fallback: YM): YM {
  return read.date ? { y: read.date.y, m: read.date.m } : fallback;
}
