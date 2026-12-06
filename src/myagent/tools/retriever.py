"""Semantic document retrieval via the vector service."""

import os

import httpx

from myagent.tools.injection_guard import wrap_external_content

VECTOR_SERVICE_URL = os.getenv("VECTOR_SERVICE_URL", "http://localhost:8000")


async def retrieve_documents(
    query: str,
    top_k: int = 3,
    score_threshold: float | None = None,
    catalog_only: bool = False,
    max_price: float | None = None,
    product_category: str | None = None,
) -> str:
    payload: dict = {"query": query, "top_k": top_k}
    if score_threshold is not None:
        payload["score_threshold"] = score_threshold

    if catalog_only:
        payload["catalog_only"] = True
    if max_price is not None:
        payload["max_price"] = max_price
    if product_category is not None:
        payload["product_category"] = product_category

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(f"{VECTOR_SERVICE_URL}/retrieve", json=payload)
            response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        return f"Vector service error {exc.response.status_code}: {exc.response.text}"
    except httpx.RequestError as exc:
        return f"Cannot connect to vector service: {exc}"

    results = response.json().get("results", [])
    if not results:
        return "No documents found."

    lines = []
    for i, r in enumerate(results, 1):
        meta = r.get("metadata", {})
        lines.append(
            f"[{i}] id={r['id']} | score={r['score']:.3f} | {r['text']} | metadata={meta}"
        )
    return wrap_external_content("\n".join(lines), source="rag-document")
