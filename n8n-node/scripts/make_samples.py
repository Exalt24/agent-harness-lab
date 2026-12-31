"""Draws made-up bank statements (PDF, plus a tilted low resolution scan) and the answer key beside them."""
import json
import random
import sys
from datetime import date, timedelta
from pathlib import Path

import fitz

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "samples")
PAYEES = ["CORNER GROCERY", "CITY WATER UTILITY", "METRO TRANSIT", "BLUEBIRD CAFE", "NORTHSIDE PHARMACY",
          "ONLINE BOOKSTORE", "PHONE PLAN", "GYM MEMBERSHIP", "HARDWARE SUPPLY", "STREAMING SERVICE"]


def statement(seed: int, lines: int, month: int) -> dict:
    rng = random.Random(seed)
    start = date(2026, month, 1)
    opening = rng.randrange(150000, 900000)
    rows = []
    for i in range(lines):
        day = start + timedelta(days=min(27, i * 27 // max(1, lines - 1)))
        if i % 9 == 0:
            rows.append((day, "PAYROLL DEPOSIT", rng.randrange(180000, 320000)))
        else:
            rows.append((day, rng.choice(PAYEES), -rng.randrange(399, 24000)))
    return {
        "bank_name": "Harbor Sample Bank",
        "account_last4": f"{rng.randrange(1000, 9999)}",
        "period_start": start.isoformat(),
        "period_end": date(2026, month, 28).isoformat(),
        "opening_balance": opening / 100,
        "closing_balance": (opening + sum(r[2] for r in rows)) / 100,
        "transactions": [{"date": d.isoformat(), "description": text, "amount": c / 100} for d, text, c in rows],
    }


def draw(data: dict, path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=612, height=792)
    put = lambda x, y, text, size=10: page.insert_text((x, y), text, fontsize=size)
    put(50, 60, data["bank_name"] + "  (SAMPLE, NOT A REAL BANK)", 15)
    put(50, 84, f"Account number: ****{data['account_last4']}")
    put(50, 100, f"Statement period: {data['period_start']} to {data['period_end']}")
    put(50, 120, f"Opening balance: {data['opening_balance']:,.2f}")
    put(50, 136, f"Closing balance: {data['closing_balance']:,.2f}")
    put(50, 168, "Date")
    put(150, 168, "Description")
    put(450, 168, "Amount")
    page.draw_line((50, 174), (560, 174))
    y = 190
    for row in data["transactions"]:
        put(50, y, row["date"])
        put(150, y, row["description"])
        put(450, y, f"{row['amount']:,.2f}")
        y += 17
    doc.save(path)
    doc.close()


def scan(pdf: Path, png: Path) -> None:
    doc = fitz.open(pdf)
    matrix = fitz.Matrix(1.45, 1.45).prerotate(1.3)
    doc[0].get_pixmap(matrix=matrix, colorspace=fitz.csGRAY).save(png)
    doc.close()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    key = {}
    for name, seed, lines, month in [("march", 11, 12, 3), ("april", 23, 18, 4), ("may", 37, 24, 5),
                                     ("june", 41, 30, 6), ("july", 53, 16, 7), ("august", 67, 20, 8)]:
        data = statement(seed, lines, month)
        pdf = OUT / f"{name}.pdf"
        if name == "august":
            # A statement whose printed closing balance is wrong, as an edited document would be.
            draw({**data, "closing_balance": data["closing_balance"] + 250.0}, pdf)
            data = {**data, "closing_balance": data["closing_balance"] + 250.0}
        else:
            draw(data, pdf)
        key[pdf.name] = data
        if name in ("may", "july"):
            png = OUT / f"{name}_scan.png"
            scan(pdf, png)
            key[png.name] = data
    (OUT / "answer_key.json").write_text(json.dumps(key, indent=1), encoding="utf-8")
    print(f"wrote {len(key)} documents to {OUT}")


if __name__ == "__main__":
    main()
