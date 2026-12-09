/* TCG Vault Pro v15 — exact printed collector-fraction ranking.
   Additive patch loaded after app.js and v14.js. Does not alter IndexedDB or saved cards. */
(() => {
  "use strict";
  const API = "https://api.tcgdex.net/v2/en";

  const cleanOcr = value => String(value || "").toUpperCase()
    .replace(/[OQ]/g, "0").replace(/[|IL]/g, "1").replace(/[\\]/g, "/");

  function parsePair(source) {
    const text = cleanOcr(source);
    const re = /(?:^|[^A-Z0-9])([A-Z]{0,3})\s*(\d{1,3})\s*\/\s*(\d{1,3})(?=$|[^A-Z0-9])/gm;
    const found = [];
    let m;
    while ((m = re.exec(text)) !== null) {
      const prefix = (m[1] || "").trim();
      const denominator = Number(m[3]);
      if (!denominator || denominator > 500 || Number(m[2]) > 500) continue;
      found.push({ prefix, localId: String(Number(m[2])), printedLocalId: m[2], denominator, printed: `${m[2]}/${m[3]}` });
    }
    if (!found.length) return null;
    const counts = new Map();
    for (const p of found) {
      const key = `${p.prefix}|${p.localId}|${p.denominator}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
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
    if (s.length < 4 || s.length > 30 || /\d/.test(s)) return false;
    if (/\b(weakness|resistance|retreat|damage|search your deck|opponent|discard|energy|pokemon|trainer|ability|illustrator|rule box)\b/i.test(s)) return false;
    const words = s.split(" ").filter(Boolean);
    if (words.length > 3 || !words.some(w => w.length >= 4)) return false;
    const letters = s.replace(/[^a-z]/gi, "");
    return letters.length >= 4 && letters.length / Math.max(1, s.length) >= 0.65 && /[aeiouy]/i.test(letters);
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

  function denominatorMatch(card, denominator) {
    if (!denominator) return false;
    const count = card?.set?.cardCount;
    const values = [count?.total, count?.official, count?.printed, count].map(Number).filter(Number.isFinite);
    return values.some(v => v === Number(denominator));
  }

  async function fullCardsFromBriefs(briefs) {
    const ids = [...new Set(briefs.map(x => x?.id).filter(Boolean))].slice(0, 140);
    return mapLimit(ids, 10, async id => {
      const response = await fetch(API + "/cards/" + encodeURIComponent(id), { headers: { Accept: "application/json" } });
      if (!response.ok) return null;
      const card = await response.json();
      return isModern(card) ? card : null;
    });
  }

  async function scoreCard(card, text, photo, pair, metadata) {
    const nameScore = typeof window.nameTextScore === "function" ? window.nameTextScore(card.name, text) : 0;
    const numberMatch = !!pair && normalizedId(card.localId) === normalizedId(pair.localId);
    const denomMatch = denominatorMatch(card, pair?.denominator);
    const exactFractionMatch = numberMatch && denomMatch;
    let visual = 0, symbol = 0, feedback = 0;
    if (photo && card.image && typeof window.visualSimilarity === "function") {
      visual = await window.visualSimilarity(photo, card.image + "/low.webp");
    }
    if (metadata?.symbolCrop && card.set?.symbol && typeof window.symbolSimilarity === "function") {
      symbol = await window.symbolSimilarity(metadata.symbolCrop, card.set.symbol);
    }
    if (photo && typeof window.savedFeedbackScore === "function") {
      feedback = await window.savedFeedbackScore(photo, card.id);
    }
    // Exact numerator + denominator is a ranking tier, not merely a small bonus.
    // Within each tier, visual/name evidence breaks ties between printings.
    const confidence = Math.min(1,
      (numberMatch ? 0.38 : 0) + (denomMatch ? 0.20 : 0) +
      visual * 0.30 + nameScore * 0.20 + (symbol > 0.62 ? 0.06 : 0) + feedback * 0.12);
    return { card, confidence, numberMatch, denomMatch, exactFractionMatch, symbol, feedback, visual, nameScore };
  }

  async function findPokemonMatchesV15(text, photo, metadata = {}) {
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
      try {
        briefs = await fetchBriefs("/cards?localId=" + encodeURIComponent("eq:" + ids.join("|")));
      } catch (error) {
        console.warn("v15 collector-number lookup failed", error);
      }
      briefs = briefs.filter(item => /^(swsh|sv|me)/i.test(String(item.id || "").split("-")[0]));
    }

    let full = briefs.length ? await fullCardsFromBriefs(briefs) : [];
    if (!full.length) {
      const queries = nameQueries(text);
      if (queries.length) {
        const lists = await Promise.all(queries.map(async query => {
          try { return await fetchBriefs("/cards?name=" + encodeURIComponent(query)); }
          catch (error) { console.warn("v15 name lookup failed", error); return []; }
        }));
        const byId = new Map();
        for (const list of lists) for (const item of list) if (item?.id && !byId.has(item.id)) byId.set(item.id, item);
        full = await fullCardsFromBriefs([...byId.values()].filter(item => /^(swsh|sv|me)/i.test(String(item.id || "").split("-")[0])));
      }
    }
    if (!full.length) return [];

    const ranked = await mapLimit(full, 6, card => scoreCard(card, String(text || ""), photo, pair, metadata));
    ranked.sort((a, b) => Number(b.exactFractionMatch) - Number(a.exactFractionMatch) ||
      Number(b.numberMatch) - Number(a.numberMatch) || b.confidence - a.confidence);

    if (typeof window.normalizeCard !== "function") return [];
    return ranked.slice(0, 10).map(item => ({
      ...window.normalizeCard(item.card, item.confidence, { numberMatch: item.numberMatch, symbolConfidence: item.symbol }),
      feedbackConfidence: item.feedback,
      collectorNumberMatch: item.numberMatch,
      denominatorMatch: item.denomMatch,
      exactFractionMatch: item.exactFractionMatch,
      visualConfidence: item.visual,
      nameConfidence: item.nameScore,
      printedCollectorNumber: pair?.printed || ""
    }));
  }

  window.findPokemonMatches = findPokemonMatchesV15;
  console.info("TCG Vault Pro v15 exact-fraction ranking patch loaded");
})();
