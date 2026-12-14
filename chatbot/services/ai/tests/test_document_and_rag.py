import pymupdf
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.llm.tokenizer import ModelTokenizer
from app.main import app, reset_container_for_tests

ORG_A_HEADERS = {
    "X-Internal-Service-Token": "test-secret",
    "X-User-ID": "user-rahim",
    "X-Organization-ID": "org-meghna",
    "X-User-Roles": "exporter",
    "X-Access-Labels": "standard",
    "X-Correlation-ID": "cid-doc-001",
}

ORG_B_HEADERS = {
    "X-Internal-Service-Token": "test-secret",
    "X-User-ID": "user-other",
    "X-Organization-ID": "org-competitor",
    "X-User-Roles": "exporter",
    "X-Access-Labels": "standard",
    "X-Correlation-ID": "cid-doc-002",
}


def _make_pdf_bytes(text: str) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), text)
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


@pytest.fixture
def client() -> TestClient:
    settings = Settings(
        internal_service_secret="test-secret",
        llm_backend="mock",
        embedding_backend="mock",
        tokenizer_family="offline",
        retrieval_min_score=0.0,
    )
    reset_container_for_tests(settings)
    return TestClient(app)


def test_tokenizer_counts_truncates_and_estimates_cost() -> None:
    settings = Settings(llm_model_name="gpt-4o-mini", tokenizer_family="offline")
    tok = ModelTokenizer(settings)
    sample = "MEN'S 100% COTTON KNITTED POLO SHIRTS HS 6105.10.00 " * 10
    count = tok.count_tokens(sample)
    assert count > 20
    truncated = tok.truncate_to_budget(sample, 10)
    assert tok.count_tokens(truncated) <= 10
    assert tok.estimate_cost_usd(1000, 500) > 0


def test_pdf_ingestion_and_tenant_isolated_rag_query(client: TestClient) -> None:
    pdf_content = _make_pdf_bytes(
        "SWIFT MT700 L/C\n"
        "Field 45A: MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00\n"
        "44C: 2026-11-29\n"
        "Gross Weight: 4,820 kg\n"
    )
    ingest_resp = client.post(
        "/api/v1/documents/ingest",
        data={
            "document_id": "doc-lc-2411",
            "document_type": "letter_of_credit",
            "access_labels": "standard",
        },
        files={"file": ("LC_NVK_2411.pdf", pdf_content, "application/pdf")},
        headers=ORG_A_HEADERS,
    )
    assert ingest_resp.status_code == 200
    body = ingest_resp.json()
    assert body["page_count"] == 1
    assert body["chunk_count"] >= 1
    assert "6105.10.00" in body["extracted_metadata"]["hs_codes"]
    assert body["extracted_metadata"]["gross_weight_kg"] == 4820.0

    # Org A can retrieve and query the ingested L/C
    rag_a = client.post(
        "/api/v1/rag/query",
        json={"query": "What is L/C Field 45A and UCP 600 compliance?"},
        headers=ORG_A_HEADERS,
    )
    assert rag_a.status_code == 200
    rag_a_body = rag_a.json()
    assert len(rag_a_body["sources"]) >= 1
    assert rag_a_body["sources"][0]["document_id"] == "doc-lc-2411"
    assert rag_a_body["input_tokens"] > 0

    # Org B MUST NOT see Org A's document chunks
    rag_b = client.post(
        "/api/v1/rag/query",
        json={"query": "What is L/C Field 45A and UCP 600 compliance?"},
        headers=ORG_B_HEADERS,
    )
    assert rag_b.status_code == 200
    assert rag_b.json()["sources"] == []


def test_langgraph_packet_audit_and_agents_and_ragas_eval(client: TestClient) -> None:
    audit_resp = client.post(
        "/api/v1/audit/packet",
        json={
            "shipment_id": "SHP-2411",
            "lc_field_45a": "MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
            "invoice_description": "Mens cotton polo shirts, knitted",
            "lc_latest_shipment_date": "2026-11-29",
            "bl_shipment_date": "2026-11-30",
            "packing_list_gross_weight_kg": 4820.0,
            "bl_gross_weight_kg": 4280.0,
            "product_description": "Men's knitted polo shirts, cotton",
            "declared_hs_code": "6109.10.00",
        },
        headers=ORG_A_HEADERS,
    )
    assert audit_resp.status_code == 200
    audit_data = audit_resp.json()
    assert audit_data["discrepancy_count"] == 3
    assert audit_data["hs_classification"]["suggested_hs_code"] == "6105.10.00"
    assert audit_data["hs_classification"]["status"] == "reclassify"
    assert audit_data["requires_human_approval"] is True

    agent_resp = client.post(
        "/api/v1/agents/chat",
        json={
            "agent": "hs-tariff-classifier",
            "message": "Check HS 6109.10.00 for collared knitted cotton polo shirts at Chattogram",
        },
        headers=ORG_A_HEADERS,
    )
    assert agent_resp.status_code == 200
    assert "6105.10.00" in agent_resp.json()["answer"]

    eval_resp = client.post(
        "/api/v1/evaluate/rag",
        json={
            "samples": [
                {
                    "question": "What HS code applies to men's knitted cotton polo shirts?",
                    "answer": "Men's knitted cotton polo shirts use HS 6105.10.00 per NBR Tariff Ruling.",
                    "contexts": [
                        "NBR Tariff Ruling 2024/117: Men's knitted cotton polo shirts classify under HS 6105.10.00."
                    ],
                }
            ]
        },
        headers=ORG_A_HEADERS,
    )
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["faithfulness_score"] >= 0.7
    assert eval_data["hallucination_risk"] == "low"

    logs_resp = client.get("/api/v1/audit/logs", headers=ORG_A_HEADERS)
    assert logs_resp.status_code == 200
    assert logs_resp.json()["count"] >= 2
