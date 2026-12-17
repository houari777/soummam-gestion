#!/usr/bin/env python3
"""Generate fictional printed supplier invoices for OCR accuracy testing.

Every company, product code, number and price here is invented for testing.
Run:  python3 tests/fixtures-ocr/generate_fixtures.py
Writes the images plus expected.json (the ground truth) next to this script.
Requires Pillow with libraqm (correct Arabic shaping) and the Noto Sans
Arabic / DejaVu Sans fonts.
"""
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
AR = "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf"
AR_B = "/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf"
FR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FR_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
W, H = 1700, 2200
INK = (25, 25, 30)

# The fictional catalogue the accuracy script matches against.
CATALOG = [
    {"id": "p1", "code": "LAIT-01", "barcode": "6194001000011",
     "nameAr": "حليب كامل 1 لتر", "nameFr": "Lait entier 1L", "name": "Lait entier 1L",
     "unit": "Carton", "referencePrice": 1400, "approvedPrice": 1400, "purchasePrice": 1250},
    {"id": "p2", "code": "YAOU-02", "barcode": "6194001000028",
     "nameAr": "زبادي طبيعي 125غ", "nameFr": "Yogourt nature 125g", "name": "Yogourt nature 125g",
     "unit": "Carton", "referencePrice": 980, "approvedPrice": 980, "purchasePrice": 864},
    {"id": "p3", "code": "FROM-03", "barcode": "6194001000035",
     "nameAr": "جبن طري 200غ", "nameFr": "Fromage frais 200g", "name": "Fromage frais 200g",
     "unit": "Carton", "referencePrice": 2700, "approvedPrice": 2700, "purchasePrice": 2400},
    {"id": "p4", "code": "BEUR-04", "barcode": "6194001000042",
     "nameAr": "زبدة 250غ", "nameFr": "Beurre 250g", "name": "Beurre 250g",
     "unit": "Carton", "referencePrice": 4050, "approvedPrice": 4050, "purchasePrice": 3600},
    {"id": "p5", "code": "CREM-05", "barcode": "6194001000059",
     "nameAr": "قشدة طازجة 50سل", "nameFr": "Crème fraîche 50cl", "name": "Crème fraîche 50cl",
     "unit": "Carton", "referencePrice": 1750, "approvedPrice": 1750, "purchasePrice": 1560},
    {"id": "p6", "code": "LBEN-06", "barcode": "6194001000066",
     "nameAr": "لبن رائب 1 لتر", "nameFr": "Lben 1L", "name": "Lben 1L",
     "unit": "Carton", "referencePrice": 1150, "approvedPrice": 1150, "purchasePrice": 1020},
]


def font(path, size):
    return ImageFont.truetype(path, size)


def fmt_space(value):
    """10 000,00"""
    s = f"{value:,.2f}"  # 10,000.00
    return s.replace(",", " ").replace(".", ",")


def fmt_dot(value):
    """10.000,00"""
    s = f"{value:,.2f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def page():
    img = Image.new("RGB", (W, H), (255, 255, 255))
    return img, ImageDraw.Draw(img)


def table_header(d, y, cols, fnt, rtl=False):
    d.rectangle([90, y - 12, W - 90, y + 58], fill=(232, 236, 232))
    d.line([90, y - 12, W - 90, y - 12], fill=INK, width=2)
    d.line([90, y + 58, W - 90, y + 58], fill=INK, width=2)
    for x, label, align in cols:
        d.text((x, y), label, font=fnt, fill=INK,
               anchor={"l": "la", "r": "ra", "c": "ma"}[align],
               direction="rtl" if rtl else "ltr", language="ar" if rtl else "fr")
    return y + 92


def row_lines(d, y, count, step=74):
    for i in range(count + 1):
        yy = y - 14 + i * step
        d.line([90, yy, W - 90, yy], fill=(190, 196, 190), width=1)


