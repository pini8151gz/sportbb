import { createFileRoute } from "@tanstack/react-router";
import { blobConfigured, blobGetJson, blobPutJson } from "@/lib/analytics-blob";

const LIST =
  "https://syndication.twitter.com/srv/timeline-list/list-id/2077441250601672902?dnt=true&showHeader=false&theme=dark&lang=he";
type Item = {
  id: string;
  name: string;
  handle: string;
  avatar: string;
  text: string;
  photo: string;
  time: number;
  href: string;
};
type HeCacheEntry = { he: string; src: string; ts: number };
type HeCache = Record<string, HeCacheEntry>;

const SNAPSHOT = "analytics/x-list.json";
const HE_CACHE_PATH = "x-list-he-cache.json";
const HE_CACHE_MAX = 500;
const GEMINI_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"] as const;
const GEMINI_SYSTEM_INSTRUCTION = [
  "You are a senior Israeli sports journalist writing for Sport5, ONE, and Walla Sport.",
  "Translate each sports news update from the input JSON object into natural, idiomatic Israeli sports-journalism Hebrew.",
  "Rules:",
  "- NEVER translate literally word-for-word; write crisp, natural, engaging Hebrew as a native Israeli sports editor would.",
  "- Use accurate masculine/feminine Hebrew grammar for players, coaches, and clubs (e.g. male coaches/players take masculine verbs).",
  "- Keep every fact, score, number, player name, and club name 100% accurate. Never invent or omit facts.",
  "- Keep relevant emojis naturally placed.",
  "- Do not add prefixes, notes, or explanations.",
  "- Return ONLY a valid JSON object mapping each exact input tweet id to its Hebrew translation string.",
].join("\n");

let cache: { at: number; items: Item[] } | null = null;
let heMemCache: HeCache | null = null;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    })
    .replace(/&#(d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return "";
      }
    })
    .replace(/&amp;/g, "&");
}

function sanitizeText(raw: string): string {
  let text = decodeEntities(raw);
  // Decode once more in case of double-encoded entities like &amp;quot;
  if (/&(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/i.test(text)) {
    text = decodeEntities(text);
  }
  text = text.replace(/^RT\s+@[A-Za-z0-9_]+:\s*/i, "");
  text = text.replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi, "");
  return text.replace(/\s+/g, " ").trim();
}

function cleanText(tw: Record<string, unknown>): string {
  let text = String(tw.full_text || tw.text || "");
  const ents = (tw.entities || {}) as {
    media?: { url?: string }[];
    urls?: { url?: string; expanded_url?: string }[];
  };
  const drop = new Set((ents.media || []).map((m) => m.url).filter(Boolean) as string[]);
  for (const u of ents.urls || []) if (u.url && drop.has(u.url)) text = text.split(u.url).join("");
  return sanitizeText(text);
}

function isPrimarilyHebrew(text: string): boolean {
  const he = (text.match(/[\u0590-\u05FF]/g) || []).length;
  const nonHeLetters = (text.match(/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF]/g) || []).length;
  if (nonHeLetters === 0) return true;
  return he >= 4 && he >= nonHeLetters;
}

function trimHeCache(map: HeCache): HeCache {
  const entries = Object.entries(map);
  if (entries.length <= HE_CACHE_MAX) return map;
  entries.sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
  return Object.fromEntries(entries.slice(0, HE_CACHE_MAX));
}

