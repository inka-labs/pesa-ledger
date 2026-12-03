"""The Excel workbook download: what the page sends comes back as a real .xlsx."""

import io

from openpyxl import load_workbook

from pesa_ledger.workbook import safe_filename

SPEC = {
    "filename": "pesa-ledger-2026",
    "sheets": [
        {
            "name": "Month by month",
            "columns": [{"title": "Month"}, {"title": "Income", "format": "money"}, {"title": "Spent", "format": "money"},
                        {"title": "Left", "format": "money"}, {"title": "Savings rate", "format": "pct"}],
            "rows": [
                ["Jan", 100000, 60000, {"f": "B2-C2"}, 0.2],
                ["Feb", 100000, 70000, {"f": "B3-C3"}, 0.1],
                ["Total", {"f": "SUM(B2:B3)"}, {"f": "SUM(C2:C3)"}, {"f": "B4-C4"}, None],
            ],
            "totals": [2],
            "row_format": {"1": "pct"},
            "note": "One-offs included.",
        },
        {
            "name": "Expenses",
            "columns": [{"title": "Date"}, {"title": "Amount", "format": "money"}, {"title": "Note"}],
            "rows": [["2026-01-03", 450, "=HYPERLINK(\"http://example.com\")"], ["2026-01-04", 1200, "+254 700"]],
            "filter": True,
        },
    ],
}


def test_writes_a_workbook(client):
    r = client.post("/api/export/xlsx", json=SPEC)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    assert 'filename="pesa-ledger-2026.xlsx"' in r.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Month by month", "Expenses"]
    ws = wb["Month by month"]
    assert [c.value for c in ws[1]] == ["Month", "Income", "Spent", "Left", "Savings rate"]
    assert ws["D2"].value == "=B2-C2"
    assert ws["B4"].value == "=SUM(B2:B3)" and ws["B4"].font.bold
    assert ws["B2"].number_format == "#,##0;[Red]-#,##0" and ws["E2"].number_format == "0%"
    assert ws.freeze_panes == "B2"
    assert ws["B3"].number_format == "0%"  # row_format
    assert ws["A6"].value == "One-offs included."
    ex = wb["Expenses"]
    # text that looks like a formula stays text
    assert ex["C2"].data_type == "s" and ex["C2"].value.startswith("=HYPERLINK")
    assert ex.auto_filter.ref == "A1:C3"


def test_refuses_what_excel_would(client):
    bad_name = {**SPEC, "sheets": [{**SPEC["sheets"][0], "name": "a/b"}]}
    assert client.post("/api/export/xlsx", json=bad_name).status_code == 400
    twice = {**SPEC, "sheets": [SPEC["sheets"][0], SPEC["sheets"][0]]}
    assert client.post("/api/export/xlsx", json=twice).status_code == 400
    too_wide = {**SPEC, "sheets": [{**SPEC["sheets"][0], "rows": [[1, 2, 3, 4, 5, 6]]}]}
    assert client.post("/api/export/xlsx", json=too_wide).status_code == 400
    assert client.post("/api/export/xlsx", content=b"not json", headers={"content-type": "application/json"}).status_code == 400


def test_safe_filename():
    assert safe_filename("Year review 2026") == "Year-review-2026.xlsx"
    assert safe_filename("../../etc/passwd") == "etc-passwd.xlsx"
    assert safe_filename("x.xlsx") == "x.xlsx"
