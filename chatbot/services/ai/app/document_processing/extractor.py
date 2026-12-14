from dataclasses import dataclass

import pymupdf

from app.core.config import Settings
from app.document_processing.ocr import OCRRouter


@dataclass
class ExtractedPage:
    page_number: int
    text: str
    used_ocr: bool
    ocr_engine: str | None = None


@dataclass
class ExtractedDocument:
    filename: str
    mime_type: str
    pages: list[ExtractedPage]

    @property
    def full_text(self) -> str:
        return "\n\n".join(p.text for p in self.pages if p.text.strip())


class DocumentExtractor:
    """Extracts text from PDFs (PyMuPDF + OCR fallback for scanned pages), images, and text."""

    def __init__(self, settings: Settings, ocr_router: OCRRouter | None = None) -> None:
        self._settings = settings
        self._ocr = ocr_router or OCRRouter(settings)

    def extract(self, filename: str, content: bytes, mime_type: str = "application/pdf") -> ExtractedDocument:
        lower_name = filename.lower()
        if lower_name.endswith(".pdf") or mime_type == "application/pdf":
            return self._extract_pdf(filename, mime_type, content)
        if lower_name.endswith((".png", ".jpg", ".jpeg", ".tiff", ".bmp")) or mime_type.startswith(
            "image/"
        ):
            text, engine = self._ocr.extract_text(content)
            return ExtractedDocument(
                filename=filename,
                mime_type=mime_type,
                pages=[ExtractedPage(page_number=1, text=text, used_ocr=True, ocr_engine=engine)],
            )
        # Plain text / SWIFT MT700 .txt / CSV
        decoded = content.decode("utf-8", errors="replace")
        return ExtractedDocument(
            filename=filename,
            mime_type=mime_type,
            pages=[ExtractedPage(page_number=1, text=decoded, used_ocr=False)],
        )

    def _extract_pdf(self, filename: str, mime_type: str, content: bytes) -> ExtractedDocument:
        pages: list[ExtractedPage] = []
        with pymupdf.open(stream=content, filetype="pdf") as doc:
            for idx, page in enumerate(doc, start=1):
                text = page.get_text("text").strip()
                if len(text) >= self._settings.ocr_min_text_chars_per_page:
                    pages.append(ExtractedPage(page_number=idx, text=text, used_ocr=False))
                else:
                    pix = page.get_pixmap(dpi=200)
                    ocr_text, engine = self._ocr.extract_text(pix.tobytes("png"))
                    combined = ocr_text or text
                    pages.append(
                        ExtractedPage(
                            page_number=idx,
                            text=combined,
                            used_ocr=True,
                            ocr_engine=engine,
                        )
                    )
        return ExtractedDocument(filename=filename, mime_type=mime_type, pages=pages)
