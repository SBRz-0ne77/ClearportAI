from app.core.config import Settings
from app.llm.provider_adapter import (
    DeterministicMockAdapter,
    LLMProviderAdapter,
    LLMRequest,
    LLMResponse,
    OpenAICompatibleAdapter,
)
from app.llm.tokenizer import ModelTokenizer


class InferenceRouter:
    """Routes LLM requests to replaceable inference backends based on ModelConfiguration.

    Matches AI_model_infrastructure-_replacable.png:
    - local_single_gpu
    - distributed_multi_gpu
    - cloud_gpu
    - mock (offline/test fallback)
    """

    def __init__(self, settings: Settings, tokenizer: ModelTokenizer) -> None:
        self._settings = settings
        self._tokenizer = tokenizer
        self._adapters: dict[str, LLMProviderAdapter] = {
            "mock": DeterministicMockAdapter(settings, tokenizer),
            "local_single_gpu": OpenAICompatibleAdapter(settings, tokenizer, "local_single_gpu"),
            "distributed_multi_gpu": OpenAICompatibleAdapter(
                settings, tokenizer, "distributed_multi_gpu"
            ),
            "cloud_gpu": OpenAICompatibleAdapter(settings, tokenizer, "cloud_gpu"),
        }

    def get_adapter(self, backend: str | None = None) -> LLMProviderAdapter:
        selected = backend or self._settings.llm_backend
        if selected not in self._adapters:
            raise ValueError(f"Unsupported LLM backend '{selected}'.")
        return self._adapters[selected]

    async def route_and_generate(
        self, request: LLMRequest, backend_override: str | None = None
    ) -> LLMResponse:
        adapter = self.get_adapter(backend_override)
        return await adapter.generate(request)
