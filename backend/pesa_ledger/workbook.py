"""Excel workbooks for "Download": the page works out the tables (the budget and the figures' rules live in
the page's model), and this writes them as a real .xlsx with openpyxl: number formats, totals as formulas,
frozen headers and filters, sensible column widths.

A cell is a number, a piece of text, empty (None), or {"f": "SUM(B2:B13)"} for a formula. Text is always
written as text, even when it starts with "=", so a note can never turn into a formula when the file opens."""

from __future__ import annotations

import io
import re
from typing import Annotated, Literal, Union

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from . import __version__

Format = Literal["text", "money", "pct", "num", "int"]

FORMATS: dict[str, str] = {
    "money": "#,##0;[Red]-#,##0",
    "pct": "0%",
    "num": "#,##0.0",
    "int": "0",
    "text": "@",
}

INK = "1F3A2E"
HEAD_FILL = PatternFill("solid", fgColor="E3EEE8")
TOTAL_FILL = PatternFill("solid", fgColor="F3F6F4")
THIN = Side(style="thin", color="B9C7BF")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Formula(Strict):
    f: Annotated[str, StringConstraints(min_length=1, max_length=2000)]


Cell = Union[None, float, int, Annotated[str, StringConstraints(max_length=5000)], Formula]


class Column(Strict):
    title: Annotated[str, StringConstraints(max_length=100)]
    format: Format = "text"
    width: Annotated[float, Field(ge=4, le=80)] | None = None


class Sheet(Strict):
    # Excel's own limits: 31 characters, none of []:*?/\
    name: Annotated[str, StringConstraints(min_length=1, max_length=31, pattern=r"^[^\[\]:*?/\\]+$")]
    columns: list[Column] = Field(min_length=1, max_length=60)
    rows: list[list[Cell]] = Field(default_factory=list, max_length=100_000)
    # indexes into rows of the ones to show as totals (bold, ruled above)
    totals: list[int] = Field(default_factory=list, max_length=1000)
    # columns kept in view while scrolling sideways (the header row always is)
    # a row whose numbers read differently from their columns (a savings rate among sums of money)
    row_format: dict[int, Format] = Field(default_factory=dict, max_length=100)
    freeze_cols: Annotated[int, Field(ge=0, le=5)] = 1
    filter: bool = False
    # a line under the table: where the figures come from, what's left out
    note: Annotated[str, StringConstraints(max_length=500)] = ""


class WorkbookSpec(Strict):
    filename: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    sheets: list[Sheet] = Field(min_length=1, max_length=20)


def safe_filename(name: str) -> str:
    """Letters, digits, dashes, dots and underscores only, ending in .xlsx."""
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", name.removesuffix(".xlsx")).strip("-.") or "pesa-ledger"
    return f"{stem[:100]}.xlsx"


def build(spec: WorkbookSpec) -> bytes:
    names = [s.name for s in spec.sheets]
    if len({n.lower() for n in names}) != len(names):
        raise ValueError("Two sheets have the same name.")
    wb = Workbook()
    wb.remove(wb.active)
    wb.properties.creator = f"Pesa Ledger {__version__}"
    for sheet in spec.sheets:
        _write(wb.create_sheet(sheet.name), sheet)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _write(ws, sheet: Sheet) -> None:
    cols = sheet.columns
    for j, col in enumerate(cols, start=1):
        c = ws.cell(row=1, column=j, value=col.title)
        c.data_type = "s"
        c.font = Font(bold=True, color=INK)
        c.fill = HEAD_FILL
        c.border = Border(bottom=THIN)
        c.alignment = Alignment(horizontal="left" if col.format == "text" else "right", vertical="center", wrap_text=True)
    totals = set(sheet.totals)
    widths = [max(len(col.title), 6) for col in cols]
    for i, row in enumerate(sheet.rows, start=2):
        if len(row) > len(cols):
            raise ValueError(f"Sheet {sheet.name}: row {i} has more cells than columns.")
        is_total = (i - 2) in totals
        for j, value in enumerate(row, start=1):
            col = cols[j - 1]
            c = ws.cell(row=i, column=j)
            if isinstance(value, Formula):
                c.value = "=" + value.f
            elif isinstance(value, str):
                c.value = value
                c.data_type = "s"  # never a formula, whatever it starts with
                widths[j - 1] = max(widths[j - 1], min(len(value), 60))
            else:
                c.value = value
                if value is not None:
                    widths[j - 1] = max(widths[j - 1], len(f"{value:,.0f}") + 1)
            fmt = sheet.row_format.get(i - 2, col.format) if col.format != "text" else "text"
            if fmt != "text":
                c.number_format = FORMATS[fmt]
            if is_total:
                c.font = Font(bold=True)
                c.fill = TOTAL_FILL
                c.border = Border(top=THIN)
    for j, col in enumerate(cols, start=1):
        ws.column_dimensions[get_column_letter(j)].width = col.width or min(max(widths[j - 1] + 2, 8), 60)
    ws.freeze_panes = ws.cell(row=2, column=sheet.freeze_cols + 1)
    if sheet.filter and sheet.rows:
        ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{len(sheet.rows) + 1}"
    if sheet.note:
        n = ws.cell(row=len(sheet.rows) + 3, column=1, value=sheet.note)
        n.data_type = "s"
        n.font = Font(italic=True, color="5B6B63")
