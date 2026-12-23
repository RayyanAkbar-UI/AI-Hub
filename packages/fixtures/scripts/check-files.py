"""Manual check 2: opens every downloaded file with other software and draws it.

Usage: python3 check-files.py DIRECTORY, after check-in-browser.ts. Writes renders.png there.
Needs the tools of office.py and media.ts, and pdfplumber and Pillow.
"""

import hashlib
import platform
import subprocess
import sys
import tempfile
from importlib.metadata import version
from pathlib import Path

import docx
import openpyxl
import pdfplumber
import pptx
from PIL import Image, ImageDraw

folder = Path(sys.argv[1])
NAMES = {
    "id": ("contoh-laporan-penjualan", "contoh-poster-acara-kopi", "contoh-video-acara-kopi"),
    "en": ("sample-sales-report", "sample-coffee-event-poster", "sample-coffee-event-video"),
}
LABEL = {"id": "CONTOH SIMULASI. Bukan hasil AI.", "en": "SIMULATED SAMPLE. Not an AI result."}
NOTE_LABEL = "Contoh simulasi, bukan hasil AI. / Simulated sample, not an AI result."
TOTAL = 61_740_000


def run(*command):
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


def pages(file, work):
    """Every page of a document as a picture, drawn by LibreOffice and Poppler."""
    if file.suffix != ".pdf":
        run("soffice", "--headless", "--convert-to", "pdf", "--outdir", work, str(file))
        file = Path(work, f"{file.stem}.pdf")
    run("pdftoppm", "-png", "-r", "80", str(file), f"{work}/page")
    drawn = [Image.open(p).convert("RGB") for p in sorted(Path(work).glob("page*.png"))]
    assert drawn and all(len(p.getcolors(1 << 24)) > 10 for p in drawn), "an empty page"
    return drawn


def check(file, label):
    """Opens the file and returns what is in it."""
    if file.suffix == ".docx":
        doc = docx.Document(file)
        # On every page: above and below the text.
        for part in (doc.sections[0].header, doc.sections[0].footer):
            assert any(label in p.text for p in part.paragraphs)
        return f"{len(doc.paragraphs)} paragraphs, {len(doc.tables)} tables"
    if file.suffix == ".xlsx":
        book = openpyxl.load_workbook(file, data_only=True)
        cells = [c.value for sheet in book for row in sheet.iter_rows() for c in row]
        assert TOTAL in cells and any(label in str(c) for c in cells)
        return f"sheets {', '.join(book.sheetnames)}; total {TOTAL} found"
    if file.suffix == ".pptx":
        deck = pptx.Presentation(file)
        for slide in deck.slides:
            assert any(s.has_text_frame and label in s.text_frame.text for s in slide.shapes)
        return f"{len(deck.slides)} slides, all with the label"
    if file.suffix == ".pdf":
        with pdfplumber.open(file) as pdf:
            assert label in pdf.pages[0].extract_text()
            return f"{len(pdf.pages)} page"
    if file.suffix == ".png":
        with Image.open(file) as image:
            image.load()
            return f"{image.width} x {image.height}"
    entries = "stream=codec_name,width,height,nb_read_frames:format=duration"
    return run(
        "ffprobe", "-v", "error", "-count_frames", "-show_entries", entries, "-of", "csv=p=0", file
    ).replace("\n", ", ")


print(f"{platform.system()} {platform.release()}, Python {platform.python_version()}")
print(run("soffice", "--version"))
print(run("ffmpeg", "-version").splitlines()[0])
for package in ("python-docx", "openpyxl", "python-pptx", "pdfplumber", "pillow"):
    print(package, version(package))

pictures = []
for locale, (report, poster, video) in NAMES.items():
    files = [f"{report}{suffix}" for suffix in (".docx", ".xlsx", ".pptx", ".pdf")]
    for name in (*files, f"{poster}.png", f"{video}.webm"):
        file = folder / name
        facts = check(file, LABEL[locale])
        with tempfile.TemporaryDirectory() as work:
            if file.suffix == ".png":
                drawn = [Image.open(file).convert("RGB")]
            elif file.suffix == ".webm":
                still = f"{work}/still.png"
                run("ffmpeg", "-v", "error", "-ss", "3", "-i", str(file), "-frames:v", "1", still)
                drawn = [Image.open(still).convert("RGB")]
            else:
                drawn = pages(file, work)
            pictures += [(f"{name} {i}/{len(drawn)}", p) for i, p in enumerate(drawn, 1)]
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        print("PASS", name, f"{len(drawn)} drawn;", facts, digest)

note = folder / "ai-hub-contoh-sample.md"
assert NOTE_LABEL in note.read_text("utf-8")
print("PASS", note.name, hashlib.sha256(note.read_bytes()).hexdigest())

WIDTH, HEIGHT, COLUMNS = 340, 400, 6
rows = -(-len(pictures) // COLUMNS)
sheet = Image.new("RGB", (WIDTH * COLUMNS, HEIGHT * rows), "#d8d8d8")
draw = ImageDraw.Draw(sheet)
for index, (title, picture) in enumerate(pictures):
    x, y = index % COLUMNS * WIDTH, index // COLUMNS * HEIGHT
    picture.thumbnail((WIDTH - 12, HEIGHT - 30))
    sheet.paste(picture, (x + 6, y + 22))
    draw.text((x + 6, y + 6), title, fill="black")
sheet.save(folder / "renders.png")
print(f"{len(pictures)} pages, pictures and stills in renders.png")
