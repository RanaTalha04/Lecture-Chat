# Lecture Chat

**Live demo:** [lecture-chat.onrender.com](https://lecture-chat.onrender.com/) (free hosting, so the first load can take up to a minute)

![Lecture Chat answering a question with cited sources](docs/screenshots/light.png)

<p>
  <img src="docs/screenshots/dark.png" alt="Dark mode" width="68%" />
  <img src="docs/screenshots/mobile.png" alt="Mobile layout" width="27%" />
</p>

This is the first version of Lecture Chat, and it is specifically designed for PDF documents.

Lecture Chat is a lightweight local RAG application that lets you upload lecture PDFs, split them into searchable chunks, embed the text, and ask questions about the content. The app retrieves the most relevant passages and, when a Groq API key is configured, generates answers grounded in those passages.

## Overview

This project is built for quick local experimentation and personal study workflows. It is especially useful for:

- uploading lecture notes and study materials in PDF format
- asking natural-language questions about the content
- checking the exact passages and page numbers that support the answer
- running the app locally without a heavy external service for indexing

## Current Scope

- First release / version 1.0
- PDF-only support
- Local file storage for uploaded PDFs
- Local vector database using ChromaDB
- FastAPI backend with a simple browser frontend
- Optional AI answer generation using Groq

> This first version is intentionally focused on PDFs. Other document types such as DOCX, PPTX, or TXT are not part of this release.

## Features

- Upload one or more PDF files through the web interface
- Rebuild the local search index from all PDF files in the uploads folder
- Split document text into chunked passages for more precise retrieval
- Search for relevant sections using vector similarity
- Return source metadata including file name and page number
- Generate answers from retrieved context with Groq when configured
- Click a citation in an answer to jump to the passage it came from
- Manage the library from the sidebar: drag-and-drop upload, per-file passage counts, delete
- Light and dark themes (follows the system setting, with a manual toggle that is remembered)
- Expose the app through a simple REST API

## Tech Stack

- Python
- FastAPI
- ChromaDB
- LangChain
- PyMuPDF / PyPDF
- Groq API
- HTML, CSS, and JavaScript for the frontend

## Project Structure

```text
.
├── main.py                  # Starts the app
├── requirements.txt         # Python dependencies
├── pyproject.toml           # Project metadata and config
├── Dockerfile               # Container build file
├── render.yaml              # Render deployment config
├── README.md                # Project documentation
├── uploads/                 # Uploaded PDF files
├── storage/                 # Persistent local ChromaDB index
├── logs/                    # Runtime logs
├── static/                  # Frontend assets
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── docs/screenshots/        # README images
└── src/
    ├── api/
    │   ├── app.py
    │   └── routes.py
    ├── chunking/
    │   └── chunker.py
    ├── ingestion/
    │   └── loader.py
    ├── rag/
    │   └── service.py
    ├── exception.py
    ├── logger.py
    └── __init__.py
```

## Prerequisites

Before running the app, make sure you have:

- Python 3.10+ recommended
- pip or uv installed
- access to a Groq API key if you want AI-generated answers

## Installation

1. Clone the repository:

```bash
git clone <repo-url>
cd lecture-chat
```

2. Create a virtual environment (optional but recommended):

```bash
python -m venv .venv
source .venv/bin/activate
```

3. Install dependencies:

```bash
pip install -r requirements.txt
```

Alternatively, if you use uv:

```bash
uv sync
```

4. Create a `.env` file in the project root and add the following:

```env
GROQ_API_KEY=your_api_key_here
GROQ_MODEL=openai/gpt-oss-20b
PORT=8000
```

The `GROQ_API_KEY` is optional. Without it, the app can still index PDFs and display the passages that match a question, but it will not generate a synthesized answer.

## Running the App Locally

Start the application:

```bash
python main.py
```

Then open:

```text
http://localhost:8000
```

The first time you query the app, it may take longer to build the embedding index and download required resources.

## Using the Application

1. Open the web interface.
2. Drag one or more PDFs onto the upload area (or click it). Each file is indexed automatically.
3. Use **Rebuild search index** only after changing files in `uploads/` by hand.
4. Ask a question in natural language.
5. Review the matching passages and page references returned by the app.

The uploaded PDF is stored under `uploads/`, and the generated vector store is stored under `storage/chroma`.

## API Endpoints

The app exposes a REST API for programmatic use.

- `GET /api/health` — returns app health and document statistics
- `POST /api/chat` — ask a question
  - request body example:

```json
{
  "question": "What is the main idea of this lecture?",
  "top_k": 4
}
```

- `GET /api/documents` — list uploaded PDFs with their indexed passage counts
- `POST /api/documents` — upload and index a PDF (max `MAX_UPLOAD_MB`, default 25 MB)
- `DELETE /api/documents/{name}` — remove a PDF and its passages
- `POST /api/reindex` — rebuild the vector index from all PDFs in the uploads folder
- `GET /docs` — interactive Swagger UI generated by FastAPI

## How the App Works

1. A PDF is uploaded and saved in the local `uploads/` folder.
2. The PDF text is extracted and split into manageable chunks.
3. Chunks are embedded and stored in ChromaDB.
4. A user question is converted into a vector and compared against the stored chunks.
5. The most relevant chunks are returned as sources.
6. If a Groq API key is present, the model answers based only on those retrieved passages.

## Deployment

This repository includes a Dockerfile and a Render configuration for deployment.

### Docker

```bash
docker build -t lecture-chat .
docker run -p 8000:8000 -e PORT=8000 -e GROQ_API_KEY=your_key lecture-chat
```

### Render

The included `render.yaml` is configured for a Docker-based web service.

The current deployment is running on Render at:

https://lecture-chat.onrender.com/

This is the current hosting setup for this first version, but it may later be moved to a different platform for better performance, pricing, or deployment flexibility.

1. Push the repository to GitHub.
2. Create a new Render service from the repository.
3. Add the `GROQ_API_KEY` environment variable.
4. Deploy the app.

## Important Notes

- This is the first version of the project.
- The app is intentionally built for PDFs only.
- Local storage is not meant to be treated as production-grade persistence.
- On platforms like Render, uploaded PDFs and the Chroma index may be lost after a redeploy or restart unless persistent storage is configured.

## Future Improvements

Potential enhancements for later versions include:

- support for additional file types beyond PDF
- better chunking and retrieval tuning
- user authentication and multi-user support
- persistent cloud storage for uploaded documents
- streaming answers and conversation memory for follow-up questions
- automated tests (pytest with a small fixture PDF) and linting (ruff)

## Recommendations Before Public Deployment

- **Persistent storage:** Render's free plan disk is ephemeral. Attach a persistent disk mounted at `/app/storage` and `/app/uploads`, or move to a hosted vector database.
- **Access control:** there is no authentication, so anyone with the URL can upload or delete PDFs. Add at least a shared access token.
- **Scanned PDFs:** image-only PDFs contain no extractable text and are rejected; run OCR on them first.

## Summary

Lecture Chat is a simple but practical local PDF Q&A assistant for learning and document exploration. This first version focuses on reliability, simplicity, and PDF-based workflows so it can be run quickly in a local development or personal study environment.

---

## 👨‍💻 Author

**Muhammad Talha**  
Computer Science graduate, UET Lahore  

📫 [Email](mailto:rm.talha2005@gmail.com)  
🌐 [Portfolio](https://talhashahid.netlify.app)  
💼 [LinkedIn](https://www.linkedin.com/in/muhammadtaalhaa/)  
💻 [GitHub](https://github.com/RanaTalha04)
