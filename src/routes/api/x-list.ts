import { createFileRoute } from "@tanstack/react-router";
import { bindSharedCache, sharedCacheAvailable, sharedDel, sharedGet, sharedSet, vercelWaitUntil } from "@/lib/shared-cache";
import { blobConfigured, blobGetJson, blobList, blobPutJsonThrottled, blobSuspended } from "@/lib/analytics-blob";

const LIST =
  "https://syndication.twitter.com/srv/timeline-list/list-id/2077441250601672902?dnt=true&showHeader=false&theme=dark&lang=he";
type VideoInfo = { url: string; ratio?: number; duration?: number };
type VideoVariant = { url?: string; content_type?: string; bitrate?: number };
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
  video?: VideoInfo;
  verified?: boolean;
  metaAt?: number;
};
type ArchiveItem = Item & {
  src: string;
  full?: boolean;
  checkedAt?: number;
  // v192: מצב בפיד החי
  sourceId?: string;
  suspect?: boolean;
  tries?: number;
  tryAt?: number;
  neutral?: boolean;
  fix?: string;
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
  // v192: ב-v191 נמצאו תרגומים עם אותיות ערביות בתוך מילים עבריות וביטויים שנשארו בשפת המקור.
  "- Write ONLY in Hebrew script. Never use Arabic, Cyrillic or any other non-Hebrew alphabet.",
  "- Translate every phrase and sentence, including nicknames, geographic regions and all-caps headlines. Leave no foreign sentences or phrases untranslated.",
  "- Transliterate player, coach and club names into Hebrew. Only @mentions, usernames and well-known acronyms (NBA, UEFA, VAR) may stay in Latin letters, and never attach a Hebrew letter directly to Latin text.",
  "- Return a Hebrew translation for EVERY id in the input; do not skip any.",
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

// v192: מודל שהחזיר 429 נח זמן מה, וכשכל המודלים נכשלו יש השהיה מדורגת. תקרה שעתית למופע מגינה על המכסה החינמית.
const modelRestUntil = new Map<string, number>();
let geminiDownUntil = 0;
let geminiFailStreak = 0;
let geminiCalls: number[] = [];
let lastTimedOut = false;
let smallBatchesUntil = 0;
const splitOnTimeout = (p: Record<string, string>) => Object.keys(p).length > 5;
const GEMINI_MAX_CALLS_PER_HOUR = 150;
function geminiReady(): boolean {
  const now = Date.now();
  if (!process.env.GEMINI_API_KEY?.trim() || now < geminiDownUntil) return false;
  geminiCalls = geminiCalls.filter((t) => now - t < 3600_000);
  return geminiCalls.length < GEMINI_MAX_CALLS_PER_HOUR;
}

async function callGeminiBatch(payload: Record<string, string>, repair = false): Promise<Record<string, string> | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || !geminiReady()) return null;
  const body = JSON.stringify({
    system_instruction: {
      parts: [{ text: GEMINI_SYSTEM_INSTRUCTION + (repair ? "\n- These items failed the checks above on a previous attempt. Be strict: pure Hebrew letters, everything translated." : "") }],
    },
    contents: [{ parts: [{ text: JSON.stringify(payload) }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: repair ? 0.5 : 0.3,
    },
  });

  let timedOut = false;
  lastTimedOut = false;
  const models: string[] = repair ? [...GEMINI_MODELS].reverse() : [...GEMINI_MODELS];
  for (const model of models) {
    if (Date.now() < (modelRestUntil.get(model) || 0)) continue;
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey);
    geminiCalls.push(Date.now());
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(Object.keys(payload).length > 10 || Object.keys(payload).length <= 5 ? 15000 : 10000),
      });
      if (!res.ok) {
        if (res.status === 429) modelRestUntil.set(model, Date.now() + 60_000);
        if (res.status === 429 || res.status === 503 || res.status === 404 || res.status >= 500) {
          continue;
        }
        break;
      }
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      };
      const rawText = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought)
        .map((p) => p.text || "")
        .join("");
      if (!rawText) continue;
      const cleanedJson = rawText.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
      const parsed = JSON.parse(cleanedJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string" && k in payload) {
            const clean = sanitizeText(v);
            if (clean) out[k] = clean;
          }
        }
        geminiFailStreak = 0;
        geminiDownUntil = 0;
        return out;
      }
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        timedOut = true;
        if (!repair && splitOnTimeout(payload)) break;
      }
      continue;
    }
  }
  lastTimedOut = timedOut;
  if (timedOut && !repair && splitOnTimeout(payload)) return null;
  // כשלים מקבילים של אותה קבוצה נספרים פעם אחת.
  if (Date.now() < geminiDownUntil) return null;
  geminiFailStreak++;
  geminiDownUntil = Date.now() + Math.min(10 * 60_000, 30_000 * 2 ** (geminiFailStreak - 1));
  console.error("x-list gemini unavailable, backoff #" + geminiFailStreak);
  return null;
}

const hasHebrew = (s: string) => /[\u05D0-\u05EA]/.test(s || "");

