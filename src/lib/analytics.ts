import { getSql } from "@/lib/db";
import {
  blobConfigured,
  blobLoadEvents,
  blobStoreEvents,
  israelDay,
  type StoredEvent,
} from "@/lib/analytics-blob";

const STORE_HITS_IN_BLOB = false;

const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, n);

export type HitEvent = {
  kind?: string;
  path?: string;
  label?: string;
  dur?: number;
  ref?: string;
  device?: string;
  pwa?: boolean;
};

function dbConfigured(): boolean {
  return !!process.env.DATABASE_URL?.trim();
}

export async function ingestHits(sidRaw: string, vidRaw: string, events: HitEvent[]) {
  const sid = clip(sidRaw, 64);
  const vid = clip(vidRaw, 64);
  if (sid.length < 8 || !Array.isArray(events) || !events.length) return { ok: false };
  if (!dbConfigured()) {
    // v179: בלי DATABASE_URL — שומרים ב-Vercel Blob (PGLite לא עולה ב-Vercel).
    if (!blobConfigured()) return { ok: false, stored: false };
    // v191: מדידת הכניסות של האתר עברה ל-Vercel Web Analytics (הופעל 29.12.2026).
    // כל /api/hit כתב קובץ Blob נפרד, כולל פעימת "beat" כל 15 שניות מכל גולש — זה היה הצרכן העיקרי
    // של פעולות הכתיבה, והחנות נחסמה על חריגה ממכסת Hobby. לכן לא כותבים יותר אירועים ל-Blob.
    if (!STORE_HITS_IN_BLOB) return { ok: true, stored: false };
    const now = Date.now();
    const stored: StoredEvent[] = events.slice(0, 40).map((ev) => ({
      ts: now,
      sid,
      vid,
      kind: clip(ev.kind, 24) || "page",
      path: clip(ev.path, 80),
      label: clip(ev.label, 80),
      dur: Math.max(0, Math.min(86400, Number(ev.dur) || 0)),
      ref: clip(ev.ref, 80),
      device: clip(ev.device, 24),
      pwa: !!ev.pwa,
    }));
    await blobStoreEvents(stored);
    return { ok: true };
  }
  const sql = await getSql();
  const rows = events.slice(0, 40);
  let extraDur = 0;
  let landing = "";
  let device = "";
  let ref = "";
  let pwa = false;
  for (const ev of rows) {
    const kind = clip(ev.kind, 24) || "page";
    const path = clip(ev.path, 80);
    const label = clip(ev.label, 80);
    const dur = Math.max(0, Math.min(86400, Number(ev.dur) || 0));
    extraDur += dur;
    device = clip(ev.device, 24) || device;
    ref = clip(ev.ref, 80) || ref;
    pwa = pwa || !!ev.pwa;
    if (!landing && path) landing = path;
    await sql`
      insert into analytics_events (sid, vid, kind, path, label, dur, ref, device, pwa)
      values (${sid}, ${vid}, ${kind}, ${path}, ${label}, ${dur}, ${ref}, ${device}, ${pwa})
    `;
  }
  const existing = await sql<{ sid: string }>`select sid from analytics_sessions where sid = ${sid} limit 1`;
  if (existing.length) {
    await sql`
      update analytics_sessions
      set last_ts = now(),
          beats = beats + ${rows.length},
          dur = dur + ${extraDur},
          device = case when device = '' then ${device} else device end,
          ref = case when ref = '' then ${ref} else ref end,
          pwa = pwa or ${pwa}
      where sid = ${sid}
    `;
  } else {
    await sql`
      insert into analytics_sessions (sid, vid, beats, dur, device, ref, pwa, landing)
      values (${sid}, ${vid}, ${rows.length}, ${extraDur}, ${device}, ${ref}, ${pwa}, ${landing})
    `;
  }
  return { ok: true };
}

const PATH_HE: Record<string, string> = {
  home: "בית",
  results: "תוצאות",
  stats: "טבלה",
  featured: "כותרות",
  abroad: "ישראלים באירופה",
  match: "משחק",
  updates: "עדכונים",
};

