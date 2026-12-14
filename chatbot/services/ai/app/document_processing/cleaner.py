import re
from typing import Any

import numpy as np
import pandas as pd


def clean_text(raw_text: str) -> str:
    """Normalize whitespace, strip control characters, and clean extracted document text."""
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_trade_metadata(text: str) -> dict[str, Any]:
    """Extract key trade compliance fields (MT700 45A/44C, HS codes, gross weights)."""
    metadata: dict[str, Any] = {}

    field_45a = re.search(r"(?:45A|Field\s*45A)[^\n:]*:\s*(.+)", text, re.IGNORECASE)
    if field_45a:
        metadata["lc_field_45a"] = field_45a.group(1).strip()

    field_44c = re.search(r"(?:44C|Latest\s*Shipment(?:\s*Date)?)[^\n:]*:\s*(.+)", text, re.IGNORECASE)
    if field_44c:
        metadata["lc_latest_shipment_date"] = field_44c.group(1).strip()

    hs_codes = sorted(set(re.findall(r"\b\d{4}\.\d{2}\.\d{2}\b", text)))
    if hs_codes:
        metadata["hs_codes"] = hs_codes

    weight_match = re.search(r"Gross\s*Weight[^\d]*([\d,]+(?:\.\d+)?)\s*kg", text, re.IGNORECASE)
    if weight_match:
        metadata["gross_weight_kg"] = float(weight_match.group(1).replace(",", ""))

    return metadata


def summarize_line_items_table(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Use Pandas and NumPy to validate and summarize structured invoice/packing list line items."""
    if not rows:
        return {"row_count": 0, "total_quantity": 0.0, "total_amount_usd": 0.0}

    df = pd.DataFrame(rows)
    qty = pd.to_numeric(df.get("quantity", pd.Series(dtype=float)), errors="coerce").fillna(0.0)
    amt = pd.to_numeric(df.get("amount_usd", pd.Series(dtype=float)), errors="coerce").fillna(0.0)
    return {
        "row_count": int(len(df)),
        "total_quantity": float(np.sum(qty.to_numpy())),
        "total_amount_usd": round(float(np.sum(amt.to_numpy())), 2),
    }
