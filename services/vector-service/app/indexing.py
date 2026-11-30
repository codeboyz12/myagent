"""Extract and index uploaded documents in Qdrant."""

import csv
import hashlib
import io
import os
import re
import uuid
import zipfile
from pathlib import PurePosixPath
from xml.etree import ElementTree

import httpx
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from app.embedding import MODEL_NAME, embed_documents


QDRANT_URL = os.getenv("QDRANT_URL", "http://qdrant:6333")
COLLECTION = "documents"
MAX_FILE_BYTES = 20 * 1024 * 1024
SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".xlsx", ".csv", ".txt", ".md"}
CHUNK_SIZE = 1200
CHUNK_OVERLAP = 150
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
NAMESPACE = uuid.UUID("13aeb868-040d-4bda-8e95-760c9597b957")


def _xml_text(content: bytes, tag: str) -> list[str]:
    root = ElementTree.fromstring(content)
    return [node.text or "" for node in root.iter() if node.tag.endswith(tag)]


def _read_archive(contents: bytes) -> zipfile.ZipFile:
    archive = zipfile.ZipFile(io.BytesIO(contents))
    if sum(item.file_size for item in archive.infolist()) > MAX_ARCHIVE_BYTES:
        archive.close()
        raise ValueError("Expanded document is too large to process.")
    return archive


def _extract_text(filename: str, contents: bytes) -> str:
    extension = PurePosixPath(filename).suffix.lower()
    if extension in {".txt", ".md"}:
        return contents.decode("utf-8-sig")
    if extension == ".csv":
        rows = csv.reader(io.StringIO(contents.decode("utf-8-sig")))
        return "\n".join(" | ".join(cell.strip() for cell in row) for row in rows)
    if extension == ".pdf":
        reader = PdfReader(io.BytesIO(contents), strict=False)
        if reader.is_encrypted:
            raise ValueError("Password-protected PDFs are not supported.")
        return "\n".join(page.extract_text() or "" for page in reader.pages)

    with _read_archive(contents) as archive:
        names = archive.namelist()
        if extension == ".docx":
            paths = sorted(
                name for name in names
                if re.fullmatch(r"word/(document|header\d*|footer\d*)\.xml", name)
            )
            pieces = [text for path in paths for text in _xml_text(archive.read(path), "}t")]
            return " ".join(pieces)
        if extension == ".pptx":
            paths = sorted(
                (name for name in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)),
                key=lambda name: int(re.search(r"slide(\d+)", name).group(1)),
            )
            pieces = [" ".join(_xml_text(archive.read(path), "}t")) for path in paths]
            return "\n".join(pieces)
        if extension == ".xlsx":
            shared_strings: list[str] = []
            if "xl/sharedStrings.xml" in names:
                root = ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))
                shared_strings = [
                    "".join(node.text or "" for node in item.iter() if node.tag.endswith("}t"))
                    for item in root
                ]
            sheets = sorted(
                (name for name in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)),
                key=lambda name: int(re.search(r"sheet(\d+)", name).group(1)),
            )
            output: list[str] = []
            for sheet in sheets:
                root = ElementTree.fromstring(archive.read(sheet))
                for row in (node for node in root.iter() if node.tag.endswith("}row")):
                    values: list[str] = []
                    for cell in (node for node in row if node.tag.endswith("}c")):
                        kind = cell.attrib.get("t")
                        value = next((node.text or "" for node in cell if node.tag.endswith("}v")), "")
                        if kind == "s" and value.isdigit() and int(value) < len(shared_strings):
                            value = shared_strings[int(value)]
                        elif kind == "inlineStr":
                            value = "".join(node.text or "" for node in cell.iter() if node.tag.endswith("}t"))
                        values.append(value)
                    if any(values):
                        output.append(" | ".join(values))
            return "\n".join(output)
    raise ValueError("This file type is not supported.")


def _chunks(text: str) -> list[str]:
    normalized = re.sub(r"\s+", " ", text).strip()
    chunks: list[str] = []
    start = 0
    while start < len(normalized):
        end = min(start + CHUNK_SIZE, len(normalized))
        if end < len(normalized):
            boundary = normalized.rfind(" ", start + CHUNK_SIZE // 2, end)
            if boundary > start:
                end = boundary
        chunk = normalized[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(normalized):
            break
        start = max(start + 1, end - CHUNK_OVERLAP)
    return chunks


def _ensure_collection(client: httpx.Client, vector_size: int) -> None:
    response = client.get(f"{QDRANT_URL}/collections/{COLLECTION}")
    if response.status_code == 404:
        response = client.put(
            f"{QDRANT_URL}/collections/{COLLECTION}",
            json={"vectors": {"size": vector_size, "distance": "Cosine"}},
        )
        response.raise_for_status()
        return
    response.raise_for_status()
    vectors = response.json()["result"]["config"]["params"]["vectors"]
    if vectors.get("size") != vector_size or vectors.get("distance") != "Cosine":
        raise RuntimeError("Existing vector collection has incompatible settings.")


def index_uploaded_file(filename: str, contents: bytes) -> dict[str, int | str]:
    extension = PurePosixPath(filename).suffix.lower()
    if extension not in SUPPORTED_EXTENSIONS:
        raise ValueError("Supported files: PDF, DOCX, PPTX, XLSX, CSV, TXT, and Markdown.")
    if not contents:
        raise ValueError("The uploaded file is empty.")

    content_hash = hashlib.sha256(contents).hexdigest()
    try:
        text = _extract_text(filename, contents)
    except ValueError:
        raise
    except (UnicodeDecodeError, zipfile.BadZipFile, ElementTree.ParseError, PdfReadError) as error:
        raise ValueError("This file could not be read. Check that it is a valid, unprotected document.") from error
    chunks = _chunks(text)
    if not chunks:
        raise ValueError("No searchable text could be extracted from this file.")

    with httpx.Client(timeout=60.0) as client:
        collection_response = client.get(f"{QDRANT_URL}/collections/{COLLECTION}")
        if collection_response.status_code == 404:
            _ensure_collection(client, 384)
        else:
            collection_response.raise_for_status()

        existing = client.post(
            f"{QDRANT_URL}/collections/{COLLECTION}/points/scroll",
            json={
                "filter": {"must": [{"key": "content_hash", "match": {"value": content_hash}}]},
                "limit": 1,
                "with_payload": False,
                "with_vector": False,
            },
        )
        existing.raise_for_status()
        if existing.json().get("result", {}).get("points"):
            return {"status": "duplicate", "chunks": 0}

        vectors = embed_documents(chunks)
        _ensure_collection(client, len(vectors[0]))
        points = [
            {
                "id": str(uuid.uuid5(NAMESPACE, f"{content_hash}:{index}")),
                "vector": vector,
                "payload": {
                    "text": chunk,
                    "content_hash": content_hash,
                    "metadata": {
                        "source": "uploaded-file",
                        "filename": filename,
                        "content_hash": content_hash,
                        "chunk_index": index,
                        "chunk_count": len(chunks),
                        "file_type": extension[1:],
                    },
                    "embedding_model": MODEL_NAME,
                },
            }
            for index, (chunk, vector) in enumerate(zip(chunks, vectors))
        ]
        response = client.put(
            f"{QDRANT_URL}/collections/{COLLECTION}/points",
            params={"wait": "true"},
            json={"points": points},
        )
        response.raise_for_status()
    return {"status": "indexed", "chunks": len(chunks)}
