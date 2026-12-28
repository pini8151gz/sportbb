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
  if (!res.ok) throw new Error("blob put " + res.status);
}

export async function blobGetJson<T>(urlOrPath: string): Promise<T | null> {
  let url = urlOrPath;
  if (!/^https?:/.test(url)) {
    const meta = await blobHead(urlOrPath);
    if (!meta) return null;
    url = meta;
  }
  const u = new URL(url);
  u.searchParams.set("cache", "0");
  const res = await fetch(u, { headers: { authorization: "Bearer " + token() } });
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function blobHead(pathname: string): Promise<string | null> {
  const res = await fetch(API + "?" + new URLSearchParams({ url: pathname }).toString(), {
    headers: authHeaders(),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { url?: string };
  return j.url || null;
}

export type BlobItem = { url: string; pathname: string; uploadedAt: string };

export async function blobList(prefix: string): Promise<BlobItem[]> {
  const out: BlobItem[] = [];
  let cursor = "";
  for (let i = 0; i < 200; i++) {
    const q = new URLSearchParams({ prefix, limit: "1000" });
    if (cursor) q.set("cursor", cursor);
    const res = await fetch(API + "?" + q.toString(), { headers: authHeaders() });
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
