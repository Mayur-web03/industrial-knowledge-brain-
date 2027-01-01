"""PDFium is process-global and must not run concurrently in multiple threads."""
from threading import Lock
from io import BytesIO

_lock = Lock()


def extract_pdf(content, progress):
    try:
        with _lock:
            import pypdfium2 as pdf
            pages = []
            with pdf.PdfDocument(content) as document:
                total = len(document)
                for number, page in enumerate(document, 1):
                    try:
                        text = page.get_textpage()
                        try:
                            pages.append(text.get_text_bounded().replace("\r\n", "\n").replace("\f", " "))
                        finally:
                            text.close()
                    finally:
                        page.close()
                    progress(number, total)
            result = "\f".join(pages)
            if result.strip():
                return result
    except (ImportError, RuntimeError, ValueError, OSError):
        pass

    from pypdf import PdfReader
    pages = PdfReader(BytesIO(content)).pages
    result = []
    for number, page in enumerate(pages, 1):
        result.append((page.extract_text() or "").replace("\f", " "))
        progress(number, len(pages))
    return "\f".join(result)
