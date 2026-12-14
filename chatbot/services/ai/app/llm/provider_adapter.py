import time
from abc import ABC, abstractmethod

import httpx
from pydantic import BaseModel

from app.core.config import Settings
from app.llm.tokenizer import ModelTokenizer


class LLMRequest(BaseModel):
    system_prompt: str
    user_prompt: str
    temperature: float = 0.1
    max_output_tokens: int = 1536
    workflow: str = "rag_qa"


class LLMResponse(BaseModel):
    text: str
    model_name: str
    backend: str
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    latency_ms: float


class LLMProviderAdapter(ABC):
    """Abstract adapter for replaceable LLM inference backends."""

    @abstractmethod
    async def generate(self, request: LLMRequest) -> LLMResponse:
        """Execute inference and return normalized response + token/cost metrics."""


class OpenAICompatibleAdapter(LLMProviderAdapter):
    """Adapter for OpenAI-compatible inference servers (vLLM, TGI, Ollama, Cloud GPU)."""

    def __init__(self, settings: Settings, tokenizer: ModelTokenizer, backend_label: str) -> None:
        self._settings = settings
        self._tokenizer = tokenizer
        self._backend_label = backend_label

    async def generate(self, request: LLMRequest) -> LLMResponse:
        t0 = time.perf_counter()
        headers = {"Content-Type": "application/json"}
        if self._settings.llm_api_key:
            headers["Authorization"] = f"Bearer {self._settings.llm_api_key}"

        payload = {
            "model": self._settings.llm_model_name,
            "messages": [
                {"role": "system", "content": request.system_prompt},
                {"role": "user", "content": request.user_prompt},
            ],
            "temperature": request.temperature,
            "max_tokens": request.max_output_tokens,
        }

        url = f"{self._settings.llm_base_url.rstrip('/')}/chat/completions"
        async with httpx.AsyncClient(timeout=self._settings.llm_timeout_seconds) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()

        text = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        in_tokens = int(
            usage.get("prompt_tokens")
            or self._tokenizer.count_tokens(request.system_prompt + "\n" + request.user_prompt)
        )
        out_tokens = int(usage.get("completion_tokens") or self._tokenizer.count_tokens(text))
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)

        return LLMResponse(
            text=text,
            model_name=self._settings.llm_model_name,
            backend=self._backend_label,
            input_tokens=in_tokens,
            output_tokens=out_tokens,
            estimated_cost_usd=self._tokenizer.estimate_cost_usd(in_tokens, out_tokens),
            latency_ms=latency_ms,
        )


class DeterministicMockAdapter(LLMProviderAdapter):
    """Offline/test LLM adapter producing grounded responses for Clearport AI workflows."""

    def __init__(self, settings: Settings, tokenizer: ModelTokenizer) -> None:
        self._settings = settings
        self._tokenizer = tokenizer

    async def generate(self, request: LLMRequest) -> LLMResponse:
        t0 = time.perf_counter()
        in_tokens = self._tokenizer.count_tokens(request.system_prompt + "\n" + request.user_prompt)

        prompt_lower = request.user_prompt.lower()
        if "45a" in prompt_lower or "ucp 600" in prompt_lower or "discrepanc" in prompt_lower:
            text = (
                "### L/C UCP 600 Compliance Analysis\n"
                "- **UCP 600 Art. 18(c) (High):** Commercial Invoice goods description must "
                "strictly correspond to L/C Field 45A (`MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00`).\n"
                "- **UCP 600 Art. 14(d) (High):** Packing List and Bill of Lading gross weights must match.\n"
                "- **Recommendation:** Issue a corrected Commercial Invoice draft matching Field 45A. "
                "Any formal L/C amendment requires human approval before submission.\n"
                "*Decision support, not legal advice.*"
            )
        elif "hs" in prompt_lower or "tariff" in prompt_lower or "polo" in prompt_lower:
            text = (
                "### Bangladesh 8-Digit HS Tariff Assessment\n"
                "- **Suggested HS Code:** `6105.10.00` (Men's or boys' shirts, knitted or crocheted, of cotton).\n"
                "- **Risk:** Declaring `6109.10.00` for collared polo shirts triggers NBR Tariff Ruling 2024/117 "
                "customs hold at Chattogram.\n"
                "- **Next Step:** Reclassify to `6105.10.00` (requires human approval for customs filing)."
            )
        elif "demurrage" in prompt_lower or "chattogram" in prompt_lower or "delay" in prompt_lower:
            text = (
                "### Port Delay & Demurrage Forecast\n"
                "- **Port:** Chattogram\n"
                "- **Assessment:** Elevated yard congestion relative to 4-day free storage increases demurrage risk.\n"
                "- **Recommended Action:** Consider expedited covered-van drayage to Chattogram ICD to avoid "
                "storage penalties (requires human approval before dispatch)."
            )
        elif "cost" in prompt_lower or "optimize" in prompt_lower:
            text = (
                "### Cost Optimization Summary\n"
                "- **Recommended Option:** Expedited covered-van to Chattogram ICD ($640, 0 days delay) "
                "vs L/C amendment + 4-day delay ($840).\n"
                "- **Governance:** Rerouting or amendment actions require human approval."
            )
        else:
            text = (
                "Based on the authorized retrieved trade documents, please review the cited sources "
                "for shipment compliance, UCP 600 rules, and port turnaround details. "
                "Consequential trade or financial actions require human approval."
            )

        out_tokens = self._tokenizer.count_tokens(text)
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return LLMResponse(
            text=text,
            model_name=self._settings.llm_model_name,
            backend="mock",
            input_tokens=in_tokens,
            output_tokens=out_tokens,
            estimated_cost_usd=self._tokenizer.estimate_cost_usd(in_tokens, out_tokens),
            latency_ms=latency_ms,
        )