function hePath(path: string) {
  const raw = String(path || "").replace(/^#/, "");
  const n = raw.split("/")[0] || "home";
  if (n === "match") return "משחק";
  return PATH_HE[n] || n || "בית";
}

export async function loadDashboard(): Promise<DashboardStats> {
  if (!dbConfigured()) {
    const events = blobConfigured() ? await blobLoadEvents() : [];
    return dashboardFromEvents(events);
  }
  const sql = await getSql();
  const [kpis] = await sql<{
    pages_all: number;
    sessions_all: number;
    visitors_all: number;
    seconds_all: number;
    pages_day: number;
    sessions_day: number;
    visitors_day: number;
    seconds_day: number;
    pages_week: number;
    sessions_week: number;
    visitors_week: number;
    seconds_week: number;
  }>`
    select
      count(*) filter (where kind = 'page')::int as pages_all,
      count(distinct sid)::int as sessions_all,
      count(distinct vid)::int as visitors_all,
      coalesce(sum(dur),0)::int as seconds_all,
      count(*) filter (where kind = 'page' and ts > now() - interval '1 day')::int as pages_day,
      count(distinct sid) filter (where ts > now() - interval '1 day')::int as sessions_day,
      count(distinct vid) filter (where ts > now() - interval '1 day')::int as visitors_day,
      coalesce(sum(dur) filter (where ts > now() - interval '1 day'),0)::int as seconds_day,
      count(*) filter (where kind = 'page' and ts > now() - interval '7 day')::int as pages_week,
      count(distinct sid) filter (where ts > now() - interval '7 day')::int as sessions_week,
      count(distinct vid) filter (where ts > now() - interval '7 day')::int as visitors_week,
      coalesce(sum(dur) filter (where ts > now() - interval '7 day'),0)::int as seconds_week
    from analytics_events
  `;

  const avg = await sql<{ avg_dur: number; pwa: number; total: number }>`
    select
      coalesce(avg(dur),0)::int as avg_dur,
      count(*) filter (where pwa)::int as pwa,
      count(*)::int as total
    from analytics_sessions
  `;

  const days = await sql<{ day: string; sessions: number; pages: number; seconds: number }>`
    select to_char(date_trunc('day', ts), 'YYYY-MM-DD') as day,
           count(distinct sid)::int as sessions,
           count(*) filter (where kind = 'page')::int as pages,
           coalesce(sum(dur),0)::int as seconds
    from analytics_events
    where ts > now() - interval '14 day'
    group by 1
    order by 1
  `;

  const hours = await sql<{ hour: string; sessions: number }>`
    select to_char(date_trunc('hour', ts), 'HH24:00') as hour,
           count(distinct sid)::int as sessions
    from analytics_events
    where ts > now() - interval '1 day'
    group by 1
    order by 1
  `;

  const pages = await sql<{ path: string; views: number; people: number }>`
    select path, count(*)::int as views, count(distinct sid)::int as people
    from analytics_events
    where kind = 'page' and ts > now() - interval '14 day'
    group by path
    order by views desc
    limit 20
  `;

  const matches = await sql<{ label: string; views: number }>`
    select label, count(*)::int as views
    from analytics_events
    where kind in ('match','page') and (path like 'match%' or path like '#match%' or kind = 'match')
      and label <> ''
      and ts > now() - interval '14 day'
    group by label
    order by views desc
    limit 15
  `;

  const devices = await sql<{ device: string; sessions: number; seconds: number }>`
    select coalesce(nullif(device,''),'לא ידוע') as device,
           count(*)::int as sessions,
           coalesce(sum(dur),0)::int as seconds
    from analytics_sessions
    group by 1
    order by sessions desc
  `;

  const refs = await sql<{ ref: string; sessions: number }>`
    select coalesce(nullif(ref,''),'ישיר / לא ידוע') as ref,
           count(*)::int as sessions
    from analytics_sessions
    group by 1
    order by sessions desc
    limit 15
  `;

  const shares = await sql<{ label: string; n: number }>`
    select coalesce(nullif(label,''),'שיתוף') as label, count(*)::int as n
    from analytics_events
    where kind = 'share'
    group by 1
    order by n desc
    limit 10
  `;

  const recent = await sql<{
    ts: string;
    kind: string;
    path: string;
    label: string;
    device: string;
    dur: number;
  }>`
    select to_char(ts, 'YYYY-MM-DD HH24:MI') as ts, kind, path, label, device, dur
    from analytics_events
    order by id desc
    limit 40
  `;

  return {
    kpis: kpis || {
      pages_all: 0, sessions_all: 0, visitors_all: 0, seconds_all: 0,
      pages_day: 0, sessions_day: 0, visitors_day: 0, seconds_day: 0,
      pages_week: 0, sessions_week: 0, visitors_week: 0, seconds_week: 0,
    },
    avgDur: avg[0]?.avg_dur || 0,
    pwa: avg[0]?.pwa || 0,
    sessTotal: avg[0]?.total || 0,
    days,
    hours,
    pages: pages.map((p) => ({ ...p, name: hePath(p.path) })),
    matches,
    devices,
    refs,
    shares,
    recent: recent.map((r) => ({ ...r, name: hePath(r.path) })),
  };
}

export type DashboardStats = {
  kpis: {
    pages_all: number; sessions_all: number; visitors_all: number; seconds_all: number;
    pages_day: number; sessions_day: number; visitors_day: number; seconds_day: number;
    pages_week: number; sessions_week: number; visitors_week: number; seconds_week: number;
  };
  avgDur: number;
  pwa: number;
  sessTotal: number;
  days: { day: string; sessions: number; pages: number; seconds: number }[];
  hours: { hour: string; sessions: number }[];
  pages: { path: string; views: number; people: number; name: string }[];
  matches: { label: string; views: number }[];
  devices: { device: string; sessions: number; seconds: number }[];
  refs: { ref: string; sessions: number }[];
  shares: { label: string; n: number }[];
  recent: { ts: string; kind: string; path: string; label: string; device: string; dur: number; name: string }[];
};

function israelHour(ts: number): string {
  return (
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date(ts)) +
    ":00"
  ).replace(/^24:/, "00:");
}

