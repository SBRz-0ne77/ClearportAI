from io import BytesIO
from typing import Any, Protocol

from PIL import Image

from app.core.config import Settings
from app.core.logging import get_logger

logger = get_logger("clearport.ai.ocr")


class OCREngine(Protocol):
    """Protocol for pluggable OCR engines (PaddleOCR / Tesseract)."""

    name: str

    def extract_text(self, image_bytes: bytes) -> str:
        """Extract text from raw image bytes."""


class PaddleOCREngine:
    """Primary OCR engine using PaddleOCR (lazy-loaded)."""

    name = "paddle"

    def __init__(self) -> None:
        self._ocr: Any = None

    def _ensure_loaded(self) -> None:
        if self._ocr is None:
            from paddleocr import PaddleOCR  # type: ignore[import-not-found]

            self._ocr = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)

    def extract_text(self, image_bytes: bytes) -> str:
        self._ensure_loaded()
        import numpy as np

        img = Image.open(BytesIO(image_bytes)).convert("RGB")
        arr = np.array(img)
        result = self._ocr.ocr(arr, cls=True)  # type: ignore[union-attr]
        lines: list[str] = []
        for page in result or []:
            for line in page or []:
                if len(line) >= 2 and isinstance(line[1], (list, tuple)):
                    lines.append(str(line[1][0]))
        return "\n".join(lines).strip()


class TesseractOCREngine:
    """Alternative OCR engine using Tesseract via pytesseract."""

    name = "tesseract"

    def extract_text(self, image_bytes: bytes) -> str:
        import pytesseract

        img = Image.open(BytesIO(image_bytes)).convert("RGB")
        return str(pytesseract.image_to_string(img)).strip()


class OCRRouter:
    """Routes OCR requests to PaddleOCR with optional Tesseract fallback."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._engines: dict[str, OCREngine] = {
            "paddle": PaddleOCREngine(),
            "tesseract": TesseractOCREngine(),
        }

    def extract_text(self, image_bytes: bytes) -> tuple[str, str]:
        """Return (extracted_text, engine_used)."""
        primary = self._settings.ocr_primary_engine
        fallback = self._settings.ocr_fallback_engine

        candidates = [primary]
        if fallback != "none" and fallback != primary:
            candidates.append(fallback)

        last_err: Exception | None = None
        for engine_name in candidates:
            engine = self._engines.get(engine_name)
            if engine is None:
                continue
            try:
                text = engine.extract_text(image_bytes)
                return text, engine_name
            except Exception as exc:
                last_err = exc
                logger.warning(
                    "ocr_engine_unavailable_or_failed",
                    extra={"extra_data": {"engine": engine_name, "error": str(exc)}},
                )

        if last_err:
            logger.warning(
                "all_ocr_engines_failed",
                extra={"extra_data": {"error": str(last_err)}},
            )
        return "", "none"
