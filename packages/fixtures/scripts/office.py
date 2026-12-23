"""Step 1: writes the DOCX, XLSX and PPTX samples. See ../README.md.

Usage: python3 office.py OUTPUT_DIRECTORY
Needs python-docx 1.2.0, openpyxl 3.1.5, python-pptx 1.0.2 and LibreOffice.
"""

import datetime
import pathlib
import re
import subprocess
import sys
import tempfile
import zipfile

import docx
import openpyxl
import pptx
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as SlideColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu, Inches
from pptx.util import Pt as SlidePt

OUT = pathlib.Path(sys.argv[1])
DATE = datetime.datetime(2026, 12, 23)
GREEN, DARK, SOFT, GREY = "365414", "191D17", "E4EDCF", "51574B"
FONT = "Arial"
AUTHOR = "AI Hub"

PRODUCTS = [
    ("Kopi Susu Arunika", 1240, 18_000),
    ("Latte", 540, 25_000),
    ("Americano", 620, 20_000),
    ("Roti Bakar", 460, 17_000),
    ("Teh Tarik", 380, 15_000),
]
WEEKS = [14_210_000, 15_060_000, 15_480_000, 16_990_000]
PREVIOUS = 58_800_000
TOTAL = sum(units * price for _, units, price in PRODUCTS)
UNITS = sum(units for _, units, _ in PRODUCTS)
assert TOTAL == sum(WEEKS) == 61_740_000 and UNITS == 3_240

TEXTS = {
    "id": {
        "file": "contoh-laporan-penjualan",
        "title": "Laporan Penjualan Bulanan",
        "shop": "Kedai Kopi Arunika",
        "period": "November 2026",
        "label": "CONTOH SIMULASI. Bukan hasil AI. Semua data fiktif.",
        "summary": "Ringkasan",
        "summary_text": "Penjualan November mencapai Rp61.740.000, naik 5,0% dari Oktober "
        "(Rp58.800.000). Kedai menjual 3.240 item. Kopi Susu Arunika adalah produk terlaris, "
        "dengan 36,2% dari penjualan.",
        "products": "Penjualan per produk",
        "weeks": "Penjualan per minggu",
        "week": "Minggu",
        "head": ["Produk", "Terjual", "Harga (Rp)", "Penjualan (Rp)", "Porsi"],
        "total": "Total",
        "previous": "Oktober 2026",
        "change": "Perubahan",
        "sales": "Penjualan (Rp)",
        "millions": "Penjualan dalam juta rupiah",
        "next": "Saran untuk Desember",
        "advice": [
            "Siapkan stok susu lebih banyak untuk minggu ke-4, minggu paling ramai.",
            "Coba paket Latte dengan Roti Bakar untuk menaikkan penjualan makanan.",
            "Catat penjualan per jam agar jadwal karyawan sesuai dengan jam ramai.",
        ],
        "findings": ["Total penjualan", "Dibanding Oktober", "Item terjual"],
        "sheets": ["Ringkasan", "Produk", "Minggu"],
        "headline_products": "Sepertiga penjualan berasal dari Kopi Susu Arunika",
        "headline_weeks": "Penjualan naik setiap minggu, tertinggi di minggu ke-4",
    },
    "en": {
        "file": "sample-sales-report",
        "title": "Monthly Sales Report",
        "shop": "Kedai Kopi Arunika",
        "period": "November 2026",
        "label": "SIMULATED SAMPLE. Not an AI result. All data is invented.",
        "summary": "Summary",
        "summary_text": "Sales in November reached Rp61,740,000, up 5.0% from October "
        "(Rp58,800,000). The shop sold 3,240 items. Kopi Susu Arunika was the best seller, "
        "with 36.2% of sales.",
        "products": "Sales by product",
        "weeks": "Sales by week",
        "week": "Week",
        "head": ["Product", "Sold", "Price (Rp)", "Sales (Rp)", "Share"],
        "total": "Total",
        "previous": "October 2026",
        "change": "Change",
        "sales": "Sales (Rp)",
        "millions": "Sales in millions of rupiah",
        "next": "Suggestions for December",
        "advice": [
            "Stock more milk for week 4, the busiest week.",
            "Try a set of Latte and Roti Bakar to raise food sales.",
            "Record sales by hour, so that staff schedules match the busy hours.",
        ],
        "findings": ["Total sales", "Compared with October", "Items sold"],
        "sheets": ["Summary", "Products", "Weeks"],
        "headline_products": "A third of sales came from Kopi Susu Arunika",
        "headline_weeks": "Sales rose every week and were highest in week 4",
    },
}