function israelStamp(ts: number): string {
  const d = israelDay(ts);
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts));
  return d + " " + hm.replace(/^24:/, "00:");
}

/** אותם חישובים כמו שאילתות ה-SQL, על אירועים שנשמרו ב-Blob. ימים לפי שעון ישראל. */
export function dashboardFromEvents(all: StoredEvent[]): DashboardStats {
  const now = Date.now();
  const evs = all.filter((e) => e && typeof e.ts === "number");
  const win = (ms: number) => evs.filter((e) => e.ts > now - ms);
  const day = win(86400e3);
  const week = win(7 * 86400e3);
  const uniq = (arr: StoredEvent[], k: "sid" | "vid") => new Set(arr.map((e) => e[k]).filter(Boolean)).size;
  const pages = (arr: StoredEvent[]) => arr.filter((e) => e.kind === "page").length;
  const secs = (arr: StoredEvent[]) => arr.reduce((n, e) => n + (Number(e.dur) || 0), 0);

  type Sess = { sid: string; vid: string; first: number; device: string; ref: string; pwa: boolean; dur: number };
  const sessions = new Map<string, Sess>();
  for (const e of [...evs].sort((a, b) => a.ts - b.ts)) {
    const s = sessions.get(e.sid);
    if (!s) {
      sessions.set(e.sid, { sid: e.sid, vid: e.vid, first: e.ts, device: e.device || "", ref: e.ref || "", pwa: !!e.pwa, dur: Number(e.dur) || 0 });
    } else {
      if (!s.device && e.device) s.device = e.device;
      if (!s.ref && e.ref) s.ref = e.ref;
      s.pwa = s.pwa || !!e.pwa;
      s.dur += Number(e.dur) || 0;
    }
  }
  const sess = [...sessions.values()];

  const dayMap = new Map<string, { day: string; sids: Set<string>; pages: number; seconds: number }>();
  for (const e of evs.filter((e) => e.ts > now - 14 * 86400e3)) {
    const d = israelDay(e.ts);
    const row = dayMap.get(d) || { day: d, sids: new Set<string>(), pages: 0, seconds: 0 };
    row.sids.add(e.sid);
    if (e.kind === "page") row.pages++;
    row.seconds += Number(e.dur) || 0;
    dayMap.set(d, row);
  }
  const days = [...dayMap.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((r) => ({ day: r.day, sessions: r.sids.size, pages: r.pages, seconds: r.seconds }));

  const hourMap = new Map<string, Set<string>>();
  for (const e of day) {
    const h = israelHour(e.ts);
    if (!hourMap.has(h)) hourMap.set(h, new Set());
    hourMap.get(h)!.add(e.sid);
  }
  const hours = [...hourMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([hour, s]) => ({ hour, sessions: s.size }));

  const pageMap = new Map<string, { views: number; sids: Set<string> }>();
  for (const e of evs.filter((e) => e.kind === "page" && e.ts > now - 14 * 86400e3)) {
    const r = pageMap.get(e.path) || { views: 0, sids: new Set<string>() };
    r.views++;
    r.sids.add(e.sid);
    pageMap.set(e.path, r);
  }
  const pagesOut = [...pageMap.entries()]
    .map(([path, r]) => ({ path, views: r.views, people: r.sids.size, name: hePath(path) }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 20);

  const matchMap = new Map<string, number>();
  for (const e of evs) {
    if ((e.kind === "match" || e.kind === "page") && (e.path.startsWith("match") || e.path.startsWith("#match")) && e.label && e.ts > now - 14 * 86400e3)
      matchMap.set(e.label, (matchMap.get(e.label) || 0) + 1);
  }
  const matches = [...matchMap.entries()].map(([label, views]) => ({ label, views })).sort((a, b) => b.views - a.views).slice(0, 15);

  const devMap = new Map<string, { sessions: number; seconds: number }>();
  const refMap = new Map<string, number>();
  for (const s of sess) {
    const d = s.device || "לא ידוע";
    const r = devMap.get(d) || { sessions: 0, seconds: 0 };
    r.sessions++;
    r.seconds += s.dur;
    devMap.set(d, r);
    const rf = s.ref || "ישיר / לא ידוע";
    refMap.set(rf, (refMap.get(rf) || 0) + 1);
  }
  const devices = [...devMap.entries()].map(([device, r]) => ({ device, ...r })).sort((a, b) => b.sessions - a.sessions);
  const refs = [...refMap.entries()].map(([ref, n]) => ({ ref, sessions: n })).sort((a, b) => b.sessions - a.sessions).slice(0, 15);

  const shareMap = new Map<string, number>();
  for (const e of evs.filter((e) => e.kind === "share")) {
    const l = e.label || "שיתוף";
    shareMap.set(l, (shareMap.get(l) || 0) + 1);
  }
  const shares = [...shareMap.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n).slice(0, 10);

  const recent = [...evs]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 40)
    .map((e) => ({ ts: israelStamp(e.ts), kind: e.kind, path: e.path, label: e.label, device: e.device, dur: e.dur, name: hePath(e.path) }));

  return {
    kpis: {
      pages_all: pages(evs), sessions_all: uniq(evs, "sid"), visitors_all: uniq(evs, "vid"), seconds_all: secs(evs),
      pages_day: pages(day), sessions_day: uniq(day, "sid"), visitors_day: uniq(day, "vid"), seconds_day: secs(day),
      pages_week: pages(week), sessions_week: uniq(week, "sid"), visitors_week: uniq(week, "vid"), seconds_week: secs(week),
    },
    avgDur: sess.length ? Math.round(sess.reduce((n, s) => n + s.dur, 0) / sess.length) : 0,
    pwa: sess.filter((s) => s.pwa).length,
    sessTotal: sess.length,
    days,
    hours,
    pages: pagesOut,
    matches,
    devices,
    refs,
    shares,
    recent,
  };
}
