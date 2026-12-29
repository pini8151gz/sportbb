/*
 * v192: מטמון משותף בין מופעי הפונקציה — Vercel Runtime Cache (כלול ב-Hobby, בלי הקמה ובלי קשר ל-Blob).
 * הגישה זהה לזו של getCache()/waitUntil() בחבילה @vercel/functions: קודם הקשר של הבקשה, ואז משתני הסביבה.
 * כל כשל נבלע ומוחזר null — הקוד הקורא ממשיך עם זיכרון המופע.
 * מכסת Hobby: ‏200K יחידות כתיבה ו-1M יחידות קריאה בחודש (יחידה = 8KB), ולכן הנתונים דחוסים.
 */

const nodeMod = <T>(id: string): T => (process as unknown as { getBuiltinModule: (id: string) => T }).getBuiltinModule(id);
type Zlib = { gzipSync: (b: Buffer) => Buffer; gunzipSync: (b: Buffer) => Buffer };

type RuntimeCache = {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown, options?: { ttl?: number; name?: string }) => Promise<void>;
  delete: (key: string) => Promise<void>;
};
type VercelCtx = { cache?: RuntimeCache; waitUntil?: (p: Promise<unknown>) => void };

const CTX = Symbol.for("@vercel/request-context");
const OP_TIMEOUT_MS = 1200;

function vercelCtx(): VercelCtx {
  try {
    const holder = (globalThis as unknown as Record<symbol, { get?: () => VercelCtx | undefined } | undefined>)[CTX];
    return holder?.get?.() || {};
  } catch {
    return {};
  }
}

/** מאריך את חיי המופע עד לסיום משימת רקע. מחזיר false אם אין תמיכה. */
export function vercelWaitUntil(task: Promise<unknown>): boolean {
  try {
    const ctx = vercelCtx();
    if (typeof ctx.waitUntil === "function") {
      ctx.waitUntil(task);
      return true;
    }
  } catch {
    /* ממשיכים בלעדיו */
  }
  return false;
}

let envCache: RuntimeCache | null | undefined;
function fromEnv(): RuntimeCache | null {
  if (envCache !== undefined) return envCache;
  envCache = null;
  const endpoint = process.env.RUNTIME_CACHE_ENDPOINT;
  const raw = process.env.RUNTIME_CACHE_HEADERS;
  if (!endpoint || !raw || process.env.RUNTIME_CACHE_DISABLE_BUILD_CACHE === "true") return null;
  let headers: Record<string, string>;
  try {
    headers = JSON.parse(raw) as Record<string, string>;
  } catch {
    return null;
  }
  envCache = {
    get: async (key) => {
      const res = await fetch(endpoint + key, { headers, signal: AbortSignal.timeout(OP_TIMEOUT_MS) });
      if (res.status !== 200 || res.headers.get("x-vercel-cache-state") !== "fresh") return null;
      return res.json();
    },
    set: async (key, value, options) => {
      const res = await fetch(endpoint + key, {
        method: "POST",
        headers: {
          ...headers,
          ...(options?.ttl ? { "x-vercel-revalidate": String(options.ttl) } : {}),
          ...(options?.name ? { "x-vercel-cache-item-name": options.name } : {}),
        },
        body: JSON.stringify(value),
        signal: AbortSignal.timeout(OP_TIMEOUT_MS),
      });
      if (res.status !== 200) throw new Error("cache set " + res.status);
    },
    delete: async (key) => {
      await fetch(endpoint + key, { method: "DELETE", headers, signal: AbortSignal.timeout(OP_TIMEOUT_MS) });
    },
  };
  return envCache;
}

// נקשר בהקשר הבקשה, כדי שגם משימות רקע ישתמשו בו.
let bound: RuntimeCache | null = null;
export function bindSharedCache(): boolean {
  bound = vercelCtx().cache || bound || fromEnv();
  return Boolean(bound);
}
export function sharedCacheAvailable(): boolean {
  return Boolean(bound) && Date.now() >= offUntil;
}

let offUntil = 0;
let failures = 0;
function noteFailure(op: string) {
  if (++failures >= 3) {
    failures = 0;
    offUntil = Date.now() + 5 * 60_000;
    console.error("shared-cache paused after failures:", op);
  }
}

const hashKey = (name: string) => "sportbb$" + nodeMod<{ hash: (a: string, d: string) => string }>("node:crypto").hash("sha256", name);

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error("timeout")), OP_TIMEOUT_MS + 200);
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

export async function sharedGet<T>(name: string): Promise<T | null> {
  if (!bound || !sharedCacheAvailable()) return null;
  try {
    const v = (await withTimeout(bound.get(hashKey(name)))) as { z?: string } | null | undefined;
    failures = 0;
    if (!v || typeof v.z !== "string") return null;
    return JSON.parse(nodeMod<Zlib>("node:zlib").gunzipSync(Buffer.from(v.z, "base64")).toString("utf8")) as T;
  } catch {
    noteFailure("get");
    return null;
  }
}

export async function sharedSet(name: string, value: unknown, ttlSec: number): Promise<boolean> {
  if (!bound || !sharedCacheAvailable()) return false;
  try {
    const z = nodeMod<Zlib>("node:zlib").gzipSync(Buffer.from(JSON.stringify(value), "utf8")).toString("base64");
    await withTimeout(bound.set(hashKey(name), { z }, { ttl: ttlSec, name }));
    failures = 0;
    return true;
  } catch {
    noteFailure("set");
    return false;
  }
}

export async function sharedDel(name: string): Promise<void> {
  if (!bound || !sharedCacheAvailable()) return;
  try {
    await withTimeout(bound.delete(hashKey(name)));
  } catch {
    noteFailure("del");
  }
}
