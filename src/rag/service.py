"""Index lecture PDFs, retrieve relevant passages, and optionally generate answers."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
from threading import RLock
from typing import Any

import chromadb
from chromadb.config import Settings
from chromadb.utils.embedding_functions import DefaultEmbeddingFunction
from dotenv import load_dotenv
from groq import Groq

from src.chunking.chunker import Chunking
from src.ingestion.loader import Loader
from src.logger import logging

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "uploads"
CHROMA_DIR = ROOT / "storage" / "chroma"
# Changing embedding models requires a new collection; uploaded PDFs remain in
# ``uploads/`` and can be rebuilt from the UI.
COLLECTION_NAME = "uploaded_lecture_chunks_onnx"
BATCH_SIZE = 100


class EmptyLibraryError(ValueError):
    """Raised when a question is asked before any PDF has been indexed."""


class RAGService:
    """Single-process RAG service with a persistent Chroma collection."""

    def __init__(self) -> None:
        load_dotenv(ROOT / ".env")
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        self.embedding_function = DefaultEmbeddingFunction()
        self.client = chromadb.PersistentClient(
            path=str(CHROMA_DIR), settings=Settings(anonymized_telemetry=False)
        )
        self.collection = self._get_collection()
        self._lock = RLock()

    def _get_collection(self):
        return self.client.get_or_create_collection(
            COLLECTION_NAME,
            metadata={"hnsw:space": "cosine"},
            embedding_function=self.embedding_function,
        )

    def status(self) -> dict[str, Any]:
        return {
            "documents": len(list(DATA_DIR.glob("*.pdf"))),
            "chunks": self.collection.count(),
            "llm": bool(os.getenv("GROQ_API_KEY")),
        }

    def list_documents(self) -> list[dict[str, Any]]:
        with self._lock:
            documents = []
            for path in sorted(DATA_DIR.glob("*.pdf"), key=lambda p: p.name.lower()):
                chunks = self.collection.get(where={"source": str(path)}, include=[])
                documents.append(
                    {"name": path.name, "size": path.stat().st_size, "chunks": len(chunks["ids"])}
                )
            return documents

    def index_file(self, path: Path) -> int:
        """(Re)index a single PDF and return the number of chunks stored."""
        with self._lock:
            documents = Loader(path.parent, glob=path.name).load_document()
            chunks = Chunking().create_chunks(documents)
            self.collection.delete(where={"source": str(path)})
            if not chunks:
                raise ValueError(f"No readable text was found in {path.name}. Scanned PDFs need OCR first.")
            self._add_chunks(chunks)
            return len(chunks)

    def delete_document(self, name: str) -> None:
        path = DATA_DIR / name
        with self._lock:
            if not path.is_file():
                raise FileNotFoundError(name)
            self.collection.delete(where={"source": str(path)})
            path.unlink()

    def reindex(self) -> dict[str, Any]:
        """Recreate the collection from PDFs the user uploaded to ``uploads/``."""
        with self._lock:
            documents = Loader(DATA_DIR).load_document()
            chunks = Chunking().create_chunks(documents)
            if not chunks:
                raise ValueError("No readable text was found. Upload a text-based lecture PDF first.")
            self.client.delete_collection(COLLECTION_NAME)
            self.collection = self._get_collection()
            self._add_chunks(chunks)
            return self.status()

    def _add_chunks(self, chunks: list[Any]) -> None:
        for start in range(0, len(chunks), BATCH_SIZE):
            batch = chunks[start : start + BATCH_SIZE]
            texts = [chunk.page_content for chunk in batch]
            metadata = [self._metadata(chunk.metadata) for chunk in batch]
            ids = [
                self._chunk_id(text, meta, start + offset)
                for offset, (text, meta) in enumerate(zip(texts, metadata))
            ]
            self.collection.upsert(ids=ids, documents=texts, metadatas=metadata)

    def ask(self, question: str, top_k: int = 4) -> dict[str, Any]:
        if not question.strip():
            raise ValueError("A question is required.")
        with self._lock:
            count = self.collection.count()
            if count == 0:
                raise EmptyLibraryError("Your library is empty. Upload a lecture PDF to start asking questions.")
            result = self.collection.query(
                query_texts=[question],
                n_results=min(max(top_k, 1), count),
                include=["documents", "metadatas", "distances"],
            )
        sources = [
            {
                "text": text,
                "source": Path(metadata.get("source", "Unknown")).name,
                "page": int(metadata.get("page", 0)) + 1,
                "relevance": round(max(0.0, 1 - float(distance)), 3),
            }
            for text, metadata, distance in zip(
                result["documents"][0], result["metadatas"][0], result["distances"][0]
            )
        ]
        answer, generated = self._generate_answer(question, sources)
        return {"answer": answer, "sources": sources, "generated": generated}

    @staticmethod
    def _metadata(metadata: dict[str, Any]) -> dict[str, str | int | float | bool]:
        return {key: value for key, value in metadata.items() if isinstance(value, (str, int, float, bool))}

    @staticmethod
    def _chunk_id(text: str, metadata: dict[str, Any], index: int) -> str:
        raw = f"{metadata.get('source', '')}:{metadata.get('page', '')}:{index}:{text}"
        return hashlib.sha256(raw.encode()).hexdigest()

    def _generate_answer(self, question: str, sources: list[dict[str, Any]]) -> tuple[str, bool]:
        api_key = os.getenv("GROQ_API_KEY")
        if not api_key:
            return (
                "I found the passages below, but answer generation is not configured. "
                "Add `GROQ_API_KEY` to `.env` to receive a synthesized answer.",
                False,
            )
        context = "\n\n".join(
            f"[{index + 1}] {source['source']}, page {source['page']}: {source['text']}"
            for index, source in enumerate(sources)
        )
        try:
            completion = Groq(api_key=api_key, timeout=60).chat.completions.create(
                model=os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
                temperature=0.2,
                max_tokens=900,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "You are a helpful study assistant. Answer only from the lecture context. "
                            "If it lacks the answer, say so plainly. Cite source numbers such as [1]. "
                            "Use short paragraphs or bullet lists in Markdown."
                        ),
                    },
                    {"role": "user", "content": f"Question: {question}\n\nContext:\n{context}"},
                ],
            )
        except Exception:
            logging.exception("Groq answer generation failed")
            return (
                "The AI answer service is unavailable right now, so here are the most relevant passages instead.",
                False,
            )
        return completion.choices[0].message.content or "No answer was generated.", True
