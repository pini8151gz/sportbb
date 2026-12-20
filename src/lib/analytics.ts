import { getSql } from "@/lib/db";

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

export async function ingestHits(sidRaw: string, vidRaw: string, events: HitEvent[]) {
  const sid = clip(sidRaw, 64);
  const vid = clip(vidRaw, 64);
  if (sid.length < 8 || !Array.isArray(events) || !events.length) return { ok: false };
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

export async function loadDashboard() {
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
