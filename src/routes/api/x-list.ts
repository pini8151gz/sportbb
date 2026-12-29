import { createFileRoute } from "@tanstack/react-router";
import { blobConfigured, blobGetJson, blobList, blobPutJsonThrottled, blobSuspended } from "@/lib/analytics-blob";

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
  likes?: number;
  rts?: number;
  views?: number;
  media?: "photo" | "video" | "gif" | "";
  mediaCount?: number;
  metaAt?: number;
};
type ArchiveItem = Item & {
  src: string;
  full?: boolean;
  checkedAt?: number;
};
type HeCacheEntry = { he: string; src: string; ts: number };
type HeCache = Record<string, HeCacheEntry>;
type FullCacheEntry = { text: string; ts: number; complete: boolean };
type FullCache = Record<string, FullCacheEntry>;
type ArchiveMeta = { months: string[]; updatedAt: number; count: number };

const SNAPSHOT = "analytics/x-list.json";
const HE_CACHE_PATH = "x-list-he-cache.json";
const FULL_CACHE_PATH = "x-list-fulltext-cache.json";
const ARCHIVE_META = "x-updates-archive/meta.json";
const HE_CACHE_MAX = 4000;
const FULL_CACHE_MAX = 4000;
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
let fullMemCache: FullCache | null = null;
let archiveMem: { at: number; items: ArchiveItem[] } | null = null;
// v191: הארכיון נשמר בזיכרון המופע 5 דקות (במקום 15 שניות), כדי לצמצם list וקריאות ל-Blob.
const ARCHIVE_MEM_TTL_MS = 5 * 60_000;
let refreshInflight: Promise<ArchiveItem[]> | null = null;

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
    .replace(/&#(\d+);/g, (_, n) => {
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
  if (/&(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/i.test(text)) {
    text = decodeEntities(text);
  }
  text = text.replace(/^RT\s+@[A-Za-z0-9_]+:\s*/i, "");
  text = text.replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi, "");
  text = text.replace(/https?:\/\/\S+/gi, "");
  text = text.replace(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/\S+\/(?:photo|video)\/\d+\S*/gi, "");
  text = text.replace(/https?:\/\/pic\.(?:x|twitter)\.com\/\S+/gi, "");
  return text.replace(/\s+/g, " ").trim();
}

function mediaUrls(tw: Record<string, unknown>): Set<string> {
  const ents = (tw.entities || {}) as { media?: { url?: string }[] };
  const ext = (tw.extended_entities || {}) as { media?: { url?: string }[] };
  const drop = new Set<string>();
  for (const m of ents.media || []) if (m.url) drop.add(m.url);
  for (const m of ext.media || []) if (m.url) drop.add(m.url);
  return drop;
}

function cleanText(tw: Record<string, unknown>): string {
  let text = String(tw.full_text || tw.text || "");
  const drop = mediaUrls(tw);
  for (const url of drop) text = text.split(url).join("");
  return sanitizeText(text);
}

function noteTweetText(tw: Record<string, unknown>): string {
  const note = tw.note_tweet as { text?: string; note_tweet_results?: { result?: { text?: string } } } | undefined;
  if (!note || typeof note !== "object") return "";
  const direct = typeof note.text === "string" ? note.text : "";
  const nested = note.note_tweet_results?.result?.text;
  return sanitizeText(direct || (typeof nested === "string" ? nested : ""));
}

function isPrimarilyHebrew(text: string): boolean {
  const he = (text.match(/[\u0590-\u05FF]/g) || []).length;
  const nonHeLetters = (text.match(/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF]/g) || []).length;
  if (nonHeLetters === 0) return true;
  return he >= 4 && he >= nonHeLetters;
}

function trimByTs<T extends { ts?: number }>(map: Record<string, T>, max: number): Record<string, T> {
  const entries = Object.entries(map);
  if (entries.length <= max) return map;
  entries.sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
  return Object.fromEntries(entries.slice(0, max));
}

function trimHeCache(map: HeCache): HeCache {
  return trimByTs(map, HE_CACHE_MAX) as HeCache;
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
    await blobPutJsonThrottled(HE_CACHE_PATH, trimHeCache(map));
  } catch {
    /* לא קריטי */
  }
}

async function readFullCache(): Promise<FullCache> {
  if (fullMemCache) return fullMemCache;
  if (!blobConfigured()) {
    fullMemCache = {};
    return fullMemCache;
  }
  try {
    const raw = await blobGetJson<FullCache>(FULL_CACHE_PATH);
    fullMemCache = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    fullMemCache = {};
  }
  return fullMemCache;
}

