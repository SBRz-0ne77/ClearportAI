from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Clearport AI Service"
    app_env: Literal["development", "test", "staging", "production"] = "development"
    log_level: str = "INFO"

    # Internal service-to-service authentication (Express Gateway / BullMQ Workers -> FastAPI)
    internal_service_secret: str = Field(
        default="dev-internal-service-secret-change-in-prod",
        description="Shared secret for internal service-to-service HTTP calls.",
    )
    require_internal_auth: bool = True

    # Core Backend (Express) Authorized Internal Retrieval API
    backend_retrieval_url: str = "http://localhost:4000/api/v1/internal/retrieval/search"
    backend_timeout_seconds: float = 10.0

    # LLM Provider & Replaceable Inference Router
    llm_backend: Literal["mock", "local_single_gpu", "distributed_multi_gpu", "cloud_gpu"] = "mock"
    llm_model_name: str = "gpt-4o-mini"
    llm_base_url: str = "http://localhost:8001/v1"
    llm_api_key: str = ""
    llm_temperature: float = 0.1
    llm_max_context_tokens: int = 8192
    llm_max_output_tokens: int = 1536
    llm_timeout_seconds: float = 45.0

    # Tokenization & Cost Tracking (USD per 1M tokens)
    tokenizer_family: Literal["tiktoken", "huggingface", "auto", "offline"] = "tiktoken"
    hf_tokenizer_model: str = "Qwen/Qwen2.5-7B-Instruct"
    cost_per_1m_input_tokens_usd: float = 0.15
    cost_per_1m_output_tokens_usd: float = 0.60

    # Embeddings & Retrieval
    embedding_backend: Literal["sentence_transformers", "mock", "hash"] = "sentence_transformers"
    embedding_model_name: str = "BAAI/bge-small-en-v1.5"
    embedding_dimension: int = 384
    chunk_max_tokens: int = 400
    chunk_overlap_tokens: int = 50
    retrieval_top_k: int = 8
    retrieval_min_score: float = 0.25

    # OCR Engine
    ocr_primary_engine: Literal["paddle", "tesseract"] = "paddle"
    ocr_fallback_engine: Literal["tesseract", "none"] = "tesseract"
    ocr_min_text_chars_per_page: int = 40

    # Per-User & Per-Organization Usage Limits (per rolling window)
    rate_limit_window_seconds: int = 60
    user_max_requests_per_window: int = 30
    org_max_requests_per_window: int = 200
    user_max_tokens_per_window: int = 100_000
    org_max_tokens_per_window: int = 1_000_000


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
