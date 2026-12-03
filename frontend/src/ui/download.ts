/** Save text or a file through the browser's own download. */

import { api } from "../api";
import type { Book } from "../model/ledger";
import { mk, thisMonth } from "../model/ledger";
import { yearWorkbook } from "../model/exports";

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(name: string, text: string, type = "text/csv") {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadCSV(csv: string) {
  const t = thisMonth();
  downloadText(`pesa-ledger-${t.y}-${mk(t.m)}.csv`, csv);
}

/** The Excel workbook of one year: the page works the tables out, the server writes the file. */
export async function downloadWorkbook(book: Book, y: number) {
  const spec = yearWorkbook(book, y);
  downloadBlob(`${spec.filename}.xlsx`, await api.workbook(spec));
}