/** v192: תרגום פגום — כתב זר, אות שימוש צמודה למילה לועזית, או רצף של 3+ מילים לועזיות באותיות קטנות. */
function flawedTranslation(he: string, src: string): boolean {
  const foreign = /[\u0370-\u058F\u0600-\u1FFF\u3040-\uD7AF]/.test(he) && !/[\u0370-\u058F\u0600-\u1FFF\u3040-\uD7AF]/.test(src);
  if (foreign) return true;
  const bare = he.replace(/[@#][\w\u0590-\u05FF]+/g, " ").replace(/\S*_\S*/g, " ");
  if (/(?:^|[\s"'(])[\u05D0-\u05EA]{1,3}[a-z\u00DF-\u00FF]{3,}/.test(bare)) return true;
  return /(?:^|[\s"'(])[a-z\u00DF-\u00FF]{2,}(?:\s+[a-z\u00DF-\u00FF]{2,}){2,}/.test(bare);
}

/** שם/מילה קצרה ש-Gemini השאיר כמו שהיא (למשל "ManCity!"). */
function isNeutral(src: string): boolean {
  const bare = src.replace(/[@#]\S+/g, "").trim();
  return bare.length <= 24 && bare.split(/\s+/).filter(Boolean).length <= 2;
}

const heInflight = new Map<string, Promise<void>>();
const heFlawed = new Set<string>();
const neutralIds = new Set<string>();
const GEMINI_BATCH = 10;
const GEMINI_PARALLEL = 3;

/** מתרגם במנות מקבילות ושומר ב-heMemCache. כל פריט מתורגם פעם אחת בכל רגע. */
async function fillTranslations(items: { id: string; text: string }[], deferRepair = false, maxBatch = GEMINI_BATCH): Promise<void> {
  const busy = items.map((it) => heInflight.get(it.id)).filter((p): p is Promise<void> => Boolean(p));
  const todo = items.filter((it) => !heInflight.has(it.id));
  if (Date.now() < smallBatchesUntil) maxBatch = 5;
  const size = todo.length > maxBatch ? Math.ceil(todo.length / Math.ceil(todo.length / maxBatch)) : maxBatch;
  const batches: { id: string; text: string }[][] = [];
  for (let i = 0; i < todo.length; i += size) batches.push(todo.slice(i, i + size));
  const run = (async () => {
    const flawed: { id: string; text: string }[] = [];
    const worker = async () => {
      while (batches.length && geminiReady()) {
        const batch = batches.shift()!;
        const part = await callGeminiBatch(Object.fromEntries(batch.map((it) => [it.id, it.text])));
        if (!part && lastTimedOut && batch.length > 5) {
          // מנה איטית מדי: ממשיכים במנות קטנות יותר.
          smallBatchesUntil = Date.now() + 15 * 60_000;
          for (const b of batches.splice(0).concat([batch])) for (let i = 0; i < b.length; i += 5) batches.push(b.slice(i, i + 5));
          continue;
        }
        if (!part) continue;
        for (const it of batch) {
          const he = part[it.id];
          if (he && hasHebrew(he)) {
            (heMemCache ??= {})[it.id] = { he, src: it.text, ts: Date.now() };
            if (flawedTranslation(he, it.text)) flawed.push(it);
          } else if (isNeutral(it.text) && (he || Object.keys(part).length)) neutralIds.add(it.id);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(GEMINI_PARALLEL, batches.length) }, worker));
    // ניסיון תיקון אחד בלבד; אם לא השתפר, נשאר הראשון.
    if (deferRepair) for (const it of flawed) heFlawed.add(it.id);
    else if (flawed.length && geminiReady()) {
      const again = flawed.slice(0, GEMINI_BATCH);
      const fixed = await callGeminiBatch(Object.fromEntries(again.map((it) => [it.id, it.text])), true);
      for (const it of again) {
        const he = fixed?.[it.id];
        if (he && hasHebrew(he) && !flawedTranslation(he, it.text)) (heMemCache ??= {})[it.id] = { he, src: it.text, ts: Date.now() };
      }
    }
  })().catch(() => undefined);
  const mine = run.finally(() => {
    for (const it of todo) heInflight.delete(it.id);
  });
  for (const it of todo) heInflight.set(it.id, mine);
  await Promise.all([mine, ...busy]);
}

// v192: קריאה חוזרת של מטמון התרגום מ-Blob לכל היותר פעם ב-5 דקות.
let heBlobReadAt = 0;
async function translateItems(rawItems: Item[], live = false): Promise<Item[]> {
  if (!rawItems.length) return rawItems;

  const cleanedItems = rawItems.map((it) => ({
    ...it,
    text: sanitizeText(it.text),
  }));

  const needCheck = cleanedItems.filter((it) => it.id && it.text && !isPrimarilyHebrew(it.text));
  if (!needCheck.length) return cleanedItems;
  heMemCache ??= {};

  const isHit = (it: Item, map: HeCache) => {
    const entry = map[it.id];
    return Boolean(entry && entry.he && entry.src === it.text);
  };

  let missing = needCheck.filter((it) => !isHit(it, heMemCache!));

  if (missing.length && !live && blobConfigured() && Date.now() - heBlobReadAt > ARCHIVE_MEM_TTL_MS) {
    heBlobReadAt = Date.now();
    const freshBlob = await readHeCacheFromBlob();
    heMemCache = trimHeCache({ ...freshBlob, ...heMemCache });
    missing = needCheck.filter((it) => !isHit(it, heMemCache!));
  }

  if (missing.length) {
    await fillTranslations(missing);
    if (!live && missing.some((it) => isHit(it, heMemCache!))) {
      heMemCache = trimHeCache(heMemCache!);
      await writeHeCacheToBlob(heMemCache);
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
    ...(it.video ? { video: it.video } : {}),
    ...(typeof it.verified==="boolean" ? { verified: it.verified } : {}),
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
  const base = preferItemBase(prev, next);
  const video = next.video || prev?.video;
  const out = video && base.video !== video ? { ...base, video } : base;
  if (!prev) return out;
  const v = typeof next.verified === "boolean" ? next.verified : prev.verified;
  return typeof v === "boolean" ? { ...out, verified: v } : out;
}
function preferItemBase(prev: ArchiveItem | undefined, next: ArchiveItem): ArchiveItem {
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

type TwMedia = {
  type?: string;
  media_url_https?: string;
  video_info?: { aspect_ratio?: number[]; duration_millis?: number; variants?: VideoVariant[] };
};
function pickVideo(variants: VideoVariant[] | undefined, ratio?: number, duration?: number): VideoInfo | undefined {
  if (!Array.isArray(variants)) return undefined;
  const mp4 = variants
    .filter((v) => v && v.content_type === "video/mp4" && typeof v.url === "string" && /^https:\/\/video\.twimg\.com\//.test(v.url))
    .sort((a, b) => (Number(a.bitrate) || 0) - (Number(b.bitrate) || 0));
  if (!mp4.length) return undefined;
  // איכות בינונית לנייד: בדרך כלל 720p, בלי גרסאות 1080p הכבדות.
  const medium = mp4.filter((v) => (Number(v.bitrate) || 0) <= 2_500_000);
  const chosen = medium.length ? medium[medium.length - 1] : mp4[0];
  return {
    url: chosen.url!,
    ...(ratio && Number.isFinite(ratio) && ratio > 0 ? { ratio: Math.round(ratio * 10000) / 10000 } : {}),
    ...(duration && Number.isFinite(duration) && duration > 0 ? { duration: Math.round(duration * 1000) / 1000 } : {}),
  };
}
function videoOf(list: TwMedia[]): VideoInfo | undefined {
  const m = list[0];
  if (!m || (m.type !== "video" && m.type !== "animated_gif")) return undefined;
  const vi = m.video_info;
  if (!vi) return undefined;
  const ar = vi.aspect_ratio;
  return pickVideo(vi.variants, Array.isArray(ar) && ar[1] ? ar[0] / ar[1] : undefined, vi.duration_millis ? vi.duration_millis / 1000 : undefined);
}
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
    const res = await fetch(LIST, { headers, signal: AbortSignal.timeout(6000) });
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
    const again = await fetch(LIST, { headers, signal: AbortSignal.timeout(6000) });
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
  const res2 = await fetch(proxy, { headers, signal: AbortSignal.timeout(7000) });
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
    const video = videoOf(mediaList);
    const stats = srcTw as Record<string, unknown>;
    out.push({
      likes: numOrUndef(stats.favorite_count),
      rts: numOrUndef(stats.retweet_count),
      media: mediaKindOf(mediaList, photo),
      mediaCount: mediaList.length || (photo ? 1 : 0),
      ...(video ? { video } : {}),
      id,
      sourceId,
      name: String(user.name || handle),
      handle,
      avatar: String(user.profile_image_url_https || ""),
      ...(typeof user.is_blue_verified === "boolean" || typeof user.verified === "boolean"
        ? { verified: user.is_blue_verified === true || user.verified === true }
        : {}),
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

async function fetchFxFullText(sourceId: string, ms = 4500): Promise<string | null> {
  try {
    const res = await fetch("https://api.fxtwitter.com/status/" + encodeURIComponent(sourceId), {
      headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
      signal: AbortSignal.timeout(ms),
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
    media?: {
      all?: { type?: string; variants?: VideoVariant[]; width?: number; height?: number; duration?: number }[];
      photos?: { type?: string; variants?: VideoVariant[]; width?: number; height?: number; duration?: number }[];
    };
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
      const first = all.length ? all[0] : undefined;
      const kind = first?.type;
      const video =
        first && (kind === "video" || kind === "gif" || kind === "animated_gif")
          ? pickVideo(first.variants, first.width && first.height ? first.width / first.height : undefined, first.duration)
          : undefined;
      const media: ArchiveItem["media"] =
        kind === "video" ? "video" : kind === "gif" || kind === "animated_gif" ? "gif" : kind === "photo" ? "photo" : it.media ?? mediaKindOf([], it.photo || "");
      updates.push({
        ...it,
        likes: numOrUndef(tw.likes) ?? it.likes,
        rts: numOrUndef(tw.retweets) ?? it.rts,
        views: numOrUndef(tw.views) ?? it.views,
        media,
        ...(video ? { video } : {}),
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
  // v192: waitUntil מהקשר של Vercel (req.waitUntil לא תמיד מגיע עד handler של הנתיב).
  if (vercelWaitUntil(task)) return;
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
 * v192: הפיד החי נשמר בזיכרון המופע וב-Vercel Runtime Cache המשותף, כך שכל פריט מתורגם פעם אחת.
 * בלי מטמון בכלל מתרגמים קודם רק את ראש הפיד ומחזירים אותו, והשאר נבנה ברקע.
 * כשיש פיד קודם מגישים אותו מיד ומרעננים ברקע.
 */
type LiveState = { at: number; downUntil?: number; items: ArchiveItem[] };
const LIVE_KEY = "x-feed-live-v1";
const CHECKED_KEY = "x-feed-checked-v1";
const LOCK_KEY = "x-feed-lock-v1";
const LIVE_TTL_S = 3 * 86400;
const LIVE_STORE_MAX = 100;
/** מקור של פריט שכבר תורגם לא נשמר במטמון המשותף (חוסך כמחצית מיחידות הכתיבה). */
const SRC_DONE = "[x]";
function packLive(s: LiveState) {
  return {
    ...s,
    items: s.items.slice(0, LIVE_STORE_MAX).map((it) => {
      const o: Partial<ArchiveItem> = { ...it };
      if (o.fix) { o.src = o.fix; delete o.fix; }
      else if (isReady(it) && it.src !== it.text) o.src = SRC_DONE;
      else if (it.src === it.text) delete o.src;
      if (o.sourceId === o.id) delete o.sourceId;
      if (!o.suspect) delete o.suspect;
      if (o.href === "https://x.com/" + o.handle + "/status/" + o.id) delete o.href;
      return o;
    }),
  };
}
async function readLive(): Promise<LiveState | null> {
  const s = await sharedGet<LiveState>(LIVE_KEY);
  if (!s || !Array.isArray(s.items)) return null;
  s.items = s.items.map((it) => {
    const o: ArchiveItem = { ...it, src: it.src ?? it.text, href: it.href || "https://x.com/" + it.handle + "/status/" + it.id };
    if (o.src !== SRC_DONE && o.src !== o.text && hasHebrew(o.text) && flawedTranslation(o.text, o.src) && !isPrimarilyHebrew(o.src)) o.fix = o.src;
    return o;
  });
  return s;
}
const LIVE_FRESH_MS = 90_000;
const LIVE_RETRY_MS = 20_000;
const LIVE_MAX = 100;
const HEAD_SIZE = 16;
const TAIL_BATCH = 13;
const MIN_VIEW = 8;
const WAIT_BUDGET_MS = 9000;
const VERY_STALE_MS = 30 * 60_000;
const INSTANCE = Math.random().toString(36).slice(2);

let live: LiveState = { at: 0, items: [] };
let liveTask: Promise<void> | null = null;
let headReady: (() => void) | null = null;
let headWait: Promise<void> = Promise.resolve();
let liveLastAttemptAt = 0;
let sharedReadAt = 0;
let storedAt = 0;
let lastSig = "";
const liveSig = () => live.items.map((it) => it.id + (it.video ? "m" : "") + (isReady(it) ? "+" : "-" + (it.tries || 0)) + (it.fix ? "!" : "") + (typeof it.verified === "boolean" ? (it.verified ? "v" : "u") : "")).join(",");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isReady(it: ArchiveItem): boolean {
  if (!it.src || isPrimarilyHebrew(it.src)) return true;
  return Boolean(it.neutral) || it.src === SRC_DONE || (Boolean(it.text) && it.text !== it.src && hasHebrew(it.text));
}
const ITEM_RETRY_MS = 10 * 60_000;
function canTry(it: ArchiveItem): boolean {
  if (isReady(it)) return false;
  if (!it.tries) return true;
  return it.tries < 3 && Date.now() - (it.tryAt || 0) > ITEM_RETRY_MS;
}
const liveHasWork = () => geminiReady() && live.items.some(canTry);

/** פריטים להצגה, מהחדש לישן. חדשים שעוד לא תורגמו ממתינים; בזנב עוצרים בפריט הראשון שממתין, כדי לא להשאיר חורים. */
function visibleLive(): { items: ArchiveItem[]; pending: boolean } {
  const items: ArchiveItem[] = [];
  const working = geminiReady() && Date.now() >= (live.downUntil || 0);
  for (const [index, it] of live.items.entries()) {
    if (isReady(it)) items.push(it);
    else if (working && !it.tries && index >= MIN_VIEW) return { items, pending: true };
  }
  // הראש עוד בבנייה — לא מציגים רק את הבודדים שנכתבו במקור בעברית.
  if (working && live.items.slice(0, MIN_VIEW).filter((it) => !isReady(it) && !it.tries).length > MIN_VIEW / 2) {
    return { items: [], pending: true };
  }
  return { items, pending: false };
}

function mergeLive(incoming: LiveState | null) {
  if (!incoming || !Array.isArray(incoming.items)) return;
  const byId = new Map(live.items.map((it) => [it.id, it]));
  for (const it of incoming.items) {
    if (!it?.id) continue;
    const mine = byId.get(it.id);
    if (mine && typeof mine.verified !== "boolean" && typeof it.verified === "boolean") mine.verified = it.verified;
    if (mine && !mine.video && it.video) mine.video = it.video;
    if (!mine) byId.set(it.id, it);
    else if (!isReady(mine) && isReady(it)) {
      Object.assign(mine, { src: it.src, text: it.text, full: it.full, neutral: it.neutral, suspect: false, tries: 0 });
    }
  }
  if (incoming.at > live.at) live = { at: incoming.at, downUntil: incoming.downUntil, items: live.items };
  live.items = sortNewest([...byId.values()]).slice(0, LIVE_MAX);
}

async function syncShared(force = false) {
  if (!sharedCacheAvailable()) return;
  if (!force && Date.now() - sharedReadAt < 4000) return;
  sharedReadAt = Date.now();
  const s = await readLive();
  if (s && s.at > storedAt) storedAt = s.at;
  if (s && Date.now() - s.at >= LIVE_FRESH_MS) {
    const checked = await sharedGet<number>(CHECKED_KEY);
    if (typeof checked === "number" && checked > s.at) s.at = checked;
  }
  mergeLive(s);
}

async function persistLive() {
  storedAt = Math.max(storedAt, live.at);
  live.downUntil = geminiDownUntil > Date.now() ? geminiDownUntil : undefined;
  // מיזוג לפני כתיבה, כדי לא לאבד תרגומים של מופע אחר.
  mergeLive(await readLive());
  lastSig = liveSig();
  await sharedSet(LIVE_KEY, packLive(live), LIVE_TTL_S);
}

async function expand(slice: ArchiveItem[]) {
  const suspects = slice.filter((it) => it.suspect && !isReady(it));
  await Promise.all(
    suspects.map(async (it) => {
      let full = await fetchFxFullText(it.sourceId || it.id, 2500);
      if (full == null) full = await fetchFxFullText(it.sourceId || it.id, 2000);
      if (full && full.length > it.src.length + 2) it.src = it.text = full;
      // גם בכשל סוגרים את ההחלטה, כדי לא לתרגם את אותו פריט פעמיים.
      it.suspect = false;
      it.full = full != null;
    }),
  );
}
async function prepare(slice: ArchiveItem[], deferRepair = false, maxBatch = GEMINI_BATCH) {
  await expand(slice);
  const todo = slice.filter(canTry);
  if (!todo.length) return;
  await fillTranslations(todo.map((it) => ({ id: it.id, text: it.src })), deferRepair, maxBatch);
  const down = !geminiReady();
  for (const it of todo) {
    const hit = heMemCache?.[it.id];
    if (hit && hit.src === it.src) {
      it.text = hit.he;
      delete it.tries;
      delete it.tryAt;
      if (heFlawed.delete(it.id)) it.fix = it.src;
    } else if (neutralIds.has(it.id)) {
      it.text = it.src;
      it.neutral = true;
    } else if (!down) {
      it.tries = (it.tries || 0) + 1;
      it.tryAt = Date.now();
    }
  }
}

/** תיקון חד-פעמי ברקע לתרגומים פגומים, כדי לא לעכב את התשובה הראשונה. */
async function repairLive() {
  const bad = live.items.filter((it) => it.fix).slice(0, GEMINI_BATCH);
  if (!bad.length || !geminiReady()) return;
  const fixed = await callGeminiBatch(Object.fromEntries(bad.map((it) => [it.id, it.fix!])), true);
  if (!fixed) return;
  for (const it of bad) {
    const he = fixed[it.id];
    if (he && hasHebrew(he) && !flawedTranslation(he, it.fix!)) {
      it.text = he;
      it.src = SRC_DONE;
    } else it.src = SRC_DONE;
    delete it.fix;
  }
  for (const it of live.items) if (it.fix) { it.src = SRC_DONE; delete it.fix; }
}

async function lockHeldByOther(): Promise<boolean> {
  if (!sharedCacheAvailable()) return false;
  const lock = await sharedGet<{ by: string; until: number }>(LOCK_KEY);
  return Boolean(lock && lock.by !== INSTANCE && lock.until > Date.now());
}

const videoRetryAt = new Map<string, number>();
async function buildLive(): Promise<void> {
  const t0 = Date.now();
  const callsBefore = geminiCalls.length;
  // מופע אחר בונה כרגע: מחכים לתוצאה שלו במקום לתרגם במקביל.
  let held = await lockHeldByOther();
  if (!held && sharedCacheAvailable()) {
    await sharedSet(LOCK_KEY, { by: INSTANCE, until: t0 + 75_000 }, 80);
    await sleep(150 + Math.random() * 150);
    held = await lockHeldByOther();
  }
  if (held) {
    for (let i = 0; i < 4; i++) {
      await sleep(2000);
      await syncShared(true);
      if (visibleLive().items.length) headReady?.();
      if (!(await lockHeldByOther())) break;
    }
    return;
  }
  await syncShared(true);
  try {
    if (Date.now() < (live.downUntil || 0)) geminiDownUntil = Math.max(geminiDownUntil, live.downUntil!);
    let changed = false;
    let tPull = 0;
    if (Date.now() - live.at >= LIVE_FRESH_MS || !live.items.length) {
      let pulled: Pulled[] = [];
      try {
        pulled = await pull();
      } catch (err) {
        console.error("x-list live fallback pull failed", err instanceof Error ? err.message : "err");
      }
      tPull = Date.now() - t0;
      if (pulled.length) {
        const byId = new Map(live.items.map((it) => [it.id, it]));
        const oldestKnown = live.items.length >= LIVE_STORE_MAX ? live.items[live.items.length - 1].time : 0;
        for (const p of pulled) {
          if (!p.id) continue;
          const prev = byId.get(p.id);
          if (prev) {
            prev.likes = p.likes ?? prev.likes;
            prev.rts = p.rts ?? prev.rts;
            if (typeof p.verified === "boolean" && prev.verified !== p.verified) { prev.verified = p.verified; changed = true; }
            if (p.video && !prev.video) { prev.video = p.video; changed = true; }
            continue;
          }
          // פריט ישן שכבר נחתך מהחלון לא יתורגם שוב.
          if (oldestKnown && p.time <= oldestKnown && live.items.length) continue;
          if (!isPrimarilyHebrew(p.src) && !/\p{L}/u.test(p.src.replace(/[@#]\S+/g, ""))) p.neutral = true;
          byId.set(p.id, p);
          changed = true;
        }
        // v197: מצב האימות הוא של החשבון עצמו, ולכן משלים גם עדכונים קודמים של אותו חשבון.
        const authorVerified = new Map<string, boolean>();
        for (const p of pulled.slice().sort((a, b) => a.time - b.time)) {
          if (typeof p.verified === "boolean") authorVerified.set(p.handle.toLowerCase(), p.verified);
        }
        for (const it of byId.values()) {
          const v = authorVerified.get(String(it.handle || "").toLowerCase());
          if (typeof v === "boolean" && it.verified !== v) { it.verified = v; changed = true; }
        }
        live = { at: Date.now(), items: sortNewest([...byId.values()]).slice(0, LIVE_MAX) };
        // השלמת סרטונים לעדכונים ישנים שכבר אינם מופיעים בציר הזמן של X.
        const now = Date.now();
        const missingVideos = live.items
          .filter((it) => (it.media === "video" || it.media === "gif") && !it.video && (videoRetryAt.get(it.id) || 0) <= now)
          .slice(0, 6);
        if (missingVideos.length) {
          await Promise.all(
            missingVideos.map(async (it) => {
              videoRetryAt.set(it.id, now + META_RETRY_MS);
              const tw = await fetchFxMeta(it.sourceId || it.id);
              if (tw == null) {
                videoRetryAt.set(it.id, now + 10 * 60_000);
                return;
              }
              const first = tw.media?.all?.[0];
              if (!first || !["video", "gif", "animated_gif"].includes(String(first.type))) return;
              const video = pickVideo(first.variants, first.width && first.height ? first.width / first.height : undefined, first.duration);
              if (video) {
                it.video = video;
                changed = true;
                videoRetryAt.delete(it.id);
              }
            }),
          );
        }
        if (videoRetryAt.size > 300) {
          for (const [id, at] of videoRetryAt) if (at <= now) videoRetryAt.delete(id);
        }
      } else if (!live.items.length) return;
    }

    const todo = geminiReady() ? live.items.filter(canTry) : [];
    if (todo.length) {
      const firstCut = todo.length > HEAD_SIZE + 6 ? HEAD_SIZE : todo.length;
      await prepare(todo.slice(0, firstCut), firstCut < todo.length);
      changed = true;
      headReady?.();
      let rest = todo.slice(firstCut);
      if (rest.length) await persistLive();
      // הרחבה לזנב רצה במקביל לתרגום של הקבוצה הקודמת.
      const step = TAIL_BATCH * GEMINI_PARALLEL;
      let ahead: Promise<void> | null = rest.length ? expand(rest.slice(0, step)) : null;
      while (rest.length && geminiReady() && Date.now() - t0 < 60_000) {
        const group = rest.slice(0, step);
        rest = rest.slice(step);
        await ahead;
        ahead = rest.length ? expand(rest.slice(0, step)) : null;
        await prepare(group.filter(canTry), false, TAIL_BATCH);
        if (rest.length) await persistLive();
      }
      if (heMemCache) heMemCache = trimHeCache(heMemCache);
    } else headReady?.();
    if (live.items.some((it) => it.fix) && geminiReady()) {
      await repairLive();
      changed = true;
    }
    // בלי שינוי כותבים לכל היותר פעם ב-10 דקות.
    if ((changed && liveSig() !== lastSig) || Date.now() - storedAt > 10 * 60_000 || geminiDownUntil > Date.now()) await persistLive();
    else if (tPull) await sharedSet(CHECKED_KEY, live.at, 900);
    console.log("x-list live built " + JSON.stringify({ ms: Date.now() - t0, pullMs: tPull, items: live.items.length, translated: todo.length, geminiCalls: Math.max(0, geminiCalls.length - callsBefore), shared: sharedCacheAvailable() }));
  } finally {
    await sharedDel(LOCK_KEY);
  }
}

function startLive(request: Request) {
  if (!liveTask) {
    if (Date.now() - liveLastAttemptAt < LIVE_RETRY_MS && liveHasWork() === false) return;
    if (Date.now() - liveLastAttemptAt < 5000) return;
    liveLastAttemptAt = Date.now();
    headWait = new Promise<void>((r) => (headReady = r));
    const release = headReady!;
    liveTask = buildLive()
      .catch((err) => console.error("x-list live build failed", err instanceof Error ? err.message : "err"))
      .finally(() => {
        release();
        liveTask = null;
      });
  }
  keepAlive(request, liveTask);
}

async function getLiveFeed(request: Request): Promise<{ items: ArchiveItem[]; pending: boolean; at: number; stale: boolean }> {
  if (!live.items.length || Date.now() - live.at >= LIVE_FRESH_MS) await syncShared();
  const stale = Date.now() - live.at >= LIVE_FRESH_MS;
  if (stale || liveHasWork()) startLive(request);
  if (liveTask && (!visibleLive().items.length || Date.now() - live.at > VERY_STALE_MS)) {
    // קר לגמרי, או פיד ישן מחצי שעה: מחכים לראש החדש, בגבול זמן.
    const budget = visibleLive().items.length ? 6000 : WAIT_BUDGET_MS;
    await Promise.race([headWait, sleep(budget)]);
  }
  const view = visibleLive();
  const degraded = !view.pending && live.items.some((it) => !isReady(it) && !it.tries);
  return { ...view, at: live.at, stale: degraded || Date.now() - live.at >= LIVE_FRESH_MS };
}

const NO_STORE = { "cache-control": "no-store" };
function unavailable() {
  return Response.json(
    { items: [], nextCursor: null, hasMore: false, count: 0, total: 0, pending: true, retryAfter: 4 },
    { status: 503, headers: { ...NO_STORE, "retry-after": "4" } },
  );
}
/* v192: ה-CDN שומר את הפיד דקה ומגיש עותק קודם עד שעה בזמן שהוא מרענן ברקע. */
const CDN_FULL = "public, max-age=10, s-maxage=60, stale-while-revalidate=3600";
function liveHeaders(f: { pending: boolean; stale: boolean }) {
  if (f.pending) return { "cache-control": "public, max-age=0, s-maxage=3" };
  if (f.stale) return { "cache-control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" };
  return { "cache-control": CDN_FULL };
}

const FEED_MAX = 120;
async function liveResponse(request: Request, url: URL): Promise<Response> {
  const f = await getLiveFeed(request);
  if (!f.items.length) return unavailable();
  const headers = liveHeaders(f);
  if (url.searchParams.has("feed")) {
    return Response.json(
      { items: f.items.slice(0, FEED_MAX).map(publicItem), nextCursor: null, hasMore: false, pending: f.pending, updatedAt: f.at, total: f.items.length },
      { headers },
    );
  }
  // תאימות ללקוחות v191.
  if (!wantsPaged(url)) return Response.json(f.items.slice(0, 16).map(publicItem), { headers });
  const limitRaw = Number(url.searchParams.get("limit") || "20");
  const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
  const from = parseIsraelDateTime(url.searchParams.get("from") || "", "from");
  const to = parseIsraelDateTime(url.searchParams.get("to") || "", "to");
  let items = f.items;
  if (from != null) items = items.filter((it) => (it.time || 0) >= from);
  if (to != null) items = items.filter((it) => (it.time || 0) <= to);
  items = applyBefore(items, url.searchParams.get("before") || "");
  if (!items.length && f.pending) return unavailable();
  const page = items.slice(0, limit);
  const hasMore = items.length > page.length || (f.pending && page.length > 0);
  return Response.json(
    { items: page.map(publicItem), nextCursor: hasMore ? cursorOf(page[page.length - 1]) : null, hasMore, count: page.length, total: items.length },
    { headers: f.pending ? NO_STORE : headers },
  );
}

function wantsPaged(url: URL): boolean {
  const p = url.searchParams;
  return ["limit", "before", "from", "to", "paged"].some((k) => p.has(k));
}

// v197: משלים מצב אימות אמיתי לעדכונים ישנים שנשמרו לפני שהשדה נוסף.
const verifyCache = new Map<string, { at: number; verified: boolean | null }>();
async function verifyResponse(handle: string): Promise<Response> {
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return Response.json({ verified: null }, { status: 400 });
  const key = handle.toLowerCase();
  const hit = verifyCache.get(key);
  let verified: boolean | null = null;
  if (hit && Date.now() - hit.at < 6 * 3600_000) verified = hit.verified;
  else {
    const known = live.items.find((it) => String(it.handle || "").toLowerCase() === key && typeof it.verified === "boolean");
    if (known) verified = known.verified!;
    else {
      try {
        const res = await fetch("https://api.fxtwitter.com/" + encodeURIComponent(handle), {
          headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) {
          const data = (await res.json()) as { user?: { screen_name?: string; verification?: { verified?: boolean } } };
          const u = data?.user;
          if (u && String(u.screen_name || "").toLowerCase() === key && typeof u.verification?.verified === "boolean") verified = u.verification.verified;
        }
      } catch {
        /* אין מידע: לא מציגים סמל אימות */
      }
    }
    if (typeof verified === "boolean") {
      if (verifyCache.size > 300) verifyCache.clear();
      verifyCache.set(key, { at: Date.now(), verified });
    }
  }
  return Response.json({ verified }, { headers: typeof verified === "boolean" ? { "cache-control": "public, max-age=300, s-maxage=3600" } : NO_STORE });
}

// גיבוי להזרמת סרטוני X כשה-service worker עדיין אינו פעיל.
async function streamVideoResponse(request: Request, raw: string): Promise<Response> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "video.twimg.com" ||
    url.port ||
    url.username ||
    url.password ||
    !url.pathname.toLowerCase().endsWith(".mp4")
  ) {
    return new Response("Bad request", { status: 400 });
  }
  const headers: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) {
    if (!/^bytes=\d*-\d*$/.test(range)) return new Response("Bad range", { status: 416 });
    headers.range = range;
  }
  try {
    const upstream = await fetch(url.href, {
      method: "GET",
      headers,
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: request.signal,
    });
    const out = new Headers({ "cache-control": upstream.ok ? "public, max-age=3600" : "no-store" });
    for (const k of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(k);
      if (v) out.set(k, v);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch {
    return new Response("Video unavailable", { status: 502, headers: { "cache-control": "no-store" } });
  }
}

export const Route = createFileRoute("/api/x-list")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = { "cache-control": "public, max-age=15, stale-while-revalidate=60" };
        const url = new URL(request.url);
        try {
          if (url.searchParams.has("stream")) {
            return await streamVideoResponse(request, url.searchParams.get("stream") || "");
          }
          if (url.searchParams.has("verify")) {
            bindSharedCache();
            return await verifyResponse(url.searchParams.get("verify") || "");
          }
          bindSharedCache();
          const feed = url.searchParams.has("feed");
          const paged = wantsPaged(url) || feed;
          let archive: ArchiveItem[];
          if (feed) {
            const arch = await loadArchive(false, true);
            if (!arch.length) return await liveResponse(request, url);
            scheduleArchiveRefresh(request);
            scheduleMetaEnrich(request);
          }
          // v192: גם הנתיב הלא-מדורג עובר לפיד החי כשאין ארכיון.
          if (!paged && !(cache && Date.now() - cache.at < 40_000)) {
            const arch = await loadArchive(false, true);
            if (!arch.length) return await liveResponse(request, url);
          }
          if (paged) {
            // v183: קריאה מדורגת/מסוננת לא מחכה לרענון מ-X (שנכשל/נתקע לעיתים קרובות על 429 ו-timeout).
            // מגישים מיד מהארכיון ב-Blob, והרענון רץ ברקע ובוויסות.
            archive = await loadArchive(false, true);
            if (!archive.length && !blobSuspended() && !feed) {
              const snap = await readSnapshot();
              archive = (Array.isArray(snap) ? snap : []).map((it) => ({
                ...it,
                src: sanitizeText(it.text || ""),
                text: it.text,
              }));
            }
            if (!archive.length) {
              // v191: הארכיון לא זמין או ריק — נופלים לרשימה החיה המתורגמת, כדי שלשונית העדכונים לא תהיה ריקה.
              return await liveResponse(request, url);
            } else if (!feed) {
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
            return await liveResponse(request, url);
          }

          const limitRaw = Number(url.searchParams.get("limit") || "20");
          const limit = feed ? FEED_MAX : Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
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
          // v192: בפיד המלא מהארכיון משלימים תרגום חסר רק לראש; את השאר משלים הרענון ברקע.
          const syncPart = feed ? page.slice(0, 20) : page;
          const repaired = [
            ...(await translateArchiveItems(
              syncPart.map((it) => ({ ...it })),
              archive,
            )),
            ...page.slice(syncPart.length),
          ];
          return Response.json(
            {
              items: repaired.map(publicItem),
              nextCursor,
              hasMore,
              count: page.length,
              total: items.length + (before ? 0 : 0),
            },
            { headers: feed ? { "cache-control": CDN_FULL } : headers },
          );
        } catch {
          if (url.searchParams.has("feed")) return liveResponse(request, url).catch(unavailable);
          if (!wantsPaged(url)) {
            const snap = await readSnapshot();
            if (cache?.items?.length) return Response.json(cache.items, { headers });
            if (Array.isArray(snap) && snap.length) return Response.json(snap, { headers });
            return liveResponse(request, url).catch(unavailable);
          }
          return liveResponse(request, url).catch(unavailable);
        }
      },
    },
  },
});
