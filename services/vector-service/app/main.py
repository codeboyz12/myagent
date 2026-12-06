import os
from typing import Any

import httpx
from fastapi import FastAPI, File, HTTPException, Path, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator

from app.embedding import embed_query
from app.indexing import MAX_FILE_BYTES, index_uploaded_file

app = FastAPI(title="MyAgent Vector Service")

QDRANT_URL = os.getenv("QDRANT_URL", "http://qdrant:6333")
COLLECTION = "documents"


class RetrieveRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(default=3, ge=1, le=20)
    score_threshold: float | None = Field(default=None, ge=-1.0, le=1.0)

    catalog_only: bool = False
    max_price: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    product_category: str | None = Field(default=None, min_length=1, max_length=100)

    @field_validator("query")
    @classmethod
    def validate_query(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("query must not be blank")
        return value


class SearchResult(BaseModel):
    id: int | str
    text: str
    score: float
    metadata: dict[str, Any]


class RetrieveResponse(BaseModel):
    query: str
    results: list[SearchResult]


@app.get("/health")
async def health():
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{QDRANT_URL}/collections")
            response.raise_for_status()

        return {"status": "ok", "qdrant": "connected"}

    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail="Cannot connect to Qdrant",
        ) from exc


@app.post("/documents/upload")
async def upload_document(file: UploadFile = File(...)):
    filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not filename:
        raise HTTPException(status_code=422, detail="Choose a file to upload.")
    contents = await file.read(MAX_FILE_BYTES + 1)
    if len(contents) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Each file must be 20 MB or smaller.")
    try:
        result = await run_in_threadpool(index_uploaded_file, filename, contents)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Could not connect to the vector database.") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"filename": filename, **result}


@app.post("/retrieve", response_model=RetrieveResponse)
def retrieve(request: RetrieveRequest):
    vector = embed_query(request.query)

    grouped = request.catalog_only or request.max_price is not None or request.product_category is not None
    endpoint = "query/groups" if grouped else "query"
    payload: dict[str, Any] = {
        "query": vector,
        "limit": request.top_k,
        "score_threshold": request.score_threshold,
        "with_payload": True,
        "with_vector": False,
    }
    if grouped:
        conditions = []
        if request.max_price is not None:
            conditions.append({"key": "metadata.price", "range": {"lte": request.max_price}})
        if request.product_category is not None:
            conditions.append({
                "key": "metadata.category",
                "match": {"value": request.product_category},
            })
        payload.update(group_by="metadata.product_id", group_size=1)
        if conditions:
            payload["filter"] = {"must": conditions}

    try:
        with httpx.Client(timeout=30.0) as client:
            response = client.post(
                f"{QDRANT_URL}/collections/{COLLECTION}/points/{endpoint}",
                json=payload,
            )
            response.raise_for_status()

    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            raise HTTPException(
                status_code=503,
                detail="Documents collection not found. Run app.seed first.",
            ) from exc

        raise HTTPException(
            status_code=502,
            detail="Qdrant rejected the search request",
        ) from exc

    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=503,
            detail="Cannot connect to Qdrant",
        ) from exc

    result = response.json()["result"]
    points = [group["hits"][0] for group in result["groups"]] if grouped else result["points"]

    return RetrieveResponse(
        query=request.query,
        results=[
            SearchResult(
                id=point["id"],
                text=point["payload"]["text"],
                score=point["score"],
                metadata=point["payload"]["metadata"],
            )
            for point in points
        ],
    )

@app.delete("/documents/{document_id}")
def delete_document(document_id: int = Path(ge=1, le=18446744073709551615)):
    try:
        with httpx.Client(timeout=30.0) as client:
            response = client.post(
                f"{QDRANT_URL}/collections/{COLLECTION}/points/delete",
                params={"wait": "true"},
                json={"points": [document_id]},
            )
            response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            raise HTTPException(
                status_code=503,
                detail="Documents collection not found. Run app.seed first.",
            ) from exc
        raise HTTPException(status_code=502, detail="Qdrant rejected the delete request") from exc
    except httpx.RequestError as exc:
        raise HTTPException(status_code=503, detail="Cannot connect to Qdrant") from exc

    return {"status": "ok", "id": document_id}
