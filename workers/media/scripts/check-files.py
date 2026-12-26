"""Opens every file of write-examples.ts with other software: Pillow, the wave module and ffprobe.

Usage: python3 check-files.py DIRECTORY. Writes pictures.png there.
"""

import array
import json
import math
import subprocess
import sys
import wave
from pathlib import Path

from PIL import Image

folder = Path(sys.argv[1])
SIZES = {"square": (1024, 1024), "portrait": (1024, 1536), "landscape": (1536, 1024)}
LABEL = {
    "id": "Hasil simulasi. Tidak dibuat oleh model AI.",
    "en": "Simulated result. Not made by an AI model.",
}
BEEP = 1760


def probe(file):
    entries = "stream=codec_name,width,height,duration:format=format_name,duration:format_tags"
    command = ["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", str(file)]
    done = subprocess.run(command, check=True, capture_output=True, text=True)
    assert not done.stderr, done.stderr
    return json.loads(done.stdout)


def loudness(samples, rate, frequency):
    """How much of one frequency a piece of sound has (Goertzel)."""
    factor = 2 * math.cos(2 * math.pi * frequency / rate)
    last = before = 0.0
    for sample in samples:
        last, before = sample / 32768 + factor * last - before, last
    return math.sqrt(max(0, last**2 + before**2 - factor * last * before)) / len(samples)


pictures = []
for file in sorted(folder.glob("*-*-*.png")):
    locale, shape, _ = file.stem.split("-")
    with Image.open(file) as image:
        image.verify()
    with Image.open(file) as image:
        image.load()
        assert (image.size, image.mode) == (SIZES[shape], "RGB")
        assert image.info["Description"] == LABEL[locale], image.info
        pictures.append(image.copy())
    stream = probe(file)["streams"][0]
    assert (stream["codec_name"], stream["width"], stream["height"]) == ("png", *SIZES[shape])
    print("PASS", file.name, file.stat().st_size)

for file in sorted(folder.glob("*.wav")):
    locale, seconds = file.stem.split("-")
    seconds = int(seconds)
    with wave.open(str(file)) as sound:
        assert sound.getparams()[:3] == (1, 2, 16000)
        assert sound.getnframes() == seconds * 16000
        samples = array.array("h", sound.readframes(sound.getnframes()))
    facts = probe(file)
    assert float(facts["format"]["duration"]) == seconds
    assert facts["format"]["tags"]["comment"] == LABEL[locale]
    starts = [*range(0, seconds, 10), *([seconds - 0.48] if seconds > 1 else [])]
    for start in starts:
        for beep in range(3):
            at = round((start + beep * 0.16) * 16000)
            assert loudness(samples[at : at + 1280], 16000, BEEP) > 0.1, (file, start, beep)
            assert max(map(abs, samples[at + 1280 : at + 2560])) == 0
    assert max(map(abs, samples)) < 32767
    print("PASS", file.name, file.stat().st_size, len(starts), "signals")

sheet = Image.new("RGB", (300 * 6, 310 * 4), "white")
for index, picture in enumerate(pictures):
    picture.thumbnail((290, 300))
    sheet.paste(picture, (index % 6 * 300, index // 6 * 310))
sheet.save(folder / "pictures.png")
