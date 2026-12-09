/* TCG Vault Pro v12 OCR diagnostics.
   Additive instrumentation only: app.js and the IndexedDB schema remain unchanged. */
(() => {
  "use strict";
  const state = window.__tcgVaultDiagnostics = { ocr: [], requests: [], startedAt: null, errors: [] };
  const originalFetch = window.fetch.bind(window);
  const originalRecognize = window.Tesseract && window.Tesseract.recognize
    ? window.Tesseract.recognize.bind(window.Tesseract) : null;

  function beginNewInspectionIfNeeded() {
    if (state.ocr.length >= 4) {
      state.ocr = [];
      state.requests = [];
      state.errors = [];
    }
    if (!state.startedAt || state.ocr.length === 0) state.startedAt = new Date().toISOString();
  }

  if (originalRecognize) {
    window.Tesseract.recognize = async (...args) => {
      beginNewInspectionIfNeeded();
      const pass = state.ocr.length + 1;
      const labels = ["Full card", "Enhanced title crop (narrow)", "Enhanced title crop (wide)", "Lower-card metadata crop"];
      try {
        const result = await originalRecognize(...args);
        state.ocr.push({
          label: labels[pass - 1] || `OCR pass ${pass}`,
          text: String(result?.data?.text || "").trim(),
          confidence: Number.isFinite(result?.data?.confidence) ? Math.round(result.data.confidence) : null
        });
        return result;
      } catch (err) {
        state.errors.push(`OCR pass ${pass}: ${err?.message || err}`);
        state.ocr.push({ label: labels[pass - 1] || `OCR pass ${pass}`, text: "", error: err?.message || String(err) });
        throw err;
      }
    };
  }

  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input?.url || String(input));
    const isCatalog = url.includes("api.tcgdex.net/v2/en/");
    if (!isCatalog) return originalFetch(input, init);
    const entry = { url, path: url.split("/v2/en/")[1] || url, status: "Requesting…" };
    state.requests.push(entry);
    try {
      const response = await originalFetch(input, init);
      entry.status = response.status;
      entry.ok = response.ok;
      try {
        const data = await response.clone().json();
        entry.resultCount = Array.isArray(data) ? data.length : (data && typeof data === "object" ? 1 : 0);
        if (Array.isArray(data)) entry.sample = data.slice(0, 4).map(c => `${c.name || "?"} (${c.id || "no id"})`);
        else if (data && typeof data === "object") entry.sample = [`${data.name || "Card detail"} (${data.id || "no id"}) · set ${data.set?.id || "?"} · regulation ${data.regulationMark || "none"} · release ${data.set?.releaseDate || "unknown"}`];
      } catch (_) {
        entry.parseError = "Response was not readable JSON";
      }
      return response;
    } catch (err) {
      entry.status = "Network error";
      entry.error = err?.message || String(err);
      state.errors.push(`Catalog request ${entry.path}: ${entry.error}`);
      throw err;
    }
  };

  const style = document.createElement("style");
  style.textContent = `
    .tcg-diagnostic{grid-column:1/-1;margin-top:9px;border:1px solid #405575;border-radius:10px;background:#101c2d;padding:10px;color:#eaf0fa;font-size:12px}
    .tcg-diagnostic summary{cursor:pointer;font-weight:800;color:#9fb2ff}
    .tcg-diagnostic h4{font-size:12px;margin:10px 0 4px;color:#71e0c0}
    .tcg-diagnostic pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;margin:4px 0;padding:7px;background:#091321;border-radius:6px;color:#d8e3f4;font:11px/1.4 ui-monospace,monospace}
    .tcg-diagnostic .diag-muted{color:#9aabc1}
    .tcg-diagnostic .diag-request{padding:5px 0;border-top:1px solid #26364d;overflow-wrap:anywhere}
  `;
  document.head.appendChild(style);

  const originalRenderQueue = window.renderQueue;
  if (typeof originalRenderQueue !== "function") {
    console.error("TCG diagnostics: renderQueue was not available; OCR/network capture is still active.");
    return;
  }

  window.renderQueue = function () {
    originalRenderQueue();
    const items = document.querySelectorAll("#queue .scan-card");
    items.forEach((card, index) => {
      const x = queue[index];
      if (!x) return;
      let panel = card.querySelector(".tcg-diagnostic");
      if (!panel) {
        panel = document.createElement("details");
        panel.className = "tcg-diagnostic";
        const summary = document.createElement("summary");
        summary.textContent = "Inspection diagnostics · tap to expand";
        panel.appendChild(summary);
        card.querySelector(".scan-info")?.appendChild(panel);
      }
      panel.querySelectorAll(".diag-body").forEach(n => n.remove());
      const body = document.createElement("div");
      body.className = "diag-body";

      const addHeading = value => { const h=document.createElement("h4"); h.textContent=value; body.appendChild(h); };
      const addPre = value => { const p=document.createElement("pre"); p.textContent=value || "(No text detected)"; body.appendChild(p); };

      addHeading("OCR output");
      if (state.ocr.length) {
        state.ocr.forEach((pass, i) => {
          const label = document.createElement("div");
          label.className = "diag-muted";
          label.textContent = `${pass.label}${pass.confidence !== null && pass.confidence !== undefined ? ` · confidence ${pass.confidence}%` : ""}`;
          body.appendChild(label);
          addPre(pass.error ? `ERROR: ${pass.error}` : pass.text);
        });
      } else {
        addPre("OCR has not produced a result yet.");
      }

      addHeading("Extracted fields");
      addPre([
        `Card name candidate: ${x.ocrName || "(none)"}`,
        `Manual name: ${x.name || "(none)"}`,
        `Collector number: ${x.metadata?.collectorNumber || "(not detected)"}`,
        `Lower-card text: ${x.metadata?.lowerText || "(none)"}`,
        `Title OCR text: ${x.titleText || "(none)"}`,
        `Combined OCR text: ${x.text || "(none)"}`
      ].join("\n"));

      addHeading("Catalog requests");
      if (state.requests.length) {
        state.requests.forEach(req => {
          const d = document.createElement("div");
          d.className = "diag-request";
          const count = req.resultCount !== undefined ? ` · ${req.resultCount} result(s)` : "";
          d.textContent = `${req.path} · ${req.status}${count}${req.error ? ` · ${req.error}` : ""}${req.sample?.length ? ` · ${req.sample.join("; ")}` : ""}`;
          body.appendChild(d);
        });
      } else {
        const p=document.createElement("div");p.className="diag-muted";p.textContent="No TCGdex card-search request captured yet.";body.appendChild(p);
      }

      addHeading("Recognition outcome");
      addPre([
        `Status: ${x.statusText || "(pending)"}`,
        `Scan error: ${x.error || "(none)"}`,
        `Catalog candidates displayed: ${Array.isArray(x.matches) ? x.matches.length : 0}`,
        `Top prediction: ${x.autoPrediction ? `${x.autoPrediction.name} · ${x.autoPrediction.set} · #${x.autoPrediction.number}` : "(none)"}`,
        `Inspection started: ${state.startedAt || "(not recorded)"}`
      ].join("\n"));

      if (state.errors.length) {
        addHeading("Errors");
        addPre(state.errors.join("\n"));
      }
      panel.appendChild(body);
    });
  };

  // Refresh the queue after the original app has completed its initial setup.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => window.renderQueue(), { once: true });
  }
})();
