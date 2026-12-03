/** Settings → Download: the Excel workbook of a year, and tidy CSVs of every year (model/exports.ts). */

import { useState } from "react";
import { FileSpreadsheet, FileText } from "lucide-react";
import { useApp } from "../context";
import { balancesCSV, expensesCSV, figuresCSV, monthsCSV } from "../model/exports";
import { downloadText, downloadWorkbook } from "./download";

export function DownloadsPanel() {
  const { book, notify } = useApp();
  // years with figures or a budget, oldest first
  const years = [...book.knownYears()].filter((yy) => book.lastDataMonth(yy) > 0 || book.hasAnyBudget(yy)).sort((a, b) => a - b);
  const [y, setY] = useState(years.includes(book.today.y) ? book.today.y : years.at(-1) ?? book.today.y);
  const [busy, setBusy] = useState(false);
  const hasEntries = years.some((yy) => Object.keys(book.year(yy)?.entries ?? {}).length > 0);
  const hasBalances = book.accounts(true).length > 0;
  const workbook = async () => {
    setBusy(true);
    try { await downloadWorkbook(book, y); }
    catch (e) { notify(`The workbook couldn't be made: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const csv = (name: string, text: string) => downloadText(`pesa-ledger-${name}.csv`, text);
  if (!years.length) return null;
  return (
    <div className="panel downloads">
      <h3>Download</h3>
      <div className="dl-row">
        <span className="dl-icon" aria-hidden><FileSpreadsheet size={18} /></span>
        <div>
          <b>Excel workbook</b>
          <p className="small muted">One year: a summary against the year before, month by month, every category, budget against actual,
            net worth, the expenses you added and the health checks. Totals are formulas, so changing a figure updates them.</p>
        </div>
        <div className="bar">
          <select aria-label="Year" value={y} onChange={(e) => setY(Number(e.target.value))}>
            {[...years].reverse().map((yy) => <option key={yy} value={yy}>{yy}</option>)}
          </select>
          <button className="btn primary" onClick={workbook} disabled={busy}>{busy ? "Making it…" : "Download .xlsx"}</button>
        </div>
      </div>
      <div className="dl-row">
        <span className="dl-icon" aria-hidden><FileText size={18} /></span>
        <div>
          <b>Tidy CSVs</b>
          <p className="small muted">Every year, one row per figure: ready for a pivot table, Google Sheets or pandas.</p>
        </div>
        <div className="bar wrap">
          <button className="btn" onClick={() => csv("figures", figuresCSV(book))}>Figures and budgets</button>
          <button className="btn" onClick={() => csv("months", monthsCSV(book))}>Month totals</button>
          {hasEntries && <button className="btn" onClick={() => csv("expenses", expensesCSV(book))}>Expenses</button>}
          {hasBalances && <button className="btn" onClick={() => csv("balances", balancesCSV(book))}>Balances</button>}
        </div>
      </div>
    </div>
  );
}