def arabic_invoice():
    img, d = page()
    title, bold, body, small = font(AR_B, 58), font(AR_B, 36), font(AR, 36), font(AR, 30)
    d.text((W - 90, 80), "مؤسسة الألبان الوهمية للتوزيع", font=title, fill=INK, anchor="ra", direction="rtl", language="ar")
    d.text((W - 90, 170), "المنطقة الصناعية، ولاية وهمية — سجل تجاري وهمي", font=small, fill=INK, anchor="ra", direction="rtl", language="ar")
    # Labels in Arabic, values in a Latin font, as Algerian print software does.
    d.text((W - 90, 260), "فاتورة بيع رقم:", font=bold, fill=INK, anchor="ra", direction="rtl", language="ar")
    d.text((W - 430, 268), "FA-2026-104", font=font(FR_B, 34), fill=INK, anchor="ra")
    d.text((W - 90, 330), "التاريخ:", font=body, fill=INK, anchor="ra", direction="rtl", language="ar")
    d.text((W - 260, 336), "12/12/2026", font=font(FR, 33), fill=INK, anchor="ra")
    d.text((90, 260), "الزبون: موزع وهمي", font=body, fill=INK, anchor="la", direction="rtl", language="ar")
    # RTL columns, right to left: code | item | qty | unit price | amount | expiry
    cols = [(W - 110, "الرمز", "r"), (W - 380, "الصنف", "r"), (820, "الكمية", "c"),
            (650, "سعر الوحدة", "c"), (440, "المبلغ", "c"), (110, "الصلاحية", "l")]
    y = table_header(d, 470, cols, bold, rtl=True)
    lines = [
        ("LAIT-01", "حليب كامل 1 لتر", 40, 1250, "05/01/2027"),
        ("YAOU-02", "زبادي طبيعي 125غ", 25, 864, "28/12/2026"),
        ("FROM-03", "جبن طري 200غ", 18, 2400, "20/01/2027"),
        ("BEUR-04", "زبدة 250غ", 12, 3600, "15/03/2027"),
        ("MANG-99", "عصير مانجو 1 لتر", 10, 1800, "01/06/2027"),
    ]
    row_lines(d, y, len(lines))
    for code, name, qty, price, expiry in lines:
        d.text((W - 110, y), code, font=font(FR, 32), fill=INK, anchor="ra")
        d.text((W - 380, y - 4), name, font=body, fill=INK, anchor="ra", direction="rtl", language="ar")
        d.text((820, y), str(qty), font=font(FR, 34), fill=INK, anchor="ma")
        d.text((650, y), fmt_space(price), font=font(FR, 32), fill=INK, anchor="ma")
        d.text((440, y), fmt_space(qty * price), font=font(FR, 32), fill=INK, anchor="ma")
        d.text((110, y), expiry, font=font(FR, 30), fill=INK, anchor="la")
        y += 74
    total = sum(q * p for _, _, q, p, _ in lines)
    y += 40
    d.text((W - 90, y), "المجموع الإجمالي:", font=bold, fill=INK,
           anchor="ra", direction="rtl", language="ar")
    d.text((W - 420, y + 8), f"{fmt_dot(total)}", font=font(FR_B, 36), fill=INK, anchor="ra")
    d.text((W - 700, y), "دج", font=bold, fill=INK, anchor="ra", direction="rtl", language="ar")
    d.text((W - 90, y + 90), "الدفع عند الاستلام — شكرا لثقتكم", font=small, fill=INK,
           anchor="ra", direction="rtl", language="ar")
    img.save(HERE / "invoice-arabic.png")
    return {"file": "invoice-arabic.png", "kind": "arabic", "number": "FA-2026-104",
            "date": "2026-12-12", "total": total,
            "lines": [{"code": c, "quantity": q, "price": p, "known": c != "MANG-99"}
                      for c, _, q, p, _ in lines]}