async function readHeCacheFromBlob(): Promise<HeCache> {
  if (!blobConfigured()) return {};
  try {
    const raw = await blobGetJson<HeCache>(HE_CACHE_PATH);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

async function writeHeCacheToBlob(map: HeCache): Promise<void> {
  if (!blobConfigured()) return;
  try {
    await blobPutJson(HE_CACHE_PATH, trimHeCache(map));
  } catch {
    /* לא קריטי */
  }
}

async function callGeminiBatch(payload: Record<string, string>): Promise<Record<string, string> | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const body = JSON.stringify({
    system_instruction: { parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }] },
    contents: [{ parts: [{ text: JSON.stringify(payload) }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.3,
    },
  });

  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) {
        if (res.status === 429 || res.status === 503 || res.status === 404 || res.status >= 500) {
          continue;
        }
        return null;
      }
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;
      const cleanedJson = rawText.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
      const parsed = JSON.parse(cleanedJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string") {
            const clean = sanitizeText(v);
            if (clean) out[k] = clean;
          }
        }
        if (Object.keys(out).length > 0) return out;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function translateItems(rawItems: Item[]): Promise<Item[]> {
  if (!rawItems.length) return rawItems;

  const cleanedItems = rawItems.map((it) => ({
    ...it,
    text: sanitizeText(it.text),
  }));

  const needCheck = cleanedItems.filter((it) => it.id && it.text && !isPrimarilyHebrew(it.text));
  if (!needCheck.length) return cleanedItems;

  if (!heMemCache) {
    heMemCache = await readHeCacheFromBlob();
  }

  const isHit = (it: Item, map: HeCache) => {
    const entry = map[it.id];
    return Boolean(entry && entry.he && entry.src === it.text);
  };

  let missing = needCheck.filter((it) => !isHit(it, heMemCache!));

  // If something is missing from in-memory cache, refresh from Blob once in case another instance already translated it.
  if (missing.length && blobConfigured()) {
    const freshBlob = await readHeCacheFromBlob();
    if (Object.keys(freshBlob).length) {
      heMemCache = trimHeCache({ ...heMemCache, ...freshBlob });
      missing = needCheck.filter((it) => !isHit(it, heMemCache!));
    }
  }

  if (missing.length) {
    const batchPayload: Record<string, string> = {};
    for (const it of missing) batchPayload[it.id] = it.text;
    const translated = await callGeminiBatch(batchPayload);
    if (translated) {
      const now = Date.now();
      let added = 0;
      for (const it of missing) {
        const he = translated[it.id];
        if (he && /[\u0590-\u05FF]/.test(he)) {
          heMemCache[it.id] = { he, src: it.text, ts: now };
          added++;
        }
      }
      if (added > 0) {
        heMemCache = trimHeCache(heMemCache);
        await writeHeCacheToBlob(heMemCache);
      }
    }
  }

  return cleanedItems.map((it) => {
    const entry = heMemCache?.[it.id];
    if (entry && entry.he && entry.src === it.text) {
      return { ...it, text: entry.he };
    }
    return it;
  });
}

/** גיבוי אחרון שנשמר ב-Blob, כדי שגם מופע שרת חדש יחזיר עדכונים אמיתיים כש-X לא זמין. */
async function readSnapshot(): Promise<Item[]> {
  if (!blobConfigured()) return [];
  try {
    const items = await blobGetJson<Item[]>(SNAPSHOT);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

async function writeSnapshot(items: Item[]) {
  if (!blobConfigured()) return;
  try {
    await blobPutJson(SNAPSHOT, items);
  } catch {
    /* לא קריטי */
  }
}

async function pull(): Promise<Item[]> {
  const res = await fetch(LIST, { headers: { "user-agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error("x");
  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/);
  if (!m) return [];
  const data = JSON.parse(m[1]);
  const entries = data?.props?.pageProps?.timeline?.entries || [];
  const out: Item[] = [];
  for (const e of entries) {
    const tw = e?.content?.tweet;
    if (!tw) continue;
    const user = tw.user || {};
    const media = (tw.entities && tw.entities.media && tw.entities.media[0]) || null;
    const photo = media && media.media_url_https ? String(media.media_url_https) + "?name=small" : "";
    const id = String(tw.id_str || tw.conversation_id_str || "");
    const handle = String(user.screen_name || "");
    out.push({
      id,
      name: String(user.name || handle),
      handle,
      avatar: String(user.profile_image_url_https || ""),
      text: cleanText(tw),
      photo,
      time: new Date(tw.created_at).getTime() || 0,
      href: "https://x.com" + String(tw.permalink || "/" + handle + "/status/" + id),
    });
    if (out.length >= 16) break;
  }
  return out;
}

export const Route = createFileRoute("/api/x-list")({
  server: {
    handlers: {
      GET: async () => {
        const headers = { "cache-control": "public, max-age=20, stale-while-revalidate=90" };
        const now = Date.now();
        if (cache && now - cache.at < 40_000) return Response.json(cache.items, { headers });
        // v179/v180: אף פעם לא 502. אם X נכשל — מחזירים את המטמון או את הגיבוי האחרון מ-Blob, ואם אין — מערך ריק עם 200.
        let items: Item[] = [];
        try {
          items = await pull();
        } catch {
          items = [];
        }
        if (items.length) {
          const translated = await translateItems(items);
          cache = { at: now, items: translated };
          await writeSnapshot(translated);
          return Response.json(translated, { headers });
        }
        if (cache?.items?.length) return Response.json(cache.items, { headers });
        const snap = await readSnapshot();
        if (snap.length) {
          const translatedSnap = await translateItems(snap);
          cache = { at: now - 20_000, items: translatedSnap };
          return Response.json(translatedSnap, { headers });
        }
        return Response.json([], { headers });
      },
    },
  },
});
