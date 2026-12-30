"""Write disposable PDFs from the checked-in synthetic fixture specifications."""
import io
import json
import sys

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject, TextStringObject


def name(value):
    return NameObject("/" + value)


def stream(data):
    item = DecodedStreamObject()
    item.set_data(data)
    return item


def positioned(x, y, value):
    # PDF string literals require three escapes for the synthetic ASCII source.
    readable = value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return f"BT /F1 8 Tf 1 0 0 1 {x} {y} Tm ({readable}) Tj ET"


def make(plan):
    writer = PdfWriter()
    font = writer._add_object(DictionaryObject({name("Type"): name("Font"), name("Subtype"): name("Type1"),
                                               name("BaseFont"): name("Helvetica")}))
    for lines in plan["pages"]:
        page = writer.add_blank_page(width=900, height=750)
        resources = DictionaryObject({name("Font"): DictionaryObject({name("F1"): font})})
        instructions = "\n".join(positioned(x, y, value) for x, y, value in lines if value).encode("ascii")
        if plan.get("image"):
            image = stream(b"\x00")
            image.update({name("Type"): name("XObject"), name("Subtype"): name("Image"), name("Width"): NumberObject(1),
                          name("Height"): NumberObject(1), name("ColorSpace"): name("DeviceGray"),
                          name("BitsPerComponent"): NumberObject(8)})
            resources[name("XObject")] = DictionaryObject({name("Image"): writer._add_object(image)})
            instructions = b"q 100 0 0 100 10 10 cm /Image Do Q"
        page[name("Resources")] = resources
        content = stream(instructions)
        if plan.get("compress"):
            content = content.flate_encode()
        page[name("Contents")] = writer._add_object(content)
    if plan.get("encryption"):
        writer.encrypt("synthetic-fixture-password")
    if plan.get("action"):
        writer.root_object[name("OpenAction")] = writer._add_object(DictionaryObject(
            {name("S"): name("JavaScript"), name("JS"): TextStringObject("/* synthetic inert document action */")}))
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


sys.stdout.buffer.write(make(json.load(sys.stdin)))
