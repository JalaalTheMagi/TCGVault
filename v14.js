/* TCG Vault Pro v14 — collector-number-led Pokémon recognition.
   Additive patch: loaded after app.js; does not modify IndexedDB or saved cards. */
(() => {
  "use strict";
  const API = "https://api.tcgdex.net/v2/en";

  const cleanOcr = value => String(value || "")
    .toUpperCase()
    .replace(/[OQ]/g, "0")
    .replace(/[|IL]/g, "1")
    .replace(/[\\]/g, "/");

  function parsePair(source) {
    const text = cleanOcr(source);
    const re = /(?:^|[^A-Z0-9])([A-Z]{0,3})\s*(\d{1,3})\s*\/\s*(\d{1,3})(?=$|[^A-Z0-9])/gm;
    const found = [];
    let m;
    while ((m = re.exec(text)) !== null) {
      const prefix = (m[1] || "").trim();
      const numerator = String(Number(m[2]));
      const denominator = Number(m[3]);
      if (!denominator || denominator > 500 || Number(numerator) > 500) continue;
      found.push({ prefix, localId: numerator, printedLocalId: m[2], denominator, printed: `${m[2]}/${m[3]}` });
    }
    if (!found.length) return null;
    // Prefer ordinary set-number formats and non-zero denominators. Repeated
    // appearances are useful because the same footer is often read twice.
    const counts = new Map();
    for (const p of found) counts.set(`${p.prefix}|${p.localId}|${p.denominator}`, (counts.get(`${p.prefix}|${p.localId}|${p.denominator}`) || 0) + 1);
    found.sort((a, b) => {
      const ca = counts.get(`${a.prefix}|${a.localId}|${a.denominator}`) || 0;
      const cb = counts.get(`${b.prefix}|${b.localId}|${b.denominator}`) || 0;
      return cb - ca || (b.denominator >= 10) - (a.denominator >= 10) || a.prefix.length - b.prefix.length;
    });
    return found[0];
  }

  const normalizedId = value => {
    const s = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const m = s.match(/^([A-Z]*)(\d+)$/);
    return m ? `${m[1]}${String(Number(m[2]))}` : s;
  };

  function isModern(card) {
    const setId = String(card?.set?.id || card?.id?.split("-")[0] || "").toLowerCase();
    const release = String(card?.set?.releaseDate || "");
    if (release) return release >= "2020-01-01";
    return /^(swsh|sv|me)/i.test(setId) || !!card?.regulationMark;
  }

  function plausibleNameLine(line) {
    const s = String(line || "").trim().replace(/[^\p{L}\p{N}' -]/gu, " ").replace(/\s+/g, " ");
    if (s.length < 4 || s.length > 30) return false;
    if (/\d/.test(s) || /\b(weakness|resistance|retreat|damage|search your deck|opponent|discard|energy|pokemon|trainer|ability|illustrator|rule box)\b/i.test(s)) return false;
    const words = s.split(" ").filter(Boolean);
    if (words.length > 3 || !words.some(w => w.length >= 4)) return false;
    const letters = s.replace(/[^a-z]/gi, "");
    if (letters.length < 4 || letters.length / Math.max(1, s.length) < 0.65) return false;
    return /[aeiouy]/i.test(letters);
  }

  function nameQueries(text) {
    const seen = new Set(), out = [];
    for (const raw of String(text || "").split(/\n/)) {
      const line = raw.trim().replace(/[^\p{L}\p{N}' -]/gu, " ").replace(/\s+/g, " ").trim();
      if (!plausibleNameLine(line)) continue;
      const key = line.toLowerCase();
      if (!seen.has(key)) { seen.add(key); out.push(line); }
      if (out.length >= 4) break;
    }
    return out;
  }

  async function fetchBriefs(path) {
    const response = await fetch(API + path, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`TCGdex request failed (${response.status})`);
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  }

  async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        try { out[i] = await fn(items[i], i); } catch { out[i] = null; }
      }
    });
    await Promise.all(workers);
    return out.filter(Boolean);
  }

  function denominatorScore(card, denominator) {
    if (!denominator) return 0;
    const count = card?.set?.cardCount;
    const values = [count?.total, count?.official, count?.printed, count].map(Number).filter(Number.isFinite);
    return values.some(v => v === Number(denominator)) ? 1 : 0;
  }

  async function fullCardsFromBriefs(briefs) {
    const ids = [...new Set(briefs.map(x => x?.id).filter(Boolean))].slice(0, 140);
    return mapLimit(ids, 10, async id => {
      const r = await fetch(API + "/cards/" + encodeURIComponent(id), { headers: { Accept: "application/json" } });
      if (!r.ok) return null;
      const card = await r.json();
      return isModern(card) ? card : null;
    });
  }

  async function scoreCard(card, text, photo, pair, metadata) {
    const nameScore = typeof window.nameTextScore === "function" ? window.nameTextScore(card.name, text) : 0;
    const numberMatch = !!pair && normalizedId(card.localId) === normalizedId(pair.localId);
    let visual = 0;
    if (photo && card.image && typeof window.visualSimilarity === "function") {
      visual = await window.visualSimilarity(photo, card.image + "/low.webp");
    }
    let symbol = 0;
    if (metadata?.symbolCrop && card.set?.symbol && typeof window.symbolSimilarity === "function") {
      symbol = await window.symbolSimilarity(metadata.symbolCrop, card.set.symbol);
    }
    let feedback = 0;
    if (photo && typeof window.savedFeedbackScore === "function") feedback = await window.savedFeedbackScore(photo, card.id);
    const denom = denominatorScore(card, pair?.denominator);
    // The printed local number is the primary anchor; artwork and OCR name
    // distinguish cards that share that number across different sets.
    const confidence = Math.min(1,
      (numberMatch ? 0.48 : 0) + visual * 0.32 + nameScore * 0.16 +
      denom * 0.10 + (symbol > 0.62 ? 0.06 : 0) + feedback * 0.12);
    return { card, confidence, numberMatch, symbol, feedback, denom, visual, nameScore };
  }

  async function findPokemonMatchesV14(text, photo, metadata = {}) {
    // The scan's text contains title OCR + full-card OCR + lower-footer OCR.
    // Prefer a pair from the first two regions; the lower crop is a fallback
    // because it has previously confused the denominator on this device.
    const lowerText = String(metadata.lowerText || "");
    const bodyText = lowerText ? String(text || "").replace(lowerText, "") : String(text || "");
    const pair = parsePair(bodyText) || parsePair(text) || metadata.collectorNumberPair || null;
    if (pair) {
      metadata.collectorNumberPair = pair;
      metadata.collectorNumber = pair.localId;
      metadata.collectorNumberPrinted = pair.printed;
    }

    let briefs = [];
    if (pair) {
      const ids = [...new Set([String(Number(pair.localId)), String(pair.localId).padStart(3, "0")])];
      const filter = "eq:" + ids.join("|");
      try {
        briefs = await fetchBriefs("/cards?localId=" + encodeURIComponent(filter));
      } catch (e) {
        console.warn("v14 collector-number lookup failed", e);
      }
      // Avoid fetching irrelevant older-era details when the set prefix makes
      // the era obvious. Full set dates are still checked after detail fetch.
      briefs = briefs.filter(x => /^(swsh|sv|me)/i.test(String(x.id || "").split("-")[0]));
    }

    let full = briefs.length ? await fullCardsFromBriefs(briefs) : [];

    // If the number lookup yields no modern candidates, use only plausible
    // title lines. Never submit arbitrary OCR fragments such as "d A".
    if (!full.length) {
      const queries = nameQueries(text);
      if (queries.length) {
        const lists = await Promise.all(queries.map(async q => {
          try { return await fetchBriefs("/cards?name=" + encodeURIComponent(q)); }
          catch (e) { console.warn("v14 name lookup failed", e); return []; }
        }));
        const byId = new Map();
        for (const list of lists) for (const item of list) if (item?.id && !byId.has(item.id)) byId.set(item.id, item);
        full = await fullCardsFromBriefs([...byId.values()].filter(x => /^(swsh|sv|me)/i.test(String(x.id || "").split("-")[0])));
      }
    }
    if (!full.length) return [];

    const ranked = await mapLimit(full, 6, card => scoreCard(card, String(text || ""), photo, pair, metadata));
    ranked.sort((a, b) => b.confidence - a.confidence);
    const normalizer = window.normalizeCard;
    if (typeof normalizer !== "function") return [];
    return ranked.slice(0, 10).map(x => ({
      ...normalizer(x.card, x.confidence, { numberMatch: x.numberMatch, symbolConfidence: x.symbol }),
      feedbackConfidence: x.feedback,
      collectorNumberMatch: x.numberMatch,
      denominatorMatch: !!x.denom,
      visualConfidence: x.visual,
      nameConfidence: x.nameScore,
      printedCollectorNumber: pair?.printed || ""
    }));
  }

  // Replace the existing global function used by automatic scans and manual
  // name searches. Existing save/confirmation behavior remains untouched.
  window.findPokemonMatches = findPokemonMatchesV14;

  console.info("TCG Vault Pro v14 recognition patch loaded");
})();
