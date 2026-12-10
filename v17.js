/* TCG Vault Pro v17 — local CardCorpus set/language/number recognition.
   Add after app.js, v14.js and v16.js. Uses a separate IndexedDB database.
   Existing tcg-vault-android/cards data is not opened, migrated, or modified. */
(() => {
  "use strict";

  const ROOT = "https://pokemon.cardcorpus.com/v1";
  const DB_NAME = "tcg-vault-cardcorpus-v17";
  const DB_VERSION = 1;
  const CARD_STORE = "cards";
  const SET_STORE = "sets";
  const META_STORE = "meta";
  const CUTOFF = "2021-01-01";
  const oldFinder = window.findPokemonMatches;
  let dbPromise;
  let buildPromise;

  const clean = value => String(value || "").toUpperCase().normalize("NFKC");
  const normCode = value => clean(value).replace(/[^A-Z0-9]/g, "");
  const normNumber = value => {
    const s = clean(value).replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
    const m = s.match(/([A-Z]*)(\d{1,4})/);
    return m ? `${m[1]}${m[2].replace(/^0+(?=\d)/, "")}` : s.replace(/[^A-Z0-9]/g, "");
  };
  // Preserve both parts of a printed fraction for exact set + language + number
  // matching. Leading zeroes are retained because they are part of the print.
  const normPrintedNumber = value => clean(value)
    .replace(/[OQ]/g, "0").replace(/[IL|]/g, "1")
    .replace(/[.\\]/g, "/").replace(/\s+/g, "")
    .replace(/[^A-Z0-9/]/g, "");
  const normLang = value => {
    const v = clean(value).replace(/[^A-Z-]/g, "");
    const aliases = {
      EN:"en", ENG:"en", ENGLISH:"en", FR:"fr", FRE:"fr", FRENCH:"fr",
      DE:"de", GER:"de", GERMAN:"de", ES:"es", SPA:"es", SPANISH:"es",
      IT:"it", ITA:"it", ITALIAN:"it", PT:"pt", POR:"pt", PORTUGUESE:"pt",
      JA:"ja", JP:"ja", JAPANESE:"ja", KO:"ko", KOR:"ko", KOREAN:"ko",
      TH:"th", THAI:"th", ID:"id", IND:"id", INDONESIAN:"id",
      NL:"nl", DUTCH:"nl", PL:"pl", POLISH:"pl", RU:"ru", RUSSIAN:"ru",
      "ZH-HANS":"zh-Hans", "ZH-HANT":"zh-Hant", "ES-419":"es-419"
    };
    return aliases[v] || v.toLowerCase();
  };

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(CARD_STORE)) {
          const s = d.createObjectStore(CARD_STORE, { keyPath: "key" });
          s.createIndex("number", "numberKey", { unique: false });
          s.createIndex("setLanguageNumber", "exactKey", { unique: false });
          s.createIndex("setCode", "setCodeKey", { unique: false });
        }
        if (!d.objectStoreNames.contains(SET_STORE)) d.createObjectStore(SET_STORE, { keyPath: "id" });
        if (!d.objectStoreNames.contains(META_STORE)) d.createObjectStore(META_STORE, { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Could not open local catalog database"));
    });
    return dbPromise;
  }

  function transaction(storeNames, mode = "readonly") {
    return openDb().then(d => d.transaction(storeNames, mode));
  }
  function getMeta(key) {
    return transaction([META_STORE]).then(tx => new Promise((resolve, reject) => {
      const r = tx.objectStore(META_STORE).get(key);
      r.onsuccess = () => resolve(r.result?.value);
      r.onerror = () => reject(r.error);
    }));
  }
  function putMeta(key, value) {
    return transaction([META_STORE], "readwrite").then(tx => {
      tx.objectStore(META_STORE).put({ key, value });
      return new Promise((resolve, reject) => {
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
    });
  }
  async function getJson(path) {
    const response = await fetch(`${ROOT}/${path}`, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Catalog download failed (${response.status}): ${path}`);
    return response.json();
  }
  async function mapLimit(items, limit, fn) {
    const results = new Array(items.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const i = cursor++;
        if (i >= items.length) return;
        results[i] = await fn(items[i], i);
      }
    }));
    return results;
  }
  function releaseDate(row, set) {
    return String(row?.released?.date || set?.released?.date || "");
  }
  function cardKey(setId, cardId) { return `${setId}::${cardId}`; }
  function codeAliases(set) {
    const out = new Set();
    if (set?.code) out.add(normCode(set.code));
    if (set?.printedCode) {
      const printed = normCode(set.printedCode);
      if (printed) out.add(printed);
      const raw = String(set.printedCode).trim().split(/\s+/);
      if (raw.length > 1) out.add(normCode(raw.slice(0, -1).join(" ")));
    }
    return [...out].filter(Boolean);
  }
  function compactCard(row, set) {
    const numberPrinted = String(row?.number?.printed || row?.number?.short || "").trim();
    const numberShort = String(row?.number?.short || numberPrinted.split("/")[0] || "").trim();
    const aliases = codeAliases(set);
    return {
      key: cardKey(row.set, row.id),
      setId: row.set,
      cardId: row.id,
      name: row.name || row.englishName || "Unknown card",
      englishName: row.englishName || row.name || "",
      language: normLang(row.language || set.language),
      setLanguage: normLang(set.language),
      setName: set.name || set.englishName || "",
      setEnglishName: set.englishName || set.name || "",
      setCodeKey: aliases[0] || "",
      setCodeAliases: aliases,
      numberPrinted,
      numberShort,
      numberKey: normNumber(numberShort),
      printedNumberKey: normPrintedNumber(numberPrinted),
      exactKey: "",
      released: releaseDate(row, set),
      rarity: row.rarity || "",
      cardType: row.cardType || "",
      picture: row.picture?.front?.image || "",
      image: row.picture?.front?.image
        ? `https://img.cardcorpus.com/s1/480/${row.picture.front.image}.avif` : "",
      variants: [],
      variantDataLoaded: false
    };
  }
  function makeExactKey(card) {
    return `${card.setCodeKey}|${card.setLanguage}|${card.printedNumberKey}`;
  }
  function setStatus(message) {
    const el = document.getElementById("scanStatus");
    if (el) el.textContent = message;
    const pill = document.getElementById("connection");
    if (pill) pill.textContent = message.length > 34 ? "Local catalog" : message;
  }

  async function buildCatalog(force = false) {
    if (buildPromise) return buildPromise;
    buildPromise = (async () => {
      const d = await openDb();
      const previous = await getMeta("catalogVersion");
      if (!force && previous?.version === "cardcorpus-v1" && previous?.complete) return previous;
      if (!navigator.onLine) throw new Error("The local card catalog has not been downloaded yet. Connect to the internet for the first setup.");

      setStatus("Preparing Pokémon catalog…");
      const manifest = await getJson("index.json");
      const catalogs = Array.isArray(manifest.catalogs) ? manifest.catalogs : [];
      let totalStored = 0, processed = 0;
      const allSets = [];

      // Set lists are small. Download all language lists first so each card can
      // be joined to its printed code, language and set release date.
      const setLists = await mapLimit(catalogs, 4, async catalog => {
        const data = await getJson(`sets/${encodeURIComponent(catalog.id)}.json`);
        return { catalog, sets: Array.isArray(data.sets) ? data.sets : [] };
      });
      for (const item of setLists) {
        for (const set of item.sets) {
          if (String(set.released?.date || "") >= CUTOFF || String(set.released?.date || "").slice(0,4) >= "2021") {
            allSets.push({ ...set, catalogId: item.catalog.id });
          }
        }
      }

      const setMap = new Map();
      for (const set of allSets) {
        setMap.set(set.id, set);
        const tx = d.transaction([SET_STORE], "readwrite");
        tx.objectStore(SET_STORE).put({
          id: set.id, name: set.name, englishName: set.englishName,
          language: normLang(set.language), code: set.code || "",
          printedCode: set.printedCode || "", released: set.released?.date || "",
          cardCount: set.cardCount || 0, symbol: set.symbol || ""
        });
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
      }

      // Each language has one slim card list. Only modern cards are retained.
      await mapLimit(catalogs, 3, async catalog => {
        const data = await getJson(`cards/${encodeURIComponent(catalog.id)}.json`);
        const rows = Array.isArray(data.cards) ? data.cards : [];
        const keep = [];
        for (const row of rows) {
          const set = setMap.get(row.set);
          if (!set) continue;
          const date = releaseDate(row, set);
          if (!date || date < CUTOFF) continue;
          const card = compactCard(row, set);
          card.exactKey = makeExactKey(card);
          keep.push(card);
        }
        // Commit in bounded batches to avoid holding a huge transaction.
        for (let i = 0; i < keep.length; i += 500) {
          const tx = d.transaction([CARD_STORE], "readwrite");
          const store = tx.objectStore(CARD_STORE);
          for (const card of keep.slice(i, i + 500)) store.put(card);
          await new Promise((resolve, reject) => {
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
          });
        }
        totalStored += keep.length;
        processed++;
        setStatus(`Building local catalog… ${processed}/${catalogs.length} languages`);
      });

      const record = {
        version: "cardcorpus-v1", complete: true, builtAt: new Date().toISOString(),
        sourceVersion: manifest.version || "", cutoff: CUTOFF,
        catalogs: catalogs.length, sets: allSets.length, cards: totalStored
      };
      await putMeta("catalogVersion", record);
      setStatus(`Local catalog ready · ${totalStored.toLocaleString()} cards`);
      return record;
    })().catch(error => {
      buildPromise = null;
      throw error;
    }).finally(() => { buildPromise = null; });
    return buildPromise;
  }

  function parseFooter(metadata = {}) {
    const sources = [
      ...(Array.isArray(metadata.footerReads) ? metadata.footerReads : []),
      metadata.lowerText || ""
    ].map(x => typeof x === "string" ? x : String(x?.text || ""));
    const combined = sources.join("\n").toUpperCase();
    const fractionRe = /([A-Z0-9]{1,5})\s+([A-Z]{2,5})\s+([0-9OQIL|]{1,4})\s*[\/.\\|]\s*([0-9OQIL|]{1,4})/g;
    const candidates = [];
    let m;
    while ((m = fractionRe.exec(combined)) !== null) {
      const numerator = m[3].replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
      const denominator = m[4].replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
      if (!/^\d{1,4}$/.test(numerator) || !/^\d{1,4}$/.test(denominator)) continue;
      candidates.push({
        setCode: normCode(m[1]), language: normLang(m[2]),
        printedNumber: `${numerator}/${denominator}`,
        numberKey: normNumber(numerator),
        denominator: String(Number(denominator)),
        votes: 1
      });
    }
    // Also accept a set code/language pair separated from the fraction by
    // OCR line breaks or punctuation, but never invent either field.
    if (!candidates.length) {
      const loose = /([A-Z0-9]{1,5})\s+([A-Z]{2,5})[\s\S]{0,32}?([0-9OQIL|]{1,4})\s*[\/.\\|]\s*([0-9OQIL|]{1,4})/g;
      while ((m = loose.exec(combined)) !== null) {
        const n = m[3].replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
        const d = m[4].replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
        if (/^\d{1,4}$/.test(n) && /^\d{1,4}$/.test(d)) candidates.push({
          setCode: normCode(m[1]), language: normLang(m[2]),
          printedNumber: `${n}/${d}`, numberKey: normNumber(n),
          denominator: String(Number(d)), votes: 1
        });
      }
    }
    const counts = new Map();
    for (const c of candidates) {
      const k = `${c.setCode}|${c.language}|${c.numberKey}|${c.denominator}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    candidates.sort((a, b) =>
      (counts.get(`${b.setCode}|${b.language}|${b.numberKey}|${b.denominator}`) || 0) -
      (counts.get(`${a.setCode}|${a.language}|${a.numberKey}|${a.denominator}`) || 0));
    if (candidates[0]) candidates[0].votes = counts.get(
      `${candidates[0].setCode}|${candidates[0].language}|${candidates[0].numberKey}|${candidates[0].denominator}`
    ) || 1;
    return candidates[0] || null;
  }

  async function readAll(storeName, indexName, query, limit = 40) {
    const tx = await transaction([storeName]);
    return new Promise((resolve, reject) => {
      const store = tx.objectStore(storeName);
      const source = indexName ? store.index(indexName) : store;
      const req = source.getAll(query, limit);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
  async function findExact(parsed) {
    if (!parsed?.setCode || !parsed?.language || !parsed?.numberKey) return [];
    const all = await readAll(CARD_STORE, "setLanguageNumber",
      IDBKeyRange.only(`${parsed.setCode}|${parsed.language}|${normPrintedNumber(parsed.printedNumber)}`), 40);
    // Alias matching: a printedCode may include the language token as well as
    // the set code. Match normalized aliases without assuming the set id.
    if (all.length) return all;
    const byNumber = await readAll(CARD_STORE, "number", IDBKeyRange.only(parsed.numberKey), 500);
    return byNumber.filter(c => c.setLanguage === parsed.language &&
      c.setCodeAliases.includes(parsed.setCode));
  }
  async function findNumberOnly(parsed) {
    if (!parsed?.numberKey) return [];
    return readAll(CARD_STORE, "number", IDBKeyRange.only(parsed.numberKey), 500);
  }
  async function enrichVariants(card) {
    if (card.variantDataLoaded || !navigator.onLine) return card;
    try {
      const data = await getJson(`sets/${card.setId}.json`);
      const full = (data.cards || []).find(c => String(c.id) === String(card.cardId));
      if (full) {
        card.variants = (full.variants || []).map(v => ({
          id: v.id, name: v.name, role: v.role, finish: v.finish || "",
          material: v.material || "", edition: v.edition || "",
          stamp: v.stamp || ""
        }));
        card.differsInSet = full.differsInSet || {};
      }
      card.variantDataLoaded = true;
      const tx = await transaction([CARD_STORE], "readwrite");
      tx.objectStore(CARD_STORE).put(card);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
    } catch (e) { console.warn("Could not enrich local variant details", e); }
    return card;
  }
  async function scoreLocal(card, text, photo, exact) {
    let nameScore = 0, visual = 0, feedback = 0;
    if (typeof window.nameTextScore === "function") nameScore = window.nameTextScore(card.name, text);
    if (photo && card.image && typeof window.visualSimilarity === "function") {
      try { visual = await window.visualSimilarity(photo, card.image); } catch {}
    }
    if (photo && typeof window.savedFeedbackScore === "function") {
      try { feedback = await window.savedFeedbackScore(photo, `${card.setId}-${card.cardId}`); } catch {}
    }
    const score = Math.min(1, (exact ? 0.68 : 0.12) + visual * 0.20 + nameScore * 0.08 + feedback * 0.04);
    return { card, score, visual, nameScore, feedback, exact };
  }
  function toLegacyShape(item, scored) {
    const c = item.card;
    const raw = {
      id: `${c.setId}-${c.cardId}`,
      name: c.name,
      localId: c.numberShort,
      number: c.numberPrinted,
      image: c.image,
      rarity: c.rarity,
      set: {
        id: c.setId,
        name: c.setName,
        releaseDate: c.released,
        cardCount: { total: Number(c.numberPrinted.split("/")[1]) || 0 }
      },
      language: c.language,
      variants: c.variants || [],
      catalogSource: "CardCorpus",
      setCode: c.setCodeAliases?.[0] || "",
      printedCollectorNumber: c.numberPrinted
    };
    const normalizer = window.normalizeCard;
    const base = typeof normalizer === "function"
      ? normalizer(raw, scored.score, { numberMatch: true, symbolConfidence: 0 })
      : raw;
    return {
      ...base,
      name: c.name,
      collectorNumberMatch: true,
      exactSetLanguageNumberMatch: scored.exact,
      visualConfidence: scored.visual,
      nameConfidence: scored.nameScore,
      feedbackConfidence: scored.feedback,
      printedCollectorNumber: c.numberPrinted,
      catalogSetCode: c.setCodeAliases?.[0] || "",
      catalogLanguage: c.language,
      catalogSetName: c.setName,
      catalogVariants: c.variants || [],
      catalogVariantDetailsLoaded: !!c.variantDataLoaded,
      recognitionSource: "CardCorpus local catalog"
    };
  }

  async function findPokemonMatchesV17(text, photo, metadata = {}) {
    try {
      let status = await getMeta("catalogVersion");
      if (!status?.complete) {
        status = await buildCatalog();
      }
      const parsed = parseFooter(metadata);
      if (parsed) {
        metadata.setCodeRead = parsed.setCode;
        metadata.languageRead = parsed.language;
        metadata.collectorNumberPrinted = parsed.printedNumber;
        metadata.collectorNumber = parsed.numberKey;
        metadata.collectorNumberPair = {
          localId: parsed.numberKey, printed: parsed.printedNumber,
          denominator: Number(parsed.denominator), votes: parsed.votes
        };
      }
      let hits = parsed ? await findExact(parsed) : [];
      let exact = hits.length > 0;
      if (!hits.length && parsed) hits = await findNumberOnly(parsed);
      if (!hits.length && metadata.collectorNumberPair) {
        hits = await findNumberOnly({
          numberKey: normNumber(metadata.collectorNumberPair.localId)
        });
      }
      if (!hits.length) {
        // Keep the existing v16 name/number search as a fallback when footer
        // OCR is incomplete or the catalog has no corresponding record.
        if (typeof oldFinder === "function") return await oldFinder(text, photo, metadata);
        return [];
      }
      hits = hits.slice(0, 60);
      const enriched = exact && hits.length <= 8
        ? await Promise.all(hits.map(enrichVariants)) : hits;
      const ranked = await mapLimit(enriched, 5, c => scoreLocal(c, text, photo, exact));
      ranked.sort((a, b) => b.score - a.score);
      return ranked.slice(0, 12).map(toLegacyShape);
    } catch (error) {
      console.warn("v17 local catalog recognition failed; using previous recognizer", error);
      setStatus(navigator.onLine ? "Catalog fallback · online lookup" : "Catalog unavailable · manual confirmation");
      if (typeof oldFinder === "function") return oldFinder(text, photo, metadata);
      return [];
    }
  }

  window.findPokemonMatches = findPokemonMatchesV17;
  window.TCGVaultLocalCatalog = {
    build: () => buildCatalog(true),
    status: async () => ({
      ...(await getMeta("catalogVersion") || { complete: false }),
      database: DB_NAME, cutoff: CUTOFF
    }),
    parseFooter,
    lookup: async (setCode, language, printedNumber) => {
      const p = {
        setCode: normCode(setCode), language: normLang(language),
        printedNumber: String(printedNumber || ""),
        numberKey: normNumber(String(printedNumber || "").split("/")[0])
      };
      const hits = await findExact(p);
      return Promise.all(hits.map(enrichVariants));
    }
  };

  // Report local/online status without touching collection data.
  getMeta("catalogVersion").then(s => {
    if (s?.complete) setStatus(`Local catalog ready · ${Number(s.cards || 0).toLocaleString()} cards`);
    else setStatus(navigator.onLine ? "Local catalog setup needed" : "Offline · catalog not downloaded");
  }).catch(() => {});
  console.info("TCG Vault Pro v17 local catalog recognition patch loaded");
})();
