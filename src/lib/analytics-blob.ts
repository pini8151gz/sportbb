/**
 * v179: אחסון אנליטיקה ב-Vercel Blob (פרטי) כשאין DATABASE_URL.
 * כל שליחה של /api/hit נשמרת כקובץ JSON נפרד תחת analytics/events/YYYY-MM-DD/,
 * כך שאין דריסה בין בקשות מקבילות. הדשבורד קורא את הקבצים ומרכיב את אותה תבנית נתונים.
 */

export type StoredEvent = {
  ts: number;
  sid: string;
  vid: string;
  kind: string;
  path: string;
  label: string;
  dur: number;
  ref: string;
  device: string;
  pwa: boolean;
};

const API = "https://vercel.com/api/blob";
const API_VERSION = "13";
const PREFIX = "analytics/events/";

export function blobConfigured(): boolean {
  return !!process.env.BLOB_READ_WRITE_TOKEN?.trim();
}

function token(): string {
  return (process.env.BLOB_READ_WRITE_TOKEN || "").trim();
}

function authHeaders(): Record<string, string> {
  return { authorization: "Bearer " + token(), "x-api-version": API_VERSION };
}

/*
 * v191: מפסק לחסימת החנות. ב-29.12.2026 ‏Vercel חסם את sportbb-analytics (חריגה ממכסת Hobby):
 * קריאה וכתיבה מחזירות 403, ורק list עובד. אחרי 403 מפסיקים לפנות ל-Blob לזמן קצוב,
 * כדי לא לבזבז פעולות ולא להאט בקשות, ואז בודקים שוב פעם אחת.
 */
const BLOCK_COOLDOWN_MS = 10 * 60_000;
let blobBlockedUntil = 0;

export function blobSuspended(): boolean {
  return Date.now() < blobBlockedUntil;
}

function noteBlobStatus(status: number): void {
  if (status === 403) blobBlockedUntil = Date.now() + BLOCK_COOLDOWN_MS;
  else if (status >= 200 && status < 300) blobBlockedUntil = 0;
}

/* כתיבות מווסתות: אותו קובץ נכתב לכל היותר פעם ב-BLOB_WRITE_MIN_GAP_MS, והכתיבה האחרונה נשמרת ונכתבת אחר כך. */
export const BLOB_WRITE_MIN_GAP_MS = 10 * 60_000;
const lastWriteAt = new Map<string, number>();
const pendingWrites = new Map<string, unknown>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flushPendingWrites(): Promise<void> {
  flushTimer = null;
  if (blobSuspended()) {
    pendingWrites.clear();
    return;
  }
  const now = Date.now();
  let nextIn = Infinity;
  for (const [pathname, data] of [...pendingWrites]) {
    const last = lastWriteAt.get(pathname) || 0;
    const wait = last + BLOB_WRITE_MIN_GAP_MS - now;
    if (wait > 0) {
      nextIn = Math.min(nextIn, wait);
      continue;
    }
    pendingWrites.delete(pathname);
    lastWriteAt.set(pathname, now);
    try {
      await blobPutJson(pathname, data);
    } catch {
      /* לא קריטי */
    }
  }
  if (pendingWrites.size && Number.isFinite(nextIn)) scheduleFlush(nextIn);
}

function scheduleFlush(ms: number): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushPendingWrites().catch(() => undefined);
  }, Math.max(1000, ms));
  (flushTimer as unknown as { unref?: () => void }).unref?.();
}

/**
 * כתיבה מווסתת ולא זורקת: אם הקובץ נכתב לאחרונה, הערך החדש נשמר בזיכרון וייכתב כשיעבור המרווח.
 * מחזירה true אם נכתב עכשיו.
 */
export async function blobPutJsonThrottled(pathname: string, data: unknown): Promise<boolean> {
  if (!blobConfigured() || blobSuspended()) return false;
  const now = Date.now();
  const last = lastWriteAt.get(pathname) || 0;
  if (now - last < BLOB_WRITE_MIN_GAP_MS) {
    pendingWrites.set(pathname, data);
    scheduleFlush(last + BLOB_WRITE_MIN_GAP_MS - now);
    return false;
  }
  pendingWrites.delete(pathname);
  lastWriteAt.set(pathname, now);
  try {
    await blobPutJson(pathname, data);
    return true;
  } catch {
    return false;
  }
}