def number(value, locale):
    text = f"{value:,}"
    return text.replace(",", ".") if locale == "id" else text


def percent(value, locale):
    text = f"{value * 100:.1f}%"
    return text.replace(".", ",") if locale == "id" else text


def properties(target, t, locale):
    target.author = AUTHOR
    target.title = f"{t['title']} - {t['shop']}"
    target.subject = t["label"]
    target.language = "id-ID" if locale == "id" else "en-US"
    target.created = target.modified = DATE
    target.last_modified_by = AUTHOR


def write_docx(t, locale, path):
    document = docx.Document()
    properties(document.core_properties, t, locale)
    document.core_properties.comments = t["label"]
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2.2)
    section.top_margin = section.bottom_margin = Cm(2)
    for name, size, color in [
        ("Normal", 11, DARK),
        ("Title", 26, GREEN),
        ("Heading 1", 15, GREEN),
        ("List Bullet", 11, DARK),
    ]:
        style = document.styles[name]
        style.font.name, style.font.size = FONT, Pt(size)
        style.font.color.rgb = RGBColor.from_string(color)
        fonts = style.element.get_or_add_rPr().get_or_add_rFonts()
        for key in list(fonts.attrib):
            if "Theme" in key:
                del fonts.attrib[key]
        for script in ("ascii", "hAnsi", "eastAsia", "cs"):
            fonts.set(qn(f"w:{script}"), FONT)
    language = OxmlElement("w:lang")
    language.set(qn("w:val"), document.core_properties.language)
    document.styles["Normal"].element.get_or_add_rPr().append(language)

    for part in (section.header, section.footer):
        paragraph = part.paragraphs[0]
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run(t["label"])
        run.bold, run.font.size = True, Pt(9)
        run.font.color.rgb = RGBColor.from_string(GREY)

    document.add_paragraph(t["title"], style="Title")
    document.add_paragraph(f"{t['shop']} · {t['period']}")
    document.add_heading(t["summary"], 1)
    document.add_paragraph(t["summary_text"])

    def table(rows, widths):
        result = document.add_table(rows=0, cols=len(widths))
        result.style, result.alignment = "Table Grid", WD_TABLE_ALIGNMENT.CENTER
        result.autofit = False
        for column, width in zip(result.columns, widths):
            column.width = Cm(width)
        for index, values in enumerate(rows):
            row = result.add_row()
            strong = index in (0, len(rows) - 1)
            if index == 0:
                row._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
            for column, (cell, value) in enumerate(zip(row.cells, values)):
                cell.width = Cm(widths[column])
                paragraph = cell.paragraphs[0]
                paragraph.paragraph_format.space_before = Pt(3)
                paragraph.paragraph_format.space_after = Pt(3)
                if column:
                    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                paragraph.add_run(value).bold = strong
                if strong:
                    shade = OxmlElement("w:shd")
                    shade.set(qn("w:val"), "clear")
                    shade.set(qn("w:fill"), SOFT)
                    cell._tc.get_or_add_tcPr().append(shade)

    document.add_heading(t["products"], 1)
    table(
        [t["head"]]
        + [
            [name, number(units, locale), number(price, locale), number(units * price, locale),
             percent(units * price / TOTAL, locale)]
            for name, units, price in PRODUCTS
        ]
        + [[t["total"], number(UNITS, locale), "", number(TOTAL, locale), percent(1, locale)]],
        [5.2, 2.3, 2.9, 3.8, 2.2],
    )
    document.add_heading(t["weeks"], 1)
    table(
        [[t["week"], t["sales"]]]
        + [[str(index), number(value, locale)] for index, value in enumerate(WEEKS, 1)]
        + [[t["total"], number(TOTAL, locale)]],
        [4, 5],
    )
    document.add_heading(t["next"], 1)
    for line in t["advice"]:
        document.add_paragraph(line, style="List Bullet")
    document.save(path)