def french_invoice():
    img, d = page()
    title, bold, body, small = font(FR_B, 50), font(FR_B, 34), font(FR, 33), font(FR, 28)
    d.text((90, 80), "SARL LAITERIE FICTIVE", font=title, fill=INK)
    d.text((90, 160), "Zone industrielle fictive - RC fictif - NIF fictif", font=small, fill=INK)
    d.text((90, 250), "FACTURE N° FF-2026-087", font=bold, fill=INK)
    d.text((90, 315), "Date : 10/12/2026", font=body, fill=INK)
    d.text((W - 90, 250), "Client : Distributeur fictif", font=body, fill=INK, anchor="ra")
    cols = [(110, "Code", "l"), (330, "Désignation", "l"), (980, "Qté", "c"),
            (1180, "Prix unit.", "c"), (1450, "Montant", "c")]
    y = table_header(d, 450, cols, bold)
    lines = [
        ("LAIT-01", "Lait entier 1L", 32, 1240),
        ("CREM-05", "Crème fraîche 50cl", 20, 1560),
        ("YAOU-02", "Yogourt nature 125g", 30, 850.50),
        ("FROM-03", "Fromage frais 200g", 15, 2380),
    ]
    row_lines(d, y, len(lines))
    for code, name, qty, price in lines:
        d.text((110, y), code, font=body, fill=INK)
        d.text((330, y), name, font=body, fill=INK)
        d.text((980, y), str(qty), font=body, fill=INK, anchor="ma")
        d.text((1180, y), fmt_dot(price), font=body, fill=INK, anchor="ma")
        d.text((1450, y), fmt_dot(qty * price), font=body, fill=INK, anchor="ma")
        y += 74
    total = sum(q * p for _, _, q, p in lines)
    y += 40
    d.text((W - 90, y), f"Total TTC : {fmt_dot(total)} DA", font=bold, fill=INK, anchor="ra")
    d.text((90, y + 100), "Arrêtée à la somme indiquée ci-dessus.", font=small, fill=INK)
    img.save(HERE / "invoice-french.png")
    return {"file": "invoice-french.png", "kind": "french", "number": "FF-2026-087",
            "date": "2026-12-10", "total": total,
            "lines": [{"code": c, "quantity": q, "price": p, "known": True}
                      for c, _, q, p in lines]}


def dairy_distributor():
    """Dense distributor style: reference, article, cartons, P.U., amount, DLC."""
    img, d = page()
    title, bold, body, small = font(FR_B, 44), font(FR_B, 30), font(FR, 30), font(FR, 26)
    d.text((90, 70), "DISTRIBUTION PRODUITS LAITIERS (FICTIF)", font=title, fill=INK)
    d.text((90, 145), "Dépôt régional fictif - Tél. 000 000 000", font=small, fill=INK)
    d.line([90, 210, W - 90, 210], fill=INK, width=3)
    d.text((90, 240), "Facture / Bon de livraison N° BL-2026-3312", font=bold, fill=INK)
    d.text((90, 300), "Date : 14/12/2026", font=body, fill=INK)
    d.text((W - 90, 300), "Tournée : Secteur fictif 3", font=body, fill=INK, anchor="ra")
    d.text((90, 355), "Client : Dépôt distributeur fictif", font=body, fill=INK)
    cols = [(110, "Réf.", "l"), (300, "Article", "l"), (820, "Colis", "c"),
            (1020, "P.U. HT", "c"), (1260, "Montant", "c"), (1520, "DLC", "c")]
    y = table_header(d, 460, cols, bold)
    lines = [
        ("LAIT-01", "Lait entier 1L", 120, 1235, "04/01/2027"),
        ("LBEN-06", "Lben 1L", 60, 1020, "26/12/2026"),
        ("YAOU-02", "Yogourt nature 125g", 85, 858, "30/12/2026"),
        ("CREM-05", "Crème fraîche 50cl", 40, 1545, "18/01/2027"),
        ("BEUR-04", "Beurre 250g", 24, 3575, "10/03/2027"),
        ("FLAN-77", "Flan caramel 100g", 36, 720, "02/01/2027"),
    ]
    row_lines(d, y, len(lines), step=68)
    for code, name, qty, price, dlc in lines:
        d.text((110, y), code, font=body, fill=INK)
        d.text((300, y), name, font=body, fill=INK)
        d.text((820, y), str(qty), font=body, fill=INK, anchor="ma")
        d.text((1020, y), fmt_space(price), font=body, fill=INK, anchor="ma")
        d.text((1260, y), fmt_space(qty * price), font=body, fill=INK, anchor="ma")
        d.text((1520, y), dlc, font=font(FR, 28), fill=INK, anchor="ma")
        y += 68
    total = sum(q * p for _, _, q, p, _ in lines)
    y += 36
    d.text((W - 90, y), f"Total HT : {fmt_space(total)} DA", font=body, fill=INK, anchor="ra")
    d.text((W - 90, y + 62), f"Net à payer : {fmt_space(total)} DA", font=bold, fill=INK, anchor="ra")
    d.text((90, y + 150), "Signature et cachet :", font=small, fill=INK)
    img.save(HERE / "invoice-dairy-distributor.png")
    return {"file": "invoice-dairy-distributor.png", "kind": "dairy-distributor",
            "number": "BL-2026-3312", "date": "2026-12-14", "total": total,
            "lines": [{"code": c, "quantity": q, "price": p, "known": c != "FLAN-77"}
                      for c, _, q, p, _ in lines]}


