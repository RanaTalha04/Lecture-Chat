const $ = (selector) => document.querySelector(selector);
const messages = $("#messages");
const form = $("#chat-form");
const question = $("#question");
const send = $("#send");
const status = $("#status");
const documentsList = $("#documents");
const dropzone = $("#dropzone");
const fileInput = $("#file");
const reindexButton = $("#reindex");
const counter = $("#counter");
const MAX_CHARS = 2000;
let busy = false;

/* ---------- helpers ---------- */

async function api(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  const body = await response.text();
  let data = {};
  if (body) {
    try {
      data = JSON.parse(body);
    } catch {
      data = { detail: `The server returned HTTP ${response.status}: ${body.slice(0, 220)}` };
    }
  }
  if (!response.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join(", ") : data.detail;
    throw new Error(detail || `The server returned HTTP ${response.status}.`);
  }
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toast(text, kind = "") {
  const item = el("div", `toast ${kind}`, text);
  $("#toasts").append(item);
  setTimeout(() => item.remove(), kind === "error" ? 6000 : 3500);
}

function formatSize(bytes) {
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function scrollToBottom() {
  messages.scrollTop = messages.scrollHeight;
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Minimal, safe Markdown: HTML is escaped before any formatting is applied. */
function renderMarkdown(text) {
  const inline = (s) =>
    s
      .replace(/\\\((.+?)\\\)/g, "$1")
      .replace(/\\\[(.+?)\\\]/g, "$1")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/(?:\[|【)(\d+)(?:†[^\]】]*)?(?:\]|】)/g, '<button type="button" class="cite" data-cite="$1" aria-label="Show source $1">$1</button>');
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  const lines = escapeHtml(text.trim()).split("\n");
  const html = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join("<br>")}</p>`);
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flush(); html.push(`<h3>${inline(heading[1])}</h3>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const hasHeader = rows.length > 1 && /^[\s|:-]+$/.test(rows[1]);
      const head = hasHeader ? `<thead><tr>${cells(rows[0]).map((c) => `<th>${c}</th>`).join("")}</tr></thead>` : "";
      const body = rows.slice(hasHeader ? 2 : 0).map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
      html.push(`<div class="table"><table>${head}<tbody>${body}</tbody></table></div>`);
      continue;
    }
    const list = line.match(/^\s*([-*•]|\d+[.)])\s+/);
    if (list) {
      flush();
      const ordered = /\d/.test(list[1]);
      const items = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(lines[i]))
        items.push(`<li>${inline(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>`);
      i--;
      html.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return html.join("");
}

/* ---------- chat ---------- */

function addMessage(kind, { text = "", html = "" } = {}) {
  $("#empty")?.remove();
  const item = el("article", `message ${kind}`);
  if (html) item.innerHTML = html;
  else item.textContent = text;
  messages.append(item);
  scrollToBottom();
  return item;
}

function addSources(sources, answerNode) {
  if (!sources.length) return;
  const details = el("details", "sources");
  details.open = true;
  details.append(el("summary", "", `Sources (${sources.length})`));
  const list = el("div", "source-list");
  sources.forEach((source, index) => {
    const card = el("div", "source");
    card.dataset.index = index + 1;
    const header = el("header");
    header.append(el("span", "cite", String(index + 1)));
    header.append(el("span", "file", `${source.source} · p. ${source.page}`));
    const bar = el("span", "bar");
    bar.title = `${Math.round(source.relevance * 100)}% match`;
    const fill = el("i");
    fill.style.width = `${Math.round(source.relevance * 100)}%`;
    bar.append(fill);
    header.append(bar);
    const body = el("p", "", source.text);
    body.title = "Click to expand";
    body.addEventListener("click", () => card.classList.toggle("open"));
    card.append(header, body);
    list.append(card);
  });
  details.append(list);
  messages.append(details);

  answerNode.addEventListener("click", (event) => {
    const cite = event.target.closest(".cite");
    if (!cite) return;
    const card = list.querySelector(`[data-index="${cite.dataset.cite}"]`);
    if (!card) return;
    details.open = true;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("highlight", "open");
    setTimeout(() => card.classList.remove("highlight"), 1600);
  });
  scrollToBottom();
}

function setBusy(value) {
  busy = value;
  send.disabled = value;
  question.setAttribute("aria-busy", String(value));
}

