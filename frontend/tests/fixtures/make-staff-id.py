"""Build a synthetic portrait staff card; all identity details are test data."""
from pathlib import Path
import random
from PIL import Image, ImageDraw, ImageFont

target = Path(__file__).with_name("synthetic-staff-id.png")
image = Image.new("RGB", (540, 860), "#f3f2e6")
draw = ImageDraw.Draw(image)
font_root = Path("C:/Windows/Fonts")
regular = lambda size: ImageFont.truetype(str(font_root / "arial.ttf"), size)
bold = lambda size: ImageFont.truetype(str(font_root / "arialbd.ttf"), size)

draw.rectangle((0, 0, 539, 94), fill="#62839b")
draw.ellipse((17, 15, 81, 79), fill="#dce9ef", outline="#e6d48b", width=4)
draw.text((104, 26), "REPUBLIC OF THE PHILIPPINES", font=bold(16), fill="white")
draw.text((104, 51), "CITY GOVERNMENT OF LUCENA", font=bold(16), fill="white")
# A portrait-shaped graphic deliberately occupies most of the card.
draw.rectangle((112, 135, 428, 479), fill="#fafafa", outline="#c8c8c8")
draw.ellipse((209, 182, 331, 342), fill="#bbbfc3")
draw.ellipse((143, 315, 397, 537), fill="#7a9ab5")
draw.rectangle((112, 479, 428, 538), fill="#f3f2e6")
draw.line((243, 512, 261, 493, 277, 518, 293, 503, 316, 513), fill="#989a94", width=2)

name = "MARIA CLARA R. DE LA CRUZ"
draw.text((270, 574), name, anchor="mt", font=bold(17), fill="#6e8599")
# QR-like graphics must not get mistaken for the employee's printed fields.
rng = random.Random(24)
for y in range(25):
    for x in range(25):
        color = "#252a2d" if rng.randrange(2) else "#f6f6ed"
        draw.rectangle((20 + x*6, 614 + y*6, 25 + x*6, 619 + y*6), fill=color)
draw.text((189, 618), "LC20260000123456", font=regular(19), fill="#28313b")
draw.text((189, 652), "Administrative Officer IV", font=regular(18), fill="#28313b")
draw.text((189, 686), "City Health Office", font=regular(18), fill="#28313b")
draw.rectangle((0, 780, 539, 859), fill="#99bacd")
draw.text((270, 812), "SYNTHETIC TEST CARD", anchor="mt", font=bold(19), fill="white")
image.save(target)
