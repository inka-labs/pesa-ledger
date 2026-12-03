/** "Add expense": one quick line ("lunch 450 yesterday") or the fields below it (an amount, a category and an
 *  optional note), added to that category's figure for the month. What was added this month is listed
 *  underneath, and any of it can be taken back out. */

import { useMemo, useState, type KeyboardEvent } from "react";
import { useApp } from "../context";
import { addEntry, removeEntry } from "../model/edit";
import { money } from "../model/format";
import { mk, MONTHS, MONTHS_LONG } from "../model/ledger";
import { guessCategory, learnedWords, monthOf, noteFrom, readQuick } from "../model/quickadd";
import { Sheet } from "./Sheet";
import { Sparkles, Trash2 } from "lucide-react";

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The quick line: reads as it's typed, shows what Enter would add, and learns from what's been added. */
function QuickLine({ onFallback }: { onFallback: (amount: string, note: string) => void }) {
  const { book, change, view, read, notify } = useApp();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState("");
  const learned = useMemo(() => learnedWords(book), [book]);
  const parsed = useMemo(() => readQuick(text), [text]);
  const guesses = useMemo(() => guessCategory(book, parsed.words, learned).slice(0, 4), [book, parsed.words, learned]);
  const cat = picked && book.cats[picked] ? book.cats[picked] : guesses[0]?.cat ?? null;
  const amount = parsed.amountText ? read(parsed.amountText) : null;
  const value = amount && !("error" in amount) ? amount.value : null;
  const ym = monthOf(parsed, { y: view.y, m: view.m });
  const note = noteFrom(parsed.words, cat);
  const when = parsed.date ? `${WEEKDAY[new Date(parsed.date.y, parsed.date.m - 1, parsed.date.d).getDay()]} ${parsed.date.d} ${MONTHS[parsed.date.m - 1]}` : `${MONTHS_LONG[ym.m - 1]}`;

  const add = () => {
    if (!text.trim()) return;
    if (amount && "error" in amount) { setError(amount.error); return; }
    if (value == null || value === 0) { setError("Put the amount in the line: lunch 450."); return; }
    if (!cat) { setError(""); onFallback(parsed.amountText ?? "", parsed.words.join(" ")); setText(""); return; }
    change((l) => void addEntry(l, ym.y, ym.m, cat.id, { amount: value, note, day: parsed.date?.d ?? (ym.y === book.today.y && ym.m === book.today.m ? new Date().getDate() : undefined) }), [`y:${ym.y}`]);
    try { localStorage.setItem("pesa-ledger.last-cat", cat.id); } catch { /* private window */ }
    notify(`Added ${money(value)} to ${cat.name}${ym.y !== view.y || ym.m !== view.m ? ` in ${MONTHS_LONG[ym.m - 1]}` : ""}.`, true);
    setText(""); setPicked(null); setError("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); add(); }
  };

  return (
    <div className="quick">
      <label className="lbl" htmlFor="ae-quick"><Sparkles size={13} aria-hidden /> Quick add</label>
      <input id="ae-quick" className={`quick-in${error ? " invalid" : ""}`} autoFocus value={text} autoComplete="off" spellCheck={false}
        placeholder="lunch 450 yesterday" aria-describedby="ae-quick-read"
        onChange={(e) => { setText(e.target.value); setPicked(null); setError(""); }} onKeyDown={onKey} />
      <div id="ae-quick-read" className="quick-read small" aria-live="polite">
        {error ? <span className="d-bad">{error}</span>
          : !text.trim() ? <span className="muted">An amount, what it was for, and when if it wasn't today: <i>naivas 2,350 mon</i>, <i>rent 40k 1st</i>, <i>USD 15 netflix</i>.</span>
          : (
            <>
              <span>
                {value != null ? <b className="num">{money(value)}</b> : <span className="muted">No amount yet</span>}
                {" → "}
                {cat ? <b>{cat.name}</b> : <span className="muted">which category?</span>}
                {note ? <span className="muted"> · {note}</span> : null}
                <span className="muted"> · {when}</span>
              </span>
              {guesses.length > 1 || (!cat && guesses.length) ? (
                <span className="quick-alts" role="group" aria-label="Or put it in">
                  {guesses.filter((g) => g.cat.id !== cat?.id).slice(0, 3).map((g) => (
                    <button key={g.cat.id} type="button" className="chip" onClick={() => setPicked(g.cat.id)}>{g.cat.name}</button>
                  ))}
                </span>
              ) : null}
              {value != null && <span className="muted">{cat ? "Enter adds it." : "Enter fills in the fields below so you can choose."}</span>}
            </>
          )}
      </div>
    </div>
  );
}

export function AddExpense({ cid: startCid, onClose }: { cid?: string | null; onClose: () => void }) {
  const { book, change, view, read, notify } = useApp();
  const { y, m } = view;
  // money out first (the usual case), then money set aside, then money in
  const choices = useMemo(() => {
    const order = { out: 0, aside: 1, in: 2, none: 3 } as const;
    return [...book.settings.groups]
      .sort((a, b) => order[book.effectOfGroup(a)] - order[book.effectOfGroup(b)])
      .map((g) => ({ g, cats: book.catsIn(g.id) }))
      .filter((x) => x.cats.length);
  }, [book]);
  const last = (() => { try { return localStorage.getItem("pesa-ledger.last-cat"); } catch { return null; } })();
  const firstOut = choices[0]?.cats[0]?.id ?? "";
  const [cid, setCid] = useState(startCid && book.cats[startCid] ? startCid : last && book.cats[last] && !book.cats[last].archived ? last : firstOut);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState("");

  const isNow = y === book.today.y && m === book.today.m;
  // the day it was spent: today in the current month, blank (no day) otherwise; any day of the month can be typed
  const daysInMonth = new Date(y, m, 0).getDate();
  const [dayText, setDayText] = useState(isNow ? String(Math.min(new Date().getDate(), daysInMonth)) : "");
  const entries = book.year(y)?.entries?.[mk(m)] ?? {};
  const list = Object.entries(entries).flatMap(([c, es]) => es.map((e, i) => ({ c, i, e }))).reverse();

  const save = () => {
    const r = read(amount);
    if ("error" in r) { setBad(r.error); return; }
    if (r.value == null || r.value === 0) { setBad("Enter how much it was."); return; }
    if (!book.cats[cid]) { setBad("Choose a category."); return; }
    const d = dayText.trim() ? Number(dayText) : undefined;
    if (d != null && !(Number.isInteger(d) && d >= 1 && d <= daysInMonth)) { setBad(`The day is a number from 1 to ${daysInMonth}.`); return; }
    const day = d;
    const value = r.value;
    change((l) => void addEntry(l, y, m, cid, { amount: value, note: note.trim(), day }), [`y:${y}`]);
    try { localStorage.setItem("pesa-ledger.last-cat", cid); } catch { /* private window */ }
    const total = (book.actual(y, m, cid) ?? 0) + value;
    notify(`Added ${money(value)} to ${book.cats[cid].name}. ${MONTHS_LONG[m - 1]} so far: ${money(total)}.`, true);
    setAmount(""); setNote(""); setBad("");
    (document.getElementById("ae-amount") as HTMLInputElement | null)?.focus();
  };

  return (
    <Sheet title={`Add to ${MONTHS_LONG[m - 1]} ${y}`} onClose={onClose} onSubmit={save}
      footer={<div className="bar"><button className="btn primary">Add</button><button type="button" className="btn ghost" onClick={onClose}>Close</button></div>}>
      <QuickLine onFallback={(a, n) => { setAmount(a); setNote(n); (document.getElementById("ae-cat") as HTMLSelectElement | null)?.focus(); }} />
      <div className="ae-or small muted" aria-hidden><span>or fill in</span></div>
      <label className="lbl" htmlFor="ae-amount">Amount</label>
      <input id="ae-amount" className={`amt big${bad ? " invalid" : ""}`} inputMode="decimal" value={amount}
        placeholder="0" aria-describedby={bad ? "ae-bad" : undefined} aria-invalid={bad ? true : undefined}
        onChange={(e) => { setAmount(e.target.value); setBad(""); }} />
      {bad ? <span id="ae-bad" className="small d-bad">{bad}</span> : <span className="small muted">Another currency works too: USD 20.</span>}

      <label className="lbl" htmlFor="ae-cat">Category</label>
      <select id="ae-cat" value={cid} onChange={(e) => setCid(e.target.value)}>
        {choices.map(({ g, cats }) => (
          <optgroup key={g.id} label={g.name}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        ))}
      </select>
      {cid && book.cats[cid] && (
        <span className="small muted">
          {money(book.actual(y, m, cid) ?? 0)} so far in {MONTHS_LONG[m - 1]}
          {book.planMonthly(y, m, cid) ? ` of ${money(book.planMonthly(y, m, cid)!)} budgeted` : ""}
        </span>
      )}

      <div className="ae-pair">
        <span className="field">
          <label className="lbl" htmlFor="ae-note">Note <span className="muted">(optional)</span></label>
          <input id="ae-note" value={note} maxLength={200} placeholder="e.g. Naivas, lunch, matatu" onChange={(e) => setNote(e.target.value)} />
        </span>
        <span className="field">
          <label className="lbl" htmlFor="ae-day">Day <span className="muted">of {MONTHS_LONG[m - 1].slice(0, 3)}</span></label>
          <input id="ae-day" type="number" min={1} max={daysInMonth} inputMode="numeric" value={dayText} placeholder="–"
            onChange={(e) => { setDayText(e.target.value); setBad(""); }} />
        </span>
      </div>

      {list.length > 0 && (
        <div className="ae-list">
          <span className="lbl">Added in {MONTHS_LONG[m - 1]}</span>
          <ul>
            {list.slice(0, 30).map(({ c, i, e }) => (
              <li key={`${c}-${i}`}>
                <span className="ae-what"><b>{book.cats[c]?.name ?? "Removed category"}</b>{e.note ? <span className="muted"> · {e.note}</span> : null}{e.day ? <span className="muted"> · {e.day}{suffix(e.day)}</span> : null}</span>
                <span className="num">{money(e.amount)}</span>
                <button type="button" className="iconbtn" aria-label={`Take ${money(e.amount)} out of ${book.cats[c]?.name ?? "this category"}`}
                  onClick={() => { change((l) => void removeEntry(l, y, m, c, i), [`y:${y}`]); notify(`Took ${money(e.amount)} out of ${book.cats[c]?.name}.`, true); }}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

const suffix = (d: number) => (d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th");