async function writeFullCache(map: FullCache): Promise<void> {
  fullMemCache = trimByTs(map, FULL_CACHE_MAX) as FullCache;
  if (!blobConfigured()) return;
  try {
    await blobPutJsonThrottled(FULL_CACHE_PATH, fullMemCache);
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
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey);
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
      const cleanedJson = rawText.replace(/^\s*\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`\s*$/, "").trim();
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

  if (missing.length && blobConfigured()) {
    const freshBlob = await readHeCacheFromBlob();
    if (Object.keys(freshBlob).length) {
      heMemCache = trimHeCache({ ...heMemCache, ...freshBlob });
      missing = needCheck.filter((it) => !isHit(it, heMemCache!));
    }
  }

  if (missing.length) {
    const translated: Record<string, string> = {};
    for (let i = 0; i < missing.length; i += 12) {
      const chunk = missing.slice(i, i + 12);
      const batchPayload: Record<string, string> = {};
      for (const it of chunk) batchPayload[it.id] = it.text;
      const part = await callGeminiBatch(batchPayload);
      if (part) Object.assign(translated, part);
    }
    if (Object.keys(translated).length) {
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
    await blobPutJsonThrottled(SNAPSHOT, items);
  } catch {
    /* לא קריטי */
  }
}

function israelMonth(ts: number): string {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts || Date.now()));
  return ymd.slice(0, 7);
}

function shardPath(month: string): string {
  return "x-updates-archive/" + month + ".json";
}

function cmpIdDesc(a: string, b: string): number {
  try {
    const d = BigInt(b || "0") - BigInt(a || "0");
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  } catch {
    return b.localeCompare(a);
  }
}

function sortNewest(items: ArchiveItem[]): ArchiveItem[] {
  return items.slice().sort((a, b) => (b.time || 0) - (a.time || 0) || cmpIdDesc(a.id, b.id));
}

function publicItem(it: ArchiveItem): Item {
  return {
    id: it.id,
    name: it.name,
    handle: it.handle,
    avatar: it.avatar,
    text: it.text,
    photo: it.photo,
    time: it.time,
    href: it.href,
    likes: it.likes,
    rts: it.rts,
    views: it.views,
    media: it.media,
    mediaCount: it.mediaCount,
  };
}

async function readMeta(): Promise<ArchiveMeta> {
  if (!blobConfigured()) return { months: [], updatedAt: 0, count: 0 };
  try {
    const meta = await blobGetJson<ArchiveMeta>(ARCHIVE_META);
    if (meta && Array.isArray(meta.months)) return meta;
  } catch {
    /* ignore */
  }
  return { months: [], updatedAt: 0, count: 0 };
}

async function readShard(month: string): Promise<ArchiveItem[]> {
  if (!blobConfigured()) return [];
  try {
    const data = await blobGetJson<{ items?: ArchiveItem[] } | ArchiveItem[]>(shardPath(month));
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.items)) return data.items;
  } catch {
    /* ignore */
  }
  return [];
}

/**
 * v183: קריאה מהירה של הארכיון — list אחד לפי prefix מחזיר את כתובות כל הקבצים,
 * ואז קוראים את ה-meta ואת כל ה-shards במקביל ישירות לפי URL (בלי head נפרד לכל קובץ).
 * אם ה-list נכשל או חסר קובץ, נופלים חזרה לקריאה הרגילה.
 */
async function loadArchiveFast(): Promise<ArchiveItem[] | null> {
  if (!blobConfigured()) return null;
  try {
    // list אחד נותן את כתובות כל קבצי הארכיון; קוראים את כל ה-shards במקביל ישירות לפי URL,
    // בלי לקרוא את ה-meta ובלי head נפרד לכל קובץ.
    const blobs = await blobList("x-updates-archive/");
    const shards = blobs.filter((b) => b.pathname !== ARCHIVE_META && /x-updates-archive\/\d{4}-\d{2}\.json$/.test(b.pathname));
    if (!shards.length) return null;
    const chunks = await Promise.all(
      shards.map(async (b) => {
        const data = await blobGetJson<{ items?: ArchiveItem[] } | ArchiveItem[]>(b.url);
        if (Array.isArray(data)) return data;
        if (data && Array.isArray(data.items)) return data.items;
        return [] as ArchiveItem[];
      }),
    );
    const items = dedupeArchive(chunks);
    return items.length ? items : null;
  } catch {
    return null;
  }
}

function dedupeArchive(chunks: ArchiveItem[][]): ArchiveItem[] {
  const byId = new Map<string, ArchiveItem>();
  for (const chunk of chunks) {
    for (const it of chunk) {
      if (!it || !it.id) continue;
      const prev = byId.get(it.id);
      if (!prev || (it.src || "").length >= (prev.src || "").length) byId.set(it.id, it);
    }
  }
  return sortNewest([...byId.values()]);
}

async function loadArchive(force = false, fast = false): Promise<ArchiveItem[]> {
  if (!force && archiveMem && Date.now() - archiveMem.at < ARCHIVE_MEM_TTL_MS) return archiveMem.items;
  // v191: כשהחנות חסומה אין טעם לקרוא ממנה; מגישים את מה שיש בזיכרון (או ריק, ואז נופלים לרשימה החיה).
  if (blobSuspended()) return archiveMem?.items || [];
  if (fast) {
    const quick = await loadArchiveFast();
    if (quick) {
      archiveMem = { at: Date.now(), items: quick };
      return quick;
    }
  }
  const meta = await readMeta();
  const months = [...new Set(meta.months)].sort();
  const chunks = await Promise.all(months.map((m) => readShard(m)));
  const items = dedupeArchive(chunks);
  archiveMem = { at: Date.now(), items };
  return items;
}

function preferItem(prev: ArchiveItem | undefined, next: ArchiveItem): ArchiveItem {
  if (!prev) return next;
  const prevLen = (prev.src || prev.text || "").length;
  const nextLen = (next.src || next.text || "").length;
  if (nextLen > prevLen + 2) {
    return {
      ...prev,
      ...next,
      full: next.full || prev.full,
      photo: next.photo || prev.photo,
      avatar: next.avatar || prev.avatar,
    };
  }
  if (prevLen > nextLen + 2) {
    return {
      ...next,
      ...prev,
      photo: prev.photo || next.photo,
      avatar: prev.avatar || next.avatar,
      name: prev.name || next.name,
      handle: prev.handle || next.handle,
    };
  }
  const prevTranslated = prev.src && prev.text && prev.text !== prev.src;
  const nextTranslated = next.src && next.text && next.text !== next.src;
  const text = nextTranslated || !prevTranslated ? next.text || prev.text : prev.text;
  return {
    ...prev,
    ...next,
    text,
    src: next.src || prev.src,
    full: Boolean(prev.full || next.full),
    photo: next.photo || prev.photo,
    avatar: next.avatar || prev.avatar,
  };
}

async function mergeArchive(incoming: ArchiveItem[]): Promise<ArchiveItem[]> {
  const current = await loadArchive(true);
  const byId = new Map<string, ArchiveItem>();
  for (const it of current) if (it?.id) byId.set(it.id, it);
  let changed = false;
  for (const it of incoming) {
    if (!it?.id) continue;
    const prev = byId.get(it.id);
    const merged = preferItem(prev, it);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(merged)) changed = true;
    byId.set(it.id, merged);
  }
  const all = sortNewest([...byId.values()]);
  if (!changed && current.length) {
    archiveMem = { at: Date.now(), items: all };
    return all;
  }
  if (!blobConfigured()) {
    archiveMem = { at: Date.now(), items: all };
    return all;
  }
  const groups = new Map<string, ArchiveItem[]>();
  for (const it of all) {
    const month = israelMonth(it.time || Date.now());
    const list = groups.get(month) || [];
    list.push(it);
    groups.set(month, list);
  }
  const touched = new Set<string>();
  for (const it of incoming) touched.add(israelMonth(it.time || Date.now()));
  for (const month of touched) {
    const list = groups.get(month) || [];
    try {
      await blobPutJsonThrottled(shardPath(month), { items: sortNewest(list) });
    } catch {
      /* לא קריטי */
    }
  }
  const meta = await readMeta();
  const months = [...new Set([...(meta.months || []), ...groups.keys()])].sort();
  try {
    await blobPutJsonThrottled(ARCHIVE_META, { months, updatedAt: Date.now(), count: all.length } satisfies ArchiveMeta);
  } catch {
    /* לא קריטי */
  }
  archiveMem = { at: Date.now(), items: all };
  return all;
}

type Pulled = ArchiveItem & { sourceId: string; suspect: boolean };

function photoOf(tw: Record<string, unknown> | null | undefined): string {
  if (!tw) return "";
  const ents = (tw.entities || {}) as { media?: { media_url_https?: string }[] };
  const ext = (tw.extended_entities || {}) as { media?: { media_url_https?: string }[] };
  const media = (ext.media && ext.media[0]) || (ents.media && ents.media[0]) || null;
  return media && media.media_url_https ? String(media.media_url_https) + "?name=small" : "";
}

type TwMedia = { type?: string; media_url_https?: string };
function mediaListOf(tw: Record<string, unknown> | null | undefined): TwMedia[] {
  if (!tw) return [];
  const ext = (tw.extended_entities || {}) as { media?: TwMedia[] };
  const ents = (tw.entities || {}) as { media?: TwMedia[] };
  if (Array.isArray(ext.media) && ext.media.length) return ext.media;
  return Array.isArray(ents.media) ? ents.media : [];
}
function mediaKindOf(list: TwMedia[], photo: string): "photo" | "video" | "gif" | "" {
  const t = list[0]?.type;
  if (t === "video" || t === "animated_gif" || t === "photo") return t === "animated_gif" ? "gif" : t;
  if (/video_thumb|tweet_video_thumb/.test(photo || "")) return "video";
  return photo ? "photo" : "";
}
function numOrUndef(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function looksTruncated(tw: Record<string, unknown>, cleaned: string): boolean {
  const raw = String(tw.full_text || tw.text || "").trim();
  if (/[…]|\.\.\.$/.test(raw)) return true;
  const dtr = tw.display_text_range;
  if (Array.isArray(dtr) && Number(dtr[1]) >= 270) return true;
  if (raw.length >= 250 || cleaned.length >= 240) return true;
  return false;
}

async function fetchTimelineHtml(): Promise<string> {
  // v191: סינדיקציית X מחזירה 429 לבקשות עם user-agent "Mozilla/5.0" בלבד; עם UA מלא של דפדפן היא מחזירה 200.
  const headers = {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
  };
  let status = 0;
  try {
    const res = await fetch(LIST, { headers, signal: AbortSignal.timeout(8000) });
    status = res.status;
    if (res.ok) {
      const html = await res.text();
      if (html.includes("__NEXT_DATA__")) return html;
    }
  } catch {
    status = status || 0;
  }
  try {
    // v191: ניסיון ישיר נוסף לפני הפרוקסי (allorigins נכשל כרגע עם 500).
    const again = await fetch(LIST, { headers, signal: AbortSignal.timeout(8000) });
    if (again.ok) {
      const html = await again.text();
      if (html.includes("__NEXT_DATA__")) return html;
    }
    status = again.status || status;
  } catch {
    /* ממשיכים לפרוקסי */
  }
  // גיבוי כשסינדיקציית X מחזירה 429 מכתובת השרת
  const proxy = "https://api.allorigins.win/raw?url=" + encodeURIComponent(LIST);
  const res2 = await fetch(proxy, { headers, signal: AbortSignal.timeout(16000) });
  if (!res2.ok) throw new Error("x status " + status + "/" + res2.status);
  const html2 = await res2.text();
  if (!html2.includes("__NEXT_DATA__")) throw new Error("x status " + status + "/proxy-empty");
  return html2;
}

async function pull(): Promise<Pulled[]> {
  const html = await fetchTimelineHtml();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/);
  if (!m) return [];
  const data = JSON.parse(m[1]);
  const entries = data?.props?.pageProps?.timeline?.entries || [];
  const out: Pulled[] = [];
  for (const e of entries) {
    const tw = e?.content?.tweet;
    if (!tw) continue;
    const user = tw.user || {};
    const rt = tw.retweeted_status && typeof tw.retweeted_status === "object" ? (tw.retweeted_status as Record<string, unknown>) : null;
    const srcTw = rt || (tw as Record<string, unknown>);
    const note = noteTweetText(srcTw) || noteTweetText(tw as Record<string, unknown>);
    const base = note || cleanText(srcTw);
    const id = String(tw.id_str || tw.conversation_id_str || "");
    const handle = String(user.screen_name || "");
    const sourceId = String((srcTw.id_str as string) || id);
    const photo = photoOf(tw as Record<string, unknown>) || photoOf(srcTw);
    const mediaList = mediaListOf(srcTw).length ? mediaListOf(srcTw) : mediaListOf(tw as Record<string, unknown>);
    const stats = srcTw as Record<string, unknown>;
    out.push({
      likes: numOrUndef(stats.favorite_count),
      rts: numOrUndef(stats.retweet_count),
      media: mediaKindOf(mediaList, photo),
      mediaCount: mediaList.length || (photo ? 1 : 0),
      id,
      sourceId,
      name: String(user.name || handle),
      handle,
      avatar: String(user.profile_image_url_https || ""),
      text: base,
      src: base,
      photo,
      time: new Date(tw.created_at).getTime() || 0,
      href: "https://x.com" + String(tw.permalink || "/" + handle + "/status/" + id),
      full: Boolean(note),
      suspect: !note && (looksTruncated(srcTw, base) || Boolean(rt && /[…]|\.\.\.$/.test(String(tw.full_text || tw.text || "").trim()))),
    });
  }
  return out;
}

async function fetchFxFullText(sourceId: string): Promise<string | null> {
  try {
    const res = await fetch("https://api.fxtwitter.com/status/" + encodeURIComponent(sourceId), {
      headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tweet?: { text?: string } };
    const text = data?.tweet?.text;
    if (!text || typeof text !== "string") return null;
    return sanitizeText(text);
  } catch {
    return null;
  }
}

async function expandFullTexts(items: Pulled[], archive: ArchiveItem[]): Promise<Pulled[]> {
  const archived = new Map(archive.map((it) => [it.id, it]));
  const cacheFull = await readFullCache();
  let cacheDirty = false;
  const jobs: Pulled[] = [];

  for (const it of items) {
    const prev = archived.get(it.id);
    if (prev?.src && prev.src.length > (it.src || "").length + 2) {
      it.src = prev.src;
      it.text = prev.src;
      it.full = true;
      it.suspect = false;
      continue;
    }
    const cached = cacheFull[it.sourceId];
    if (cached?.text && cached.text.length > (it.src || "").length + 2) {
      it.src = cached.text;
      it.text = cached.text;
      it.full = true;
      it.suspect = false;
      continue;
    }
    if (cached?.complete && cached.text) {
      if (cached.text.length >= (it.src || "").length) {
        it.src = cached.text;
        it.text = cached.text;
      }
      it.full = true;
      it.suspect = false;
      continue;
    }
    if (prev?.full && prev.src && prev.src === it.src) {
      it.full = true;
      it.suspect = false;
      continue;
    }
    if (it.suspect) jobs.push(it);
    else it.full = true;
  }

  const queue = jobs.slice(0, 24);
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length) {
      const it = queue.shift();
      if (!it) break;
      const full = await fetchFxFullText(it.sourceId);
      if (full == null) continue;
      const longer = full.length > (it.src || "").length + 2;
      const chosen = longer ? full : it.src;
      cacheFull[it.sourceId] = { text: chosen, ts: Date.now(), complete: true };
      cacheDirty = true;
      if (longer) {
        it.src = full;
        it.text = full;
      }
      it.full = true;
      it.suspect = false;
    }
  });
  await Promise.all(workers);
  if (cacheDirty) await writeFullCache(cacheFull);
  return items;
}

async function translateArchiveItems(items: ArchiveItem[], previous: ArchiveItem[]): Promise<ArchiveItem[]> {
  const prevById = new Map(previous.map((it) => [it.id, it]));
  const pending: Item[] = [];
  for (const it of items) {
    const src = sanitizeText(it.src || it.text || "");
    it.src = src;
    const prev = prevById.get(it.id);
    if (prev && prev.src === src && prev.text && (isPrimarilyHebrew(src) || prev.text !== prev.src || isPrimarilyHebrew(prev.text))) {
      it.text = prev.text;
      continue;
    }
    pending.push({ ...publicItem(it), text: src });
  }
  if (pending.length) {
    const translated = await translateItems(pending);
    const byId = new Map(translated.map((it) => [it.id, it.text]));
    for (const it of items) {
      const next = byId.get(it.id);
      if (next) it.text = next;
      else if (!it.text) it.text = it.src;
    }
  }
  return items;
}

async function repairArchivedTexts(archive: ArchiveItem[]): Promise<ArchiveItem[]> {
  const suspects = archive.filter((it) => {
    const text = (it.text || "").trim();
    const src = (it.src || "").trim();
    if (/[…]|\.\.\.$/.test(text) || /[…]|\.\.\.$/.test(src)) return true;
    return !it.full;
  }).slice(0, 24);
  if (!suspects.length) return archive;
  const updates: ArchiveItem[] = [];
  const queue = suspects.slice();
  const workers = Array.from({ length: Math.min(5, queue.length) }, async () => {
    while (queue.length) {
      const it = queue.shift();
      if (!it) break;
      const full = await fetchFxFullText(it.id);
      if (!full) continue;
      const prevSrc = it.src || it.text || "";
      if (full.length > prevSrc.length + 2 || /[…]|\.\.\.$/.test((it.text || "").trim())) {
        if (full.length + 2 < prevSrc.length && !/[…]|\.\.\.$/.test((it.text || "").trim())) continue;
        updates.push({ ...it, src: full, text: full, full: true });
      } else {
        updates.push({ ...it, full: true });
      }
    }
  });
  await Promise.all(workers);
  if (!updates.length) return archive;
  const translated = await translateArchiveItems(updates, archive);
  return mergeArchive(translated);
}

type FxMeta = {
  tweet?: {
    likes?: number;
    retweets?: number;
    views?: number;
    media?: { all?: { type?: string }[]; photos?: { type?: string }[] };
  };
};
async function fetchFxMeta(id: string): Promise<FxMeta["tweet"] | null> {
  try {
    const res = await fetch("https://api.fxtwitter.com/status/" + encodeURIComponent(id), {
      headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
      signal: AbortSignal.timeout(4500),
    });
    if (res.status === 404) return {};
    if (!res.ok) return null;
    const data = (await res.json()) as FxMeta;
    return data?.tweet || {};
  } catch {
    return null;
  }
}

/**
 * v185: משלים פופולריות (לייקים/ריטוויטים/צפיות) וסוג מדיה (וידאו / כמה תמונות) לעדכונים בארכיון
 * שעוד לא נבדקו. רץ רק ברקע, עד META_BATCH פריטים בכל פעם, מהחדש לישן.
 */
const META_BATCH = 24;
const META_RETRY_MS = 6 * 3600_000;
async function enrichArchiveMeta(archive: ArchiveItem[]): Promise<ArchiveItem[]> {
  const now = Date.now();
  const todo = archive
    .filter((it) => it && it.id && !it.metaAt)
    .sort((a, b) => (b.time || 0) - (a.time || 0))
    .slice(0, META_BATCH);
  if (!todo.length) return archive;
  const updates: ArchiveItem[] = [];
  const queue = todo.slice();
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length) {
      const it = queue.shift();
      if (!it) break;
      const m = String(it.href || "").match(/status\/(\d+)/);
      const tw = await fetchFxMeta(m ? m[1] : it.id);
      if (tw == null) {
        // כשל זמני: ננסה שוב מאוחר יותר רק אם עברו כמה שעות — מסמנים ניסיון כדי לא להציף
        if (!it.checkedAt || now - it.checkedAt > META_RETRY_MS) updates.push({ ...it, checkedAt: now });
        continue;
      }
      const all = tw.media?.all || tw.media?.photos || [];
      const kind = all.length ? all[0].type : undefined;
      const media: ArchiveItem["media"] =
        kind === "video" ? "video" : kind === "gif" || kind === "animated_gif" ? "gif" : kind === "photo" ? "photo" : it.media ?? mediaKindOf([], it.photo || "");
      updates.push({
        ...it,
        likes: numOrUndef(tw.likes) ?? it.likes,
        rts: numOrUndef(tw.retweets) ?? it.rts,
        views: numOrUndef(tw.views) ?? it.views,
        media,
        mediaCount: all.length || it.mediaCount || (it.photo ? 1 : 0),
        metaAt: now,
      });
    }
  });
  await Promise.all(workers);
  if (!updates.length) return archive;
  return mergeArchive(updates);
}

let metaInflight: Promise<unknown> | null = null;
let lastMetaAt = 0;
function scheduleMetaEnrich(request: Request): void {
  if (metaInflight || refreshInflight) return;
  if (Date.now() - lastMetaAt < 40_000) return;
  lastMetaAt = Date.now();
  const task = (async () => {
    const archive = await loadArchive();
    if (!archive.some((it) => it && it.id && !it.metaAt)) return;
    await enrichArchiveMeta(archive);
  })().catch((err) => {
    console.error("x-list meta enrich failed", err instanceof Error ? err.message : "err");
  });
  metaInflight = task.finally(() => {
    metaInflight = null;
  });
  keepAlive(request, metaInflight);
}

async function refreshArchive(): Promise<ArchiveItem[]> {
  if (refreshInflight) return refreshInflight;
  refreshInflight = (async () => {
    const previous = await loadArchive();
    let pulled: Pulled[] = [];
    try {
      pulled = await pull();
      if (!pulled.length) console.error("x-list pull empty");
    } catch (err) {
      console.error("x-list pull failed", err instanceof Error ? err.message : "err");
      pulled = [];
    }
    if (pulled.length) {
      const expanded = await expandFullTexts(pulled, previous);
      const translated = await translateArchiveItems(expanded, previous);
      const merged = await mergeArchive(translated);
      const repaired = await repairArchivedTexts(merged);
      return repaired;
    }
    if (previous.length) {
      return repairArchivedTexts(previous);
    }
    const snap = await readSnapshot();
    if (snap.length) {
      const asArchive: ArchiveItem[] = snap.map((it) => ({
        ...it,
        src: sanitizeText(it.text || ""),
        text: it.text,
      }));
      const translated = await translateArchiveItems(asArchive, []);
      const merged = await mergeArchive(translated);
      return repairArchivedTexts(merged);
    }
    return [];
  })().finally(() => {
    refreshInflight = null;
  });
  return refreshInflight;
}

function jerusalemOffsetMs(utcMs: number): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUTC - utcMs;
}

function parseIsraelDateTime(raw: string, bound: "from" | "to"): number | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/^\d{12,}$/.test(s)) return Number(s);
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  const dateOnly = !m[4];
  const hh = m[4] ? Number(m[4]) : bound === "to" ? 23 : 0;
  const mm = m[5] ? Number(m[5]) : bound === "to" ? 59 : 0;
  const ss = m[6] ? Number(m[6]) : bound === "to" ? 59 : 0;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm, ss);
  let utc = wall - jerusalemOffsetMs(wall);
  utc = wall - jerusalemOffsetMs(utc);
  if (bound === "to" && dateOnly) utc += 999;
  if (bound === "to" && m[4] && !m[6]) utc += 999;
  return utc;
}

function applyBefore(items: ArchiveItem[], before: string): ArchiveItem[] {
  const raw = (before || "").trim();
  if (!raw) return items;
  const pair = raw.match(/^(\d{10,})_(\d{5,})$/);
  if (pair) {
    const t = Number(pair[1]);
    const id = pair[2];
    return items.filter((it) => it.time < t || (it.time === t && cmpIdDesc(it.id, id) > 0));
  }
  if (/^\d{5,}$/.test(raw)) {
    const found = items.find((it) => it.id === raw);
    if (found) {
      return items.filter((it) => it.time < found.time || (it.time === found.time && cmpIdDesc(it.id, found.id) > 0));
    }
    return items.filter((it) => cmpIdDesc(it.id, raw) > 0);
  }
  const t = parseIsraelDateTime(raw, "from");
  if (t == null) return items;
  return items.filter((it) => it.time < t);
}

function cursorOf(it: ArchiveItem): string {
  return String(it.time || 0) + "_" + it.id;
}

let lastRefreshStartedAt = 0;
const BACKGROUND_REFRESH_EVERY_MS = 45_000;

function keepAlive(request: Request, task: Promise<unknown>): void {
  const req = request as Request & {
    waitUntil?: (p: Promise<unknown>) => void;
    runtime?: { vercel?: { context?: { waitUntil?: (p: Promise<unknown>) => void } } };
  };
  try {
    if (typeof req.waitUntil === "function") {
      req.waitUntil(task);
      return;
    }
    const ctx = req.runtime?.vercel?.context;
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(task);
  } catch {
    /* אם אין waitUntil הרענון עדיין רץ כל עוד המופע חי */
  }
}

function scheduleArchiveRefresh(request: Request): void {
  if (refreshInflight) return;
  if (Date.now() - lastRefreshStartedAt < BACKGROUND_REFRESH_EVERY_MS) return;
  lastRefreshStartedAt = Date.now();
  const task = refreshArchive().then(
    () => undefined,
    (err) => {
      console.error("x-list background refresh failed", err instanceof Error ? err.message : "err");
    },
  );
  keepAlive(request, task);
}

/*
 * v191: גיבוי כשהארכיון ב-Blob לא זמין (החנות נחסמה ב-29.12.2026) או ריק.
 * מושכים את הרשימה החיה מ-X, משלימים טקסט מלא ומתרגמים (מטמון התרגום בזיכרון המופע; אם Gemini לא זמין מוצג המקור),
 * ושומרים בזיכרון. כשל משיכה לא מוחק רשימה קודמת, וניסיון חוזר מווסת.
 */
let liveMem: { at: number; items: ArchiveItem[] } | null = null;
let liveInflight: Promise<ArchiveItem[]> | null = null;
let liveLastAttemptAt = 0;
const LIVE_FRESH_MS = 60_000;
const LIVE_RETRY_MS = 20_000;

async function liveFallbackList(): Promise<ArchiveItem[]> {
  if (liveMem && Date.now() - liveMem.at < LIVE_FRESH_MS) return liveMem.items;
  if (liveInflight) return liveInflight;
  if (Date.now() - liveLastAttemptAt < LIVE_RETRY_MS) return liveMem?.items || [];
  liveLastAttemptAt = Date.now();
  liveInflight = (async () => {
    let pulled: Pulled[] = [];
    try {
      pulled = await pull();
    } catch (err) {
      console.error("x-list live fallback pull failed", err instanceof Error ? err.message : "err");
    }
    if (!pulled.length) return liveMem?.items || [];
    const previous = liveMem?.items || [];
    let items: ArchiveItem[] = pulled;
    try {
      items = await expandFullTexts(pulled, previous);
    } catch {
      items = pulled;
    }
    try {
      items = await translateArchiveItems(
        items.map((it) => ({ ...it })),
        previous,
      );
    } catch {
      /* בלי תרגום מציגים את המקור */
    }
    const merged = dedupeArchive([previous, items]);
    liveMem = { at: Date.now(), items: sortNewest(merged) };
    return liveMem.items;
  })().finally(() => {
    liveInflight = null;
  });
  return liveInflight;
}

function wantsPaged(url: URL): boolean {
  const p = url.searchParams;
  return ["limit", "before", "from", "to", "paged"].some((k) => p.has(k));
}

export const Route = createFileRoute("/api/x-list")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = { "cache-control": "public, max-age=15, stale-while-revalidate=60" };
        const url = new URL(request.url);
        try {
          const paged = wantsPaged(url);
          let archive: ArchiveItem[];
          let liveFallback = false;
          if (paged) {
            // v183: קריאה מדורגת/מסוננת לא מחכה לרענון מ-X (שנכשל/נתקע לעיתים קרובות על 429 ו-timeout).
            // מגישים מיד מהארכיון ב-Blob, והרענון רץ ברקע ובוויסות.
            archive = await loadArchive(false, true);
            if (!archive.length && !blobSuspended()) {
              const snap = await readSnapshot();
              archive = (Array.isArray(snap) ? snap : []).map((it) => ({
                ...it,
                src: sanitizeText(it.text || ""),
                text: it.text,
              }));
            }
            if (!archive.length) {
              // v191: הארכיון לא זמין או ריק — נופלים לרשימה החיה המתורגמת, כדי שלשונית העדכונים לא תהיה ריקה.
              archive = await liveFallbackList();
              liveFallback = true;
            } else {
              scheduleArchiveRefresh(request);
              scheduleMetaEnrich(request);
            }
          } else {
            const fresh = cache && Date.now() - cache.at < 40_000 && archiveMem && Date.now() - archiveMem.at < 40_000;
            archive = fresh && archiveMem ? archiveMem.items : await refreshArchive();
          }

          if (!paged) {
            if (cache?.items?.length && Date.now() - cache.at < 40_000) return Response.json(cache.items, { headers });
            const latest = sortNewest(archive).slice(0, 16).map(publicItem);
            if (latest.length) {
              cache = { at: Date.now(), items: latest };
              return Response.json(latest, { headers });
            }
            if (cache?.items?.length) return Response.json(cache.items, { headers });
            const snap = await readSnapshot();
            if (Array.isArray(snap) && snap.length) return Response.json(snap, { headers });
            // v191: אין ארכיון ואין snapshot (למשל כשה-Blob חסום) — הרשימה החיה.
            const live = await liveFallbackList();
            return Response.json(sortNewest(live).slice(0, 16).map(publicItem), { headers });
          }

          const limitRaw = Number(url.searchParams.get("limit") || "20");
          const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
          const from = parseIsraelDateTime(url.searchParams.get("from") || "", "from");
          const to = parseIsraelDateTime(url.searchParams.get("to") || "", "to");
          let items = sortNewest(archive);
          if (from != null) items = items.filter((it) => (it.time || 0) >= from);
          if (to != null) items = items.filter((it) => (it.time || 0) <= to);
          const before = url.searchParams.get("before") || "";
          if (before) items = applyBefore(items, before);
          const page = items.slice(0, limit);
          const hasMore = items.length > page.length;
          const nextCursor = hasMore && page.length ? cursorOf(page[page.length - 1]) : null;
          // v191: הרשימה החיה כבר תורגמה בגיבוי; לא מתרגמים שוב.
          const repaired = liveFallback
            ? page
            : await translateArchiveItems(
                page.map((it) => ({ ...it })),
                archive,
              );
          return Response.json(
            {
              items: repaired.map(publicItem),
              nextCursor,
              hasMore,
              count: page.length,
              total: items.length + (before ? 0 : 0),
            },
            { headers },
          );
        } catch {
          if (!wantsPaged(url)) {
            const snap = await readSnapshot();
            if (cache?.items?.length) return Response.json(cache.items, { headers });
            if (Array.isArray(snap) && snap.length) return Response.json(snap, { headers });
            const live = await liveFallbackList().catch(() => []);
            return Response.json(live.slice(0, 16).map(publicItem), { headers });
          }
          // v191: גם בשגיאה מנסים את הרשימה החיה לפני שמחזירים רשימה ריקה.
          try {
            const live = sortNewest(await liveFallbackList());
            const limitRaw = Number(url.searchParams.get("limit") || "20");
            const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
            const rest = applyBefore(live, url.searchParams.get("before") || "");
            const page = rest.slice(0, limit);
            const hasMore = rest.length > page.length;
            return Response.json(
              {
                items: page.map(publicItem),
                nextCursor: hasMore && page.length ? cursorOf(page[page.length - 1]) : null,
                hasMore,
                count: page.length,
                total: live.length,
              },
              { headers },
            );
          } catch {
            return Response.json({ items: [], nextCursor: null, hasMore: false, count: 0, total: 0 }, { headers });
          }
        }
      },
    },
  },
});