async function ask(text) {
  if (busy || !text) return;
  addMessage("user", { text });
  question.value = "";
  autoGrow();
  setBusy(true);
  const pending = addMessage("assistant", { html: '<span class="typing" aria-label="Thinking"><span></span><span></span><span></span></span>' });
  try {
    const data = await api("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: text }),
    });
    pending.innerHTML = renderMarkdown(data.answer);
    if (!data.generated) pending.insertAdjacentHTML("beforeend", '<span class="notice">Showing retrieved passages only.</span>');
    addSources(data.sources, pending);
  } catch (error) {
    pending.classList.add("error");
    pending.textContent = error.message;
  } finally {
    setBusy(false);
    question.focus();
  }
}

function autoGrow() {
  question.style.height = "auto";
  question.style.height = `${Math.min(question.scrollHeight, 200)}px`;
  const length = question.value.length;
  counter.textContent = length > MAX_CHARS * 0.8 ? `${length} / ${MAX_CHARS}` : "";
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  ask(question.value.trim());
});

question.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
question.addEventListener("input", autoGrow);

document.querySelectorAll(".suggestions .chip").forEach((chip) =>
  chip.addEventListener("click", () => ask(chip.textContent.trim())),
);

/* ---------- library ---------- */

function renderStatus(data) {
  status.textContent = `${data.documents} PDF${data.documents === 1 ? "" : "s"} · ${data.chunks} passages`;
  if (typeof data.llm === "boolean") $("#llm-note").hidden = data.llm;
}

async function refreshLibrary() {
  const [health, { documents }] = await Promise.all([api("/api/health"), api("/api/documents")]);
  renderStatus(health);
  documentsList.replaceChildren();
  if (!documents.length) {
    documentsList.append(el("li", "none", "No PDFs yet. Add one above to get started."));
    return;
  }
  documents.forEach((doc) => {
    const item = el("li", "doc");
    const info = el("div", "info");
    const name = el("div", "name", doc.name);
    name.title = doc.name;
    info.append(name, el("div", "meta", `${formatSize(doc.size)} · ${doc.chunks ? `${doc.chunks} passages` : "not indexed"}`));
    const remove = el("button", "remove", "Remove");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${doc.name}`);
    remove.addEventListener("click", () => removeDocument(doc.name, remove));
    item.append(info, remove);
    documentsList.append(item);
  });
}

async function removeDocument(name, button) {
  if (!confirm(`Remove "${name}" from your library?`)) return;
  button.disabled = true;
  try {
    const data = await api(`/api/documents/${encodeURIComponent(name)}`, { method: "DELETE" });
    toast(data.message, "success");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    await refreshLibrary().catch(() => {});
  }
}

async function uploadFiles(files) {
  const pdfs = [...files].filter((f) => f.name.toLowerCase().endsWith(".pdf"));
  if (pdfs.length < files.length) toast("Only PDF files can be uploaded.", "error");
  for (const file of pdfs) {
    documentsList.querySelector(".none")?.remove();
    const placeholder = el("li", "doc pending");
    const info = el("div", "info");
    info.append(el("div", "name", file.name), el("div", "meta", "Uploading & indexing"));
    placeholder.append(info);
    documentsList.prepend(placeholder);
    const body = new FormData();
    body.append("file", file);
    try {
      const data = await api("/api/documents", { method: "POST", body });
      toast(data.message, "success");
    } catch (error) {
      toast(`${file.name}: ${error.message}`, "error");
    } finally {
      placeholder.remove();
    }
  }
  fileInput.value = "";
  await refreshLibrary().catch(() => {});
}

fileInput.addEventListener("change", () => uploadFiles(fileInput.files));
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});
["dragenter", "dragover"].forEach((type) =>
  dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  }),
);
["dragleave", "drop"].forEach((type) =>
  dropzone.addEventListener(type, () => dropzone.classList.remove("dragging")),
);
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadFiles(event.dataTransfer.files);
});

reindexButton.addEventListener("click", async () => {
  reindexButton.disabled = true;
  reindexButton.textContent = "Rebuilding…";
  try {
    const data = await api("/api/reindex", { method: "POST" });
    toast(data.message, "success");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    reindexButton.disabled = false;
    reindexButton.textContent = "Rebuild index";
    await refreshLibrary().catch(() => {});
  }
});

refreshLibrary().catch((error) => {
  status.textContent = "Offline";
  toast(`Could not load your library: ${error.message}`, "error");
});

/* ---------- theme ---------- */

$("#theme").addEventListener("click", () => {
  const current =
    document.documentElement.dataset.theme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {}
});
