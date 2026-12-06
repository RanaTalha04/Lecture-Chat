"""FastAPI routes for the lecture-chat application."""

from __future__ import annotations

import os
import re
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from src.logger import logging
from src.rag.service import DATA_DIR, RAGService

router = APIRouter(prefix="/api", tags=["lecture-chat"])
service = RAGService()

MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "25")) * 1024 * 1024


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=4, ge=1, le=10)


def _server_error(message: str) -> HTTPException:
    logging.exception(message)
    return HTTPException(status_code=500, detail=f"{message} Check the server logs for details.")


def _safe_name(filename: str) -> str:
    stem = re.sub(r"[^\w.\- ]+", "_", Path(filename).stem).strip(" ._") or "lecture"
    return f"{stem[:120]}.pdf"


@router.get("/health")
def health() -> dict:
    return {"status": "ok", **service.status()}


@router.post("/chat")
def chat(payload: ChatRequest) -> dict:
    try:
        return service.ask(payload.question, payload.top_k)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise _server_error("Could not answer the question.") from exc


@router.post("/reindex")
def reindex() -> dict:
    try:
        return {"message": "Lecture index rebuilt.", **service.reindex()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise _server_error("Could not rebuild the index.") from exc


@router.get("/documents")
def list_documents() -> dict:
    return {"documents": service.list_documents()}


@router.post("/documents")
async def upload_document(file: UploadFile = File(...)) -> dict:
    if not file.filename or Path(file.filename).suffix.lower() != ".pdf":
        raise HTTPException(status_code=400, detail="Only PDF files can be uploaded.")
    try:
        content = await file.read(MAX_UPLOAD_BYTES + 1)
    finally:
        await file.close()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"PDFs must be {MAX_UPLOAD_BYTES // 1024 // 1024} MB or smaller.")
    if not content.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="This file is not a valid PDF.")

    target = DATA_DIR / _safe_name(file.filename)
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    except OSError as exc:
        raise _server_error("The server could not save this file.") from exc

    try:
        chunks = await run_in_threadpool(service.index_file, target)
    except ValueError as exc:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        target.unlink(missing_ok=True)
        raise _server_error(f"Could not read {target.name}.") from exc
    return {"message": f"Added {target.name} ({chunks} passages).", "name": target.name, **service.status()}


@router.delete("/documents/{name}")
def delete_document(name: str) -> dict:
    if Path(name).name != name or not name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Invalid document name.")
    try:
        service.delete_document(name)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Document not found.") from exc
    except Exception as exc:
        raise _server_error("Could not delete the document.") from exc
    return {"message": f"Removed {name}.", **service.status()}
