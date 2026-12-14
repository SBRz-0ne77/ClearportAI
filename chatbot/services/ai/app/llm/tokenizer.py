import re
from functools import lru_cache
from typing import Any

import tiktoken

from app.core.config import Settings


class _OfflineFallbackEncoding:
    """Deterministic offline word/punctuation tokenizer when tiktoken cache is unavailable."""

    def __init__(self) -> None:
        self._vocab: dict[str, int] = {}
        self._rev: dict[int, str] = {}

    def encode(self, text: str) -> list[int]:
        tokens = re.findall(r"\S+\s*", text)
        ids: list[int] = []
        for tok in tokens:
            if tok not in self._vocab:
                idx = len(self._vocab) + 1
                self._vocab[tok] = idx
                self._rev[idx] = tok
            ids.append(self._vocab[tok])
        return ids

    def decode(self, token_ids: list[int]) -> str:
        return "".join(self._rev.get(i, "") for i in token_ids)


class ModelTokenizer:
    """Model-specific tokenizer supporting tiktoken and Hugging Face AutoTokenizer.

    Note: LLM tokenization is distinct from JWT authentication. It controls context
    windows, prompt chunking, and inference cost tracking.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._hf_tokenizer: Any = None
        self._tiktoken_enc: Any = None
        self._offline_enc = _OfflineFallbackEncoding()

    def _get_tiktoken(self) -> Any:
        if self._tiktoken_enc is None:
            try:
                self._tiktoken_enc = tiktoken.encoding_for_model(self._settings.llm_model_name)
            except KeyError:
                try:
                    self._tiktoken_enc = tiktoken.get_encoding("cl100k_base")
                except Exception:
                    self._tiktoken_enc = self._offline_enc
            except Exception:
                self._tiktoken_enc = self._offline_enc
        return self._tiktoken_enc

    def _get_hf_tokenizer(self) -> Any:
        if self._hf_tokenizer is None:
            from transformers import AutoTokenizer  # lazy import to keep startup fast

            self._hf_tokenizer = AutoTokenizer.from_pretrained(
                self._settings.hf_tokenizer_model,
                local_files_only=True,
            )
        return self._hf_tokenizer

    def encode(self, text: str) -> list[int]:
        """Encode text into token IDs using the configured model tokenizer."""
        if not text:
            return []
        family = self._settings.tokenizer_family
        if family == "offline":
            return list(self._offline_enc.encode(text))
        if family == "huggingface":
            try:
                return list(self._get_hf_tokenizer().encode(text, add_special_tokens=False))
            except Exception:
                return list(self._get_tiktoken().encode(text))
        try:
            return list(self._get_tiktoken().encode(text))
        except Exception:
            self._tiktoken_enc = self._offline_enc
            return list(self._offline_enc.encode(text))

    def decode(self, token_ids: list[int]) -> str:
        """Decode token IDs back into text."""
        if not token_ids:
            return ""
        if self._settings.tokenizer_family == "offline":
            return str(self._offline_enc.decode(token_ids))
        if self._settings.tokenizer_family == "huggingface" and self._hf_tokenizer is not None:
            return str(self._hf_tokenizer.decode(token_ids, skip_special_tokens=True))
        return str(self._get_tiktoken().decode(token_ids))

    def count_tokens(self, text: str) -> int:
        """Return exact token count for the active model family."""
        return len(self.encode(text))

    def truncate_to_budget(self, text: str, max_tokens: int) -> str:
        """Truncate text to fit within a token budget."""
        if max_tokens <= 0:
            return ""
        ids = self.encode(text)
        if len(ids) <= max_tokens:
            return text
        return self.decode(ids[:max_tokens])

    def estimate_cost_usd(self, input_tokens: int, output_tokens: int) -> float:
        """Calculate estimated inference cost in USD."""
        in_cost = (input_tokens / 1_000_000) * self._settings.cost_per_1m_input_tokens_usd
        out_cost = (output_tokens / 1_000_000) * self._settings.cost_per_1m_output_tokens_usd
        return round(in_cost + out_cost, 6)


@lru_cache
def get_tokenizer(model_name: str, family: str) -> ModelTokenizer:
    """Return a cached ModelTokenizer instance."""
    settings = Settings(llm_model_name=model_name, tokenizer_family=family)  # type: ignore[arg-type]
    return ModelTokenizer(settings)