def write_xlsx(t, locale, path):
    book = openpyxl.Workbook()
    summary, products, weeks = book.active, book.create_sheet(), book.create_sheet()
    head, line = PatternFill("solid", fgColor=SOFT), Side(style="thin", color="D0D4C9")

    def cell(sheet, address, value, *, bold=False, fill=False, form=None, size=11, color=DARK):
        target = sheet[address]
        target.value = value
        target.font = Font(name=FONT, size=size, bold=bold, color=color)
        if form:
            target.number_format = form
        if fill:
            target.fill = head
            target.border = Border(bottom=line)
            target.alignment = Alignment(wrap_text=True, vertical="center")

    for sheet, name, heading in zip(
        (summary, products, weeks), t["sheets"], (t["title"], t["products"], t["weeks"])
    ):
        sheet.title = name
        sheet.sheet_view.showGridLines = False
        cell(sheet, "A1", heading, bold=True, size=16, color=GREEN)
        cell(sheet, "A2", f"{t['shop']} · {t['period']}", color=GREY)
        cell(sheet, "A3", t["label"], bold=True, color=GREY)
        sheet.oddFooter.center.text = t["label"]
        sheet.page_setup.orientation = "landscape"
        sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
        sheet.page_setup.fitToHeight = 1
        sheet.sheet_properties.pageSetUpPr = openpyxl.worksheet.properties.PageSetupProperties(
            fitToPage=True
        )

    for column, title in zip("ABCDE", t["head"]):
        cell(products, f"{column}5", title, bold=True, fill=True)
        if column != "A":
            products[f"{column}5"].alignment = Alignment(horizontal="right")
    last = 5 + len(PRODUCTS)
    for row, (name, units, price) in enumerate(PRODUCTS, 6):
        cell(products, f"A{row}", name)
        cell(products, f"B{row}", units, form="#,##0")
        cell(products, f"C{row}", price, form="#,##0")
        cell(products, f"D{row}", f"=B{row}*C{row}", form="#,##0")
        cell(products, f"E{row}", f"=D{row}/$D${last + 1}", form="0.0%")
    cell(products, f"A{last + 1}", t["total"], bold=True, fill=True)
    cell(products, f"B{last + 1}", f"=SUM(B6:B{last})", bold=True, fill=True, form="#,##0")
    cell(products, f"C{last + 1}", None, fill=True)
    cell(products, f"D{last + 1}", f"=SUM(D6:D{last})", bold=True, fill=True, form="#,##0")
    cell(products, f"E{last + 1}", f"=SUM(E6:E{last})", bold=True, fill=True, form="0.0%")
    products.freeze_panes = "A6"

    cell(weeks, "A5", t["week"], bold=True, fill=True)
    cell(weeks, "B5", t["sales"], bold=True, fill=True)
    weeks["B5"].alignment = Alignment(horizontal="right")
    for row, value in enumerate(WEEKS, 6):
        cell(weeks, f"A{row}", row - 5)
        cell(weeks, f"B{row}", value, form="#,##0")
        weeks[f"A{row}"].alignment = Alignment(horizontal="left")
    cell(weeks, "A10", t["total"], bold=True, fill=True)
    cell(weeks, "B10", "=SUM(B6:B9)", bold=True, fill=True, form="#,##0")

    rows = [
        (t["findings"][0], f"='{t['sheets'][1]}'!D{last + 1}", "#,##0"),
        (t["previous"], PREVIOUS, "#,##0"),
        (t["change"], "=B5/B6-1", "0.0%"),
        (t["findings"][2], f"='{t['sheets'][1]}'!B{last + 1}", "#,##0"),
    ]
    for row, (name, value, form) in enumerate(rows, 5):
        cell(summary, f"A{row}", name, bold=True, fill=True)
        cell(summary, f"B{row}", value, fill=True, form=form)

    for sheet, widths in ((summary, (30, 18)), (products, (26, 12, 14, 18, 10)), (weeks, (16, 20))):
        for column, width in zip("ABCDE", widths):
            sheet.column_dimensions[column].width = width

    def chart(sheet, column, labels, end, anchor, title):
        bars = BarChart()
        bars.type, bars.style, bars.legend = "col", 10, None
        bars.title, bars.gapWidth = title, 60
        bars.height, bars.width = 8, 16
        bars.add_data(Reference(sheet, min_col=column, min_row=6, max_row=end))
        bars.set_categories(Reference(sheet, min_col=labels, min_row=6, max_row=end))
        bars.series[0].graphicalProperties.solidFill = GREEN
        bars.y_axis.scaling.min = 0
        bars.y_axis.numFmt, bars.y_axis.delete, bars.x_axis.delete = "#,##0", False, False
        return bars, anchor

    for sheet, args in (
        (products, (4, 1, last, "A13", f"{t['products']} (Rp)")),
        (weeks, (2, 1, 9, "A12", f"{t['weeks']} (Rp)")),
    ):
        bars, anchor = chart(sheet, *args)
        sheet.add_chart(bars, anchor)
    properties_of = book.properties
    properties_of.creator = properties_of.lastModifiedBy = AUTHOR
    properties_of.title, properties_of.description = f"{t['title']} - {t['shop']}", t["label"]
    properties_of.created = properties_of.modified = DATE
    book.save(path)
    store_results(path)