def tilted_noisy():
    """Phone-photo style: slight tilt, speckle noise, mild blur, JPEG."""
    img, d = page()
    title, bold, body, small = font(FR_B, 46), font(FR_B, 33), font(FR, 32), font(FR, 27)
    d.text((90, 80), "GROSSISTE ALIMENTAIRE FICTIF", font=title, fill=INK)
    d.text((90, 250), "FACTURE N° FG-2026-512", font=bold, fill=INK)
    d.text((90, 315), "Date : 15/12/2026", font=body, fill=INK)
    cols = [(110, "Code", "l"), (330, "Désignation", "l"), (980, "Qté", "c"),
            (1180, "Prix unit.", "c"), (1450, "Montant", "c")]
    y = table_header(d, 450, cols, bold)
    lines = [
        ("LAIT-01", "Lait entier 1L", 50, 1245),
        ("YAOU-02", "Yogourt nature 125g", 40, 862),
        ("LBEN-06", "Lben 1L", 35, 1015),
        ("FROM-03", "Fromage frais 200g", 16, 2390),
    ]
    row_lines(d, y, len(lines))
    for code, name, qty, price in lines:
        d.text((110, y), code, font=body, fill=INK)
        d.text((330, y), name, font=body, fill=INK)
        d.text((980, y), str(qty), font=body, fill=INK, anchor="ma")
        d.text((1180, y), fmt_space(price), font=body, fill=INK, anchor="ma")
        d.text((1450, y), fmt_space(qty * price), font=body, fill=INK, anchor="ma")
        y += 74
    total = sum(q * p for _, _, q, p in lines)
    y += 40
    d.text((W - 90, y), f"Total TTC : {fmt_space(total)} DA", font=bold, fill=INK, anchor="ra")
    # Photo degradation: rotate on a grey background, speckle, blur.
    rotated = img.rotate(1.6, resample=Image.BICUBIC, expand=False, fillcolor=(210, 210, 212))
    rnd = random.Random(42)
    px = rotated.load()
    for _ in range(26000):
        x, yy = rnd.randrange(W), rnd.randrange(H)
        v = rnd.randrange(90, 200)
        px[x, yy] = (v, v, v)
    rotated = rotated.filter(ImageFilter.GaussianBlur(0.7))
    rotated.save(HERE / "invoice-tilted-noisy.jpg", quality=82)
    return {"file": "invoice-tilted-noisy.jpg", "kind": "tilted-noisy",
            "number": "FG-2026-512", "date": "2026-12-15", "total": total,
            "lines": [{"code": c, "quantity": q, "price": p, "known": True}
                      for c, _, q, p in lines]}


if __name__ == "__main__":
    invoices = [arabic_invoice(), french_invoice(), dairy_distributor(), tilted_noisy()]
    (HERE / "expected.json").write_text(
        json.dumps({"catalog": CATALOG, "invoices": invoices}, ensure_ascii=False, indent=2),
        encoding="utf-8")
    for inv in invoices:
        print(inv["file"], inv["number"], inv["date"], inv["total"], len(inv["lines"]), "lines")