export function israelDay(ts: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

export async function blobPutJson(pathname: string, data: unknown): Promise<void> {
  const params = new URLSearchParams({ pathname });
  const res = await fetch(API + "/?" + params.toString(), {
    method: "PUT",
    headers: {
      ...authHeaders(),
      "x-vercel-blob-access": "private",
      "x-add-random-suffix": "0",
      "x-allow-overwrite": "1",
      "x-content-type": "application/json",
      "x-cache-control-max-age": "0",
    },
    body: JSON.stringify(data),
  });
  noteBlobStatus(res.status);
  if (!res.ok) throw new Error("blob put " + res.status);
}

const knownUrls = new Map<string, string>();
// v192: קריאה תקועה מ-Blob לא תעכב את הבקשה בלי הגבלה.
const READ_TIMEOUT_MS = 8000;

export async function blobGetJson<T>(urlOrPath: string): Promise<T | null> {
  if (blobSuspended()) return null;
  let url = urlOrPath;
  if (!/^https?:/.test(url)) {
    // v191: כתובת של קובץ פרטי קבועה, אז head נשמר בזיכרון ולא נקרא שוב (חוסך פעולה פשוטה בכל קריאה).
    const known = knownUrls.get(urlOrPath);
    const meta = known || (await blobHead(urlOrPath));
    if (!meta) return null;
    knownUrls.set(urlOrPath, meta);
    url = meta;
  }
  const u = new URL(url);
  u.searchParams.set("cache", "0");
  const res = await fetch(u, { headers: { authorization: "Bearer " + token() }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  noteBlobStatus(res.status);
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function blobHead(pathname: string): Promise<string | null> {
  if (blobSuspended()) return null;
  const res = await fetch(API + "?" + new URLSearchParams({ url: pathname }).toString(), {
    headers: authHeaders(),
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  noteBlobStatus(res.status);
  if (!res.ok) return null;
  const j = (await res.json()) as { url?: string };
  return j.url || null;
}

export type BlobItem = { url: string; pathname: string; uploadedAt: string };

export async function blobList(prefix: string): Promise<BlobItem[]> {
  if (blobSuspended()) throw new Error("blob suspended");
  const out: BlobItem[] = [];
  let cursor = "";
  for (let i = 0; i < 200; i++) {
    const q = new URLSearchParams({ prefix, limit: "1000" });
    if (cursor) q.set("cursor", cursor);
    const res = await fetch(API + "?" + q.toString(), { headers: authHeaders(), signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (!res.ok) throw new Error("blob list " + res.status);
    const j = (await res.json()) as { blobs?: BlobItem[]; cursor?: string; hasMore?: boolean };
    out.push(...(j.blobs || []));
    if (!j.hasMore || !j.cursor) break;
    cursor = j.cursor;
  }
  return out;
}

export async function blobStoreEvents(events: StoredEvent[]): Promise<void> {
  if (!events.length) return;
  const day = israelDay(events[0].ts);
  const name =
    PREFIX + day + "/" + events[0].ts + "-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12) + ".json";
  await blobPutJson(name, events);
}

let cache: { at: number; events: StoredEvent[] } | null = null;

export async function blobLoadEvents(): Promise<StoredEvent[]> {
  if (cache && Date.now() - cache.at < 15_000) return cache.events;
  const blobs = await blobList(PREFIX);
  const events: StoredEvent[] = [];
  const queue = blobs.slice();
  const workers = Array.from({ length: 16 }, async () => {
    while (queue.length) {
      const b = queue.shift();
      if (!b) break;
      const data = await blobGetJson<StoredEvent[]>(b.url);
      if (Array.isArray(data)) events.push(...data);
    }
  });
  await Promise.all(workers);
  cache = { at: Date.now(), events };
  return events;
}
