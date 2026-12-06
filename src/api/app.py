import hashlib
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from src.api.routes import router

ROOT = Path(__file__).resolve().parents[2]
STATIC_DIR = ROOT / "static"

app = FastAPI(title="Lecture Chat API", version="1.0.0")
app.include_router(router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def _versioned_index() -> str:
    # Append a content hash to each asset URL so browsers fetch new files
    # automatically whenever styles.css or app.js changes.
    html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
    for name in ("styles.css", "app.js"):
        digest = hashlib.md5((STATIC_DIR / name).read_bytes()).hexdigest()[:10]
        html = html.replace(f"/static/{name}\"", f"/static/{name}?v={digest}\"")
    return html


INDEX_HTML = _versioned_index()


@app.get("/", include_in_schema=False)
def home() -> HTMLResponse:
    return HTMLResponse(INDEX_HTML, headers={"Cache-Control": "no-cache"})