def store_results(path):
    """Protected View in Excel shows stored results only, and openpyxl stores none."""
    with tempfile.TemporaryDirectory() as directory:
        convert(path, "xlsx", directory)
        values = openpyxl.load_workbook(pathlib.Path(directory) / path.name, data_only=True)
    names = values.sheetnames

    def patch(name, data):
        sheet = re.fullmatch(r"xl/worksheets/sheet(\d)\.xml", name)
        if not sheet:
            return data
        source = values[names[int(sheet[1]) - 1]]

        def fill(match):
            value = source[match[1]].value
            assert isinstance(value, (int, float)), (path, match[1], value)
            return f"{match[0][: match[0].index('</f>')]}</f><v>{value!r}</v></c>"

        text, count = re.subn(
            r'<c r="([A-Z]+\d+)"[^>]*><f>[^<]*</f><v ?/?>(?:</v>)?</c>', fill, data.decode()
        )
        assert count == text.count("<f>"), "every formula needs a stored result"
        return text.encode()

    rewrite(path, patch)


def write_pptx(t, locale, path):
    deck = pptx.Presentation()
    properties(deck.core_properties, t, locale)
    deck.core_properties.comments = t["label"]
    deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)

    def text(slide, content, left, top, width, height, size, color=DARK, bold=False):
        box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
        style(box.text_frame, content, size, color, bold)

    def style(frame, content, size, color, bold):
        frame.word_wrap = True
        for index, part in enumerate(content if isinstance(content, list) else [content]):
            paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            paragraph.space_after = SlidePt(size * 0.6)
            run = paragraph.add_run()
            run.text = part
            run.font.name, run.font.size, run.font.bold = FONT, SlidePt(size), bold
            run.font.color.rgb = SlideColor.from_string(color)

    def add(title, size=28):
        slide = deck.slides.add_slide(deck.slide_layouts[5])
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = SlideColor.from_string("F5F3EE")
        heading = slide.shapes.title
        heading.left, heading.top = Inches(0.8), Inches(0.6)
        heading.width, heading.height = Inches(11.7), Inches(1.1)
        style(heading.text_frame, title, size, GREEN, True)
        heading.text_frame.paragraphs[0].alignment = 1
        text(slide, t["label"], 0.8, 6.8, 11.7, 0.4, 12, GREY, True)
        return slide

    slide = add(t["title"], 48)
    slide.shapes.title.top = Inches(2)
    text(slide, f"{t['shop']} · {t['period']}", 0.8, 3.2, 11.7, 0.6, 22, GREY)
    facts = [
        f"Rp{number(TOTAL, locale)}",
        f"+{percent(TOTAL / PREVIOUS - 1, locale)}",
        number(UNITS, locale),
    ]
    for index, (value, name) in enumerate(zip(facts, t["findings"])):
        left = 0.8 + index * 4
        card = slide.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, Inches(left), Inches(4.4), Inches(3.7), Inches(1.7)
        )
        card.fill.solid()
        card.fill.fore_color.rgb = SlideColor.from_string(SOFT)
        card.line.fill.background()
        card.shadow.inherit = False
        text(slide, value, left + 0.15, 4.55, 3.4, 0.7, 28, GREEN, True)
        text(slide, name, left + 0.15, 5.35, 3.4, 0.5, 16)

    for title, labels, values in (
        (t["headline_products"], [p[0] for p in PRODUCTS], [p[1] * p[2] for p in PRODUCTS]),
        (t["headline_weeks"], [f"{t['week']} {n}" for n in range(1, 5)], WEEKS),
    ):
        slide = add(title)
        data = CategoryChartData(number_format="0.0")
        data.categories = labels
        data.add_series(t["millions"], [value / 1_000_000 for value in values])
        text(slide, t["millions"], 0.8, 1.6, 11.7, 0.5, 16, GREY)
        frame = slide.shapes.add_chart(
            XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.8), Inches(2.1), Inches(11.7), Inches(4.5), data
        )
        described = "; ".join(f"{name}: {value / 1_000_000:.1f}" for name, value in zip(labels, values))
        frame._element.nvGraphicFramePr.cNvPr.set("descr", f"{t['millions']}. {described}")
        chart = frame.chart
        chart.value_axis.minimum_scale = 0
        chart.has_legend = chart.has_title = False
        chart.font.name, chart.font.size = FONT, SlidePt(16)
        chart.value_axis.visible = chart.value_axis.has_major_gridlines = False
        plot = chart.plots[0]
        plot.gap_width, plot.has_data_labels = 60, True
        plot.data_labels.position = XL_LABEL_POSITION.OUTSIDE_END
        plot.series[0].format.fill.solid()
        plot.series[0].format.fill.fore_color.rgb = SlideColor.from_string(GREEN)

    slide = add(t["next"])
    text(slide, [f"{n}. {line}" for n, line in enumerate(t["advice"], 1)], 0.8, 2.1, 11.7, 4, 24)

    # The unused layouts of the default template are most of the file.
    used = {slide.slide_layout.part for slide in deck.slides}
    layouts = deck.slide_master.slide_layouts
    for layout in list(layouts):
        if layout.part not in used:
            layouts.remove(layout)
    deck.save(path)


def rewrite(path, patch=lambda _name, data: data):
    """Applies `patch` to every entry, and gives all of them the date of the samples."""
    with zipfile.ZipFile(path) as source:
        entries = [(info.filename, source.read(info)) for info in source.infolist()]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as target:
        for name, data in entries:
            target.writestr(
                zipfile.ZipInfo(name, (2026, 12, 23, 0, 0, 0)), patch(name, data),
                zipfile.ZIP_DEFLATED,
            )


def convert(path, extension, directory):
    subprocess.run(
        ["soffice", "--headless", "--convert-to", extension, "--outdir", str(directory), str(path)],
        check=True, stdout=subprocess.DEVNULL,
    )


OUT.mkdir(parents=True, exist_ok=True)
for locale, t in TEXTS.items():
    for extension, write in (("docx", write_docx), ("xlsx", write_xlsx), ("pptx", write_pptx)):
        path = OUT / f"{t['file']}.{extension}"
        write(t, locale, path)
        rewrite(path)
        print(path.name, path.stat().st_size)
