"""Write a small, valid multi-page text PDF for the research browser tests.

Usage: python3 tests/make_pdf.py OUT.pdf [PAGES] [TITLE]   (TITLE "scan": pages without a text layer)
Each page carries searchable text; page 7 holds the sentence the tests highlight and is the
target of the outline entry "Results".
"""
import sys


def esc(text):
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build(pages=10, title="Synthetic Krill Acoustics Study", scanned=False):
    objects = []

    def add(body):
        objects.append(body)
        return len(objects)

    catalog = add(None)
    tree = add(None)
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    kids = []
    for n in range(1, pages + 1):
        lines = [(f"{title}" if n == 1 else f"Section {n}", 24, 720)]
        if n == 1:
            lines.append(("DOI: 10.5555/omni.test.2026", 12, 690))
        lines.append((f"This is page {n} of the synthetic paper.", 12, 650))
        if n == 7:
            lines.append(("Krill swarms scatter sound strongly at 120 kHz.", 12, 600))
        lines.append((f"Body text for page {n} with enough words to select.", 12, 560))
        stream = "".join(f"BT /F1 {size} Tf 72 {y} Td ({esc(text)}) Tj ET\n" for text, size, y in lines).encode()
        if scanned:  # only drawn shapes, like a scan without a text layer
            stream = f"0.2 g 72 {600 - n * 20} 300 40 re f 0.6 g 72 400 200 120 re f\n".encode()
        content = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"endstream")
        kids.append(add(
            f"<< /Type /Page /Parent {tree} 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font} 0 R >> >> /Contents {content} 0 R >>".encode()))
    objects[tree - 1] = f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {pages} >>".encode()
    outlines = add(None)
    entry = add(f"<< /Title (Results) /Parent {outlines} 0 R /Dest [{kids[min(6, pages - 1)]} 0 R /XYZ 0 792 null] >>".encode())
    objects[outlines - 1] = f"<< /Type /Outlines /First {entry} 0 R /Last {entry} 0 R /Count 1 >>".encode()
    objects[catalog - 1] = (f"<< /Type /Catalog /Pages {tree} 0 R" + ("" if scanned else f" /Outlines {outlines} 0 R") + " >>").encode()
    info = add(b"<< /Producer (scanner) >>" if scanned else f"<< /Title ({esc(title)}) /Author (Omni Test) >>".encode())

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root {catalog} 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


if __name__ == "__main__":
    pages = int(sys.argv[2]) if len(sys.argv) > 2 else 10
    title = sys.argv[3] if len(sys.argv) > 3 else "Synthetic Krill Acoustics Study"
    with open(sys.argv[1], "wb") as fh:
        fh.write(build(pages, title, scanned=title == "scan"))
