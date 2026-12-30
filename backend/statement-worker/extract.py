"""Read-only text extraction for the MoneyMind statement worker."""
import io
import json
import logging
import math
import os
import re
import resource
import sys
import threading
import time

MAX_BYTES = 768 * 1024
MAX_PAGES = 12
MAX_TEXT = 192 * 1024
MAX_FRAGMENTS = 3500
MAX_STREAM = 1024 * 1024


class Refused(Exception):
    pass


def peak_memory():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == "darwin" else peak * 1024


def watch_memory():
    while True:
        if peak_memory() > 192 * 1024 * 1024:
            os._exit(73)  # The parent maps the specific exit to the resource-limit result.
        time.sleep(0.025)


def restrict():
    limits = (
        (resource.RLIMIT_CPU, 3),
        (resource.RLIMIT_FSIZE, 0),
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_NOFILE, 32),
    )
    if sys.platform != "darwin":
        limits += ((resource.RLIMIT_AS, 224 * 1024 * 1024),)
    for key, ceiling in limits:
        _, hard = resource.getrlimit(key)
        ceiling = ceiling if hard == resource.RLIM_INFINITY else min(hard, ceiling)
        resource.setrlimit(key, (ceiling, ceiling))

    def audit(event, _arguments):
        if event.startswith(("socket.", "subprocess.")) or event in ("os.exec", "os.system", "os.posix_spawn"):
            raise PermissionError("Statement extraction is offline")

    sys.addaudithook(audit)
    if sys.platform == "darwin":
        threading.Thread(target=watch_memory, daemon=True).start()


def check_actions(container):
    if any(key in container for key in ("/OpenAction", "/AA", "/AF", "/AcroForm")):
        raise Refused("PDF_ACTIVE_CONTENT")
    names = container.get("/Names")
    if names and any(key in names.get_object() for key in ("/JavaScript", "/EmbeddedFiles")):
        raise Refused("PDF_ACTIVE_CONTENT")
    annotations = container.get("/Annots")
    annotations = annotations.get_object() if annotations else []
    if len(annotations) > 100:
        raise Refused("PDF_RESOURCE_LIMIT")
    for entry in annotations:
        annotation = entry.get_object()
        if any(key in annotation for key in ("/A", "/AA", "/FS")) or annotation.get("/Subtype") in (
            "/FileAttachment", "/RichMedia", "/Screen", "/Movie", "/Sound", "/Widget",
        ):
            raise Refused("PDF_ACTIVE_CONTENT")


def extract(data):
    from pypdf import PdfReader, __version__, overwrite_configuration

    overwrite_configuration(
        maximum_declared_stream_length=MAX_STREAM, array_based_stream_maximum_output_length=MAX_STREAM,
        array_maximum_element_count=4000, dictionary_maximum_element_count=2000,
        jbig2_maximum_output_length=MAX_STREAM, lzw_maximum_output_length=MAX_STREAM,
        run_length_maximum_output_length=MAX_STREAM, zlib_maximum_output_length=MAX_STREAM,
        zlib_maximum_recovery_input_length=0, brotli_maximum_output_length=MAX_STREAM,
        ascii85_maximum_output_length=MAX_STREAM, flate_maximum_columns=4096,
        flate_maximum_row_length=32768, image_maximum_buffer_size=MAX_STREAM,
        stream_filters_maximum_length=3, stream_decoding_work_maximum_length=MAX_STREAM * 2,
        stream_parsing_work_maximum_count=60000, page_tree_maximum_entries=128,
        page_tree_maximum_depth=12, page_tree_maximum_page_entries=16000,
        xform_maximum_invocations_per_extraction=64, jbig2dec_binary=None,
        disable_legacy_handling=True,
    )

    if not re.match(rb"%PDF-(?:1\.[0-7]|2\.0)[\r\n]", data) or not data.rstrip().endswith(b"%%EOF"):
        raise Refused("PDF_INVALID")
    reader = PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise Refused("PDF_PASSWORD_REQUIRED")
    check_actions(reader.root_object)
    count = len(reader.pages)
    if not 1 <= count <= MAX_PAGES:
        raise Refused("PDF_PAGE_LIMIT")
    pages = []
    fragments = 0
    text_bytes = 0
    streams = 0
    for page in reader.pages:
        check_actions(page)
        if page.rotation % 360 or not 200 <= float(page.mediabox.width) <= 1500 \
                or not 200 <= float(page.mediabox.height) <= 1800:
            raise Refused("PDF_LAYOUT_UNSUPPORTED")
        contents = page.get_contents()
        if contents:
            streams += len(contents.get_data())
            if streams > MAX_STREAM:
                raise Refused("PDF_RESOURCE_LIMIT")
        parts = []

        def visit(text, cm, tm, _font, _size):
            nonlocal fragments, text_bytes
            text = text.strip()
            if not text:
                return
            fragments += 1
            text_bytes += len(text.encode("utf-8"))
            if text_bytes > MAX_TEXT or fragments > MAX_FRAGMENTS:
                raise Refused("PDF_RESOURCE_LIMIT")
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            if not all(math.isfinite(coord) and abs(coord) <= 4000 for coord in (x, y)):
                raise Refused("PDF_LAYOUT_UNSUPPORTED")
            if "\n" in text or "\r" in text:
                raise Refused("PDF_LAYOUT_UNSUPPORTED")
            parts.append((round(x, 2), round(y, 2), text))

        page.extract_text(orientations=(0,), visitor_text=visit)
        lines = []
        for x, y, text in sorted(parts, key=lambda part: (-part[1], part[0])):
            if not lines or abs(y - lines[-1][0]) > 2:
                lines.append((y, []))
            lines[-1][1].append((x, text))
        pages.append(lines)

    if not fragments:
        raise Refused("PDF_SCANNED_UNSUPPORTED")
    peak = peak_memory()
    if peak > 192 * 1024 * 1024:
        raise Refused("PDF_RESOURCE_LIMIT")
    return {"pages": pages, "engine": "pypdf/" + __version__, "textBytes": text_bytes,
            "peakMemoryBytes": peak}


def main():
    logging.disable(logging.CRITICAL)
    try:
        restrict()
        data = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise Refused("PDF_SIZE_LIMIT")
        output = extract(data)
    except Refused as error:
        output = {"error": str(error)}
    except (MemoryError, RecursionError):
        output = {"error": "PDF_RESOURCE_LIMIT"}
    except ImportError:
        output = {"error": "PDF_ENGINE_UNAVAILABLE"}
    except Exception as error:
        output = {"error": "PDF_RESOURCE_LIMIT" if type(error).__name__ == "LimitReachedError" else "PDF_INVALID"}
    sys.stdout.write(json.dumps(output, ensure_ascii=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
