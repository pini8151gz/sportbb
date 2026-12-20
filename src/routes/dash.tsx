import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { loadDashboard } from "@/lib/analytics";
import { useEffect, useState } from "react";

const DASH_KEY = "bb-live-k7";
type Stats = Awaited<ReturnType<typeof loadDashboard>>;

const getDash = createServerFn({ method: "GET" })
  .validator((d: unknown) => ({ k: String((d as { k?: string })?.k || "") }))
  .handler(async ({ data }) => {
    if (data.k !== DASH_KEY) return { ok: false as const, stats: null };
    const stats = await loadDashboard();
    if (process.env.DATABASE_URL) return { ok: true as const, stats };
    const live = await fetchLiveStats();
    return { ok: true as const, stats: live || stats };
  });

async function fetchLiveStats(): Promise<Stats | null> {
  try {
    const res = await fetch("https://sportbblive.com/dash?k=" + DASH_KEY, {
      headers: { "user-agent": "sportbb-dash" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const k = html.match(
      /pages_all:(\d+),sessions_all:(\d+),visitors_all:(\d+),seconds_all:(\d+),pages_day:(\d+),sessions_day:(\d+),visitors_day:(\d+),seconds_day:(\d+),pages_week:(\d+),sessions_week:(\d+),visitors_week:(\d+),seconds_week:(\d+)/,
    );
    if (!k) return null;
    const n = (i: number) => Number(k[i]);
    const days = [...html.matchAll(/\{day:"(\d{4}-\d{2}-\d{2})",sessions:(\d+),pages:(\d+),seconds:(\d+)\}/g)].map((m) => ({
      day: m[1],
      sessions: Number(m[2]),
      pages: Number(m[3]),
      seconds: Number(m[4]),
    }));
    const pages = [...html.matchAll(/\{path:"([^"]*)",views:(\d+),people:(\d+),name:"([^"]*)"\}/g)].map((m) => ({
      path: m[1],
      views: Number(m[2]),
      people: Number(m[3]),
      name: m[4] === "updates" ? "עדכונים" : m[4],
    }));
    const devices = [...html.matchAll(/\{device:"([^"]*)",sessions:(\d+),seconds:(\d+)\}/g)].map((m) => ({
      device: m[1],
      sessions: Number(m[2]),
      seconds: Number(m[3]),
    }));
    const refs = [...html.matchAll(/\{ref:"([^"]*)",sessions:(\d+)\}/g)].map((m) => ({
      ref: m[1],
      sessions: Number(m[2]),
    }));
    const recent = [...html.matchAll(/\{ts:"([^"]*)",kind:"([^"]*)",path:"([^"]*)",label:"([^"]*)",device:"([^"]*)",dur:(\d+),name:"([^"]*)"\}/g)].map((m) => ({
      ts: m[1],
      kind: m[2],
      path: m[3],
      label: m[4],
      device: m[5],
      dur: Number(m[6]),
      name: m[7] === "updates" ? "עדכונים" : m[7],
    }));
    const pwa = html.match(/pwa:(\d+),sessTotal:(\d+)/);
    return {
      kpis: {
        pages_all: n(1),
        sessions_all: n(2),
        visitors_all: n(3),
        seconds_all: n(4),
        pages_day: n(5),
        sessions_day: n(6),
        visitors_day: n(7),
        seconds_day: n(8),
        pages_week: n(9),
        sessions_week: n(10),
        visitors_week: n(11),
        seconds_week: n(12),
      },
      avgDur: 0,
      pwa: pwa ? Number(pwa[1]) : 0,
      sessTotal: pwa ? Number(pwa[2]) : n(2),
      days,
      hours: [...html.matchAll(/\{hour:"(\d{2}:\d{2})",sessions:(\d+)\}/g)].map((m) => ({
        hour: m[1],
        sessions: Number(m[2]),
      })),
      pages,
      matches: [],
      devices,
      refs,
      shares: [],
      recent,
    };
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/dash")({
  validateSearch: (s: Record<string, unknown>) => ({ k: String(s.k || "") }),
  loaderDeps: ({ search }: { search: { k: string } }) => ({ k: search.k }),
  loader: ({ deps }) => getDash({ data: { k: deps.k } }),
  component: DashPage,
  head: () => ({
    meta: [{ title: "תנועה · ספורט BB" }, { name: "robots", content: "noindex,nofollow" }],
  }),
});

function fmtNum(n: number) {
  return (n || 0).toLocaleString("he-IL");
}
function fmtSec(s: number) {
  s = Math.max(0, Math.round(s || 0));
  if (s < 60) return `${s} שנ׳`;
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h) return `${h} שע׳ ${m % 60} דק׳`;
  return `${m} דק׳`;
}
const DEVICE: Record<string, string> = { ios: "אייפון", android: "אנדרואיד", desktop: "מחשב" };
const KIND: Record<string, string> = { page: "פתיחת מסך", beat: "נשאר בדף", match: "משחק", share: "שיתוף" };

function dayLabel(iso: string) {
  const d = new Date(iso + "T12:00:00");
  const w = d.toLocaleDateString("he-IL", { weekday: "narrow" }).replace("׳", "");
  return `${w} ${d.getDate()}`;
}

function fillDays(rows: { day: string; sessions: number; pages: number; seconds: number }[]) {
  const map = new Map(rows.map((r) => [r.day, r]));
  const out: typeof rows = [];
  const end = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(end.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    out.push(map.get(key) || { day: key, sessions: 0, pages: 0, seconds: 0 });
  }
  return out;
}

function DashPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const nav = useNavigate({ from: "/dash" });
  const [key, setKey] = useState(search.k || "");
  const [stats, setStats] = useState<Stats | null>(data.ok ? data.stats : null);
  const [pulse, setPulse] = useState("עכשיו");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!search.k || search.k !== DASH_KEY) return;
    let stop = false;
    const pull = async () => {
      if (document.hidden) return;
      try {
        const next = await getDash({ data: { k: search.k } });
        if (stop || !next.ok || !next.stats) return;
        setStats(next.stats);
        setPulse(new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      } catch {
        /* נשארים על המספר האחרון */
      }
    };
    const onVis = () => {
      if (!document.hidden) pull();
    };
    const id = setInterval(pull, 10000);
    pull();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [search.k]);

  if (!data.ok || !data.stats || !stats) {
    return (
      <div className="dash-root" dir="rtl">
        <form
          className="gate"
          onSubmit={(e) => {
            e.preventDefault();
            nav({ to: "/dash", search: { k: key } });
          }}
        >
          <div className="mark">BB</div>
          <h1>תנועת האתר</h1>
          <p>מסך פרטי. המפתח נשאר אצלך.</p>
          <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="מפתח" autoComplete="off" />
          <button type="submit">כניסה</button>
        </form>
        <Style />
      </div>
    );
  }

  const s = stats;
  const k = s.kpis;
  const days = fillDays(s.days);
  const peak = days.reduce((a, b) => (b.sessions > a.sessions ? b : a), days[0]);
  const maxBar = Math.max(1, ...days.map((d) => d.sessions));
  const perPerson = k.visitors_all ? k.sessions_all / k.visitors_all : 0;
  const pagesEach = k.sessions_all ? k.pages_all / k.sessions_all : 0;
  const since = Math.max(1, Math.round((Date.now() - new Date("2026-08-30T00:00:00+03:00").getTime()) / 86400000));
  const peopleDay = k.visitors_all / since;
  const pwaPct = s.sessTotal ? Math.round((s.pwa / s.sessTotal) * 100) : 0;
  const phone = s.devices.filter((d) => d.device === "ios" || d.device === "android");
  const phoneSessions = phone.reduce((n, d) => n + d.sessions, 0);
  const phoneSeconds = phone.reduce((n, d) => n + d.seconds, 0);
  const phoneAvg = phoneSessions ? phoneSeconds / phoneSessions : 0;
  const direct = s.refs.find((r) => r.ref.includes("ישיר"));
  const directPct = s.sessTotal && direct ? Math.round((direct.sessions / s.sessTotal) * 100) : 0;
  const pageMax = Math.max(1, ...s.pages.map((p) => p.views));
  const recentPages = s.recent.filter((r) => r.kind === "page").slice(0, 10);
  const hourMap = new Map(s.hours.map((h) => [h.hour, h.sessions]));
  const hours = Array.from({ length: 24 }, (_, i) => {
    const hour = String(i).padStart(2, "0") + ":00";
    return { hour, sessions: hourMap.get(hour) || 0 };
  });
  const hourMax = Math.max(1, ...hours.map((h) => h.sessions));
  const hourTotal = hours.reduce((n, h) => n + h.sessions, 0);

  return (
    <div className="dash-root" dir="rtl">
      <header className="top">
        <div>
          <div className="brand">ספורט BB</div>
          <h1>תנועת האתר</h1>
        </div>
        <div className="top-side">
          <div className="live" title="מתעדכן כל 10 שניות"><i /> חי · {pulse}</div>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              const url = "https://sportbblive.com/dash?k=" + DASH_KEY;
              navigator.clipboard?.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? "הועתק" : "הקישור"}
          </button>
          <a href="/">לאתר</a>
        </div>
      </header>

      <main>
        <section className="hero">
          <p className="kicker">מאז 30 באוגוסט</p>
          <div className="giant">{fmtNum(k.visitors_all)}</div>
          <p className="giant-label">אנשים שונים נכנסו</p>
          <p className="story">
            הם נכנסו {fmtNum(k.sessions_all)} פעמים, בערך {perPerson.toFixed(1)} כניסות לאדם. בכל כניסה נפתחים בממוצע{" "}
            {pagesEach.toFixed(1)} מסכים. הקצב מאז ההשקה הוא כ־{peopleDay.toFixed(1)} אנשים ביום.
          </p>
          <div className="hero-pills">
            <span>{fmtNum(k.pages_all)} צפיות</span>
            <span>{pwaPct}% שמרו למסך הבית</span>
            <span>{directPct}% הגיעו ישר</span>
          </div>
        </section>

        <section className="windows">
          <article className="win today">
            <h2>היום</h2>
            <b>{fmtNum(k.visitors_day)}</b>
            <span>{k.visitors_day === 1 ? "אדם אחד" : "אנשים"} · {fmtNum(k.sessions_day)} {k.sessions_day === 1 ? "כניסה" : "כניסות"} · {fmtNum(k.pages_day)} {k.pages_day === 1 ? "מסך" : "מסכים"}</span>
          </article>
          <article className="win">
            <h2>7 ימים</h2>
            <b>{fmtNum(k.visitors_week)}</b>
            <span>אנשים · {fmtNum(k.sessions_week)} כניסות · {fmtNum(k.pages_week)} מסכים</span>
          </article>
          <article className="win">
            <h2>הכל</h2>
            <b>{fmtNum(k.visitors_all)}</b>
            <span>אנשים · {fmtNum(k.sessions_all)} כניסות</span>
          </article>
        </section>

        <section className="panel">
          <div className="panel-h">
            <h2>14 הימים האחרונים</h2>
            <p>היום הכי חזק: {dayLabel(peak.day)} · {fmtNum(peak.sessions)} כניסות</p>
          </div>
          <div className="bars" aria-label="כניסות לפי יום">
            {days.map((d) => (
              <div key={d.day} className={"bar" + (d.day === peak.day && d.sessions ? " hot" : "")}>
                <i style={{ height: `${Math.max(4, (d.sessions / maxBar) * 100)}%` }} />
                <em>{d.sessions || ""}</em>
                <span>{dayLabel(d.day)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-h">
            <h2>לאן נכנסים</h2>
            <p>14 הימים האחרונים</p>
          </div>
          {s.pages.length ? (
            <ul className="ranks">
              {s.pages.map((p) => (
                <li key={p.path}>
                  <div className="rank-top">
                    <b>{p.name === "updates" ? "עדכונים" : p.name || p.path}</b>
                    <span>{fmtNum(p.views)} צפיות · {fmtNum(p.people)} אנשים</span>
                  </div>
                  <div className="track">
                    <i style={{ width: `${(p.views / pageMax) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet">עדיין אין צפיות בחלון הזה.</p>
          )}
        </section>

        <section className="panel">
          <div className="panel-h">
            <h2>מאיזה מכשיר</h2>
            <p>זמן בטלפון: {phoneAvg ? fmtSec(phoneAvg) : "—"} לכניסה. זמן המחשב כולל לשוניות שנשארו פתוחות, אז הוא לא מספר על גלישה.</p>
          </div>
          <div className="devices">
            {s.devices.map((d) => {
              const pct = s.sessTotal ? Math.round((d.sessions / s.sessTotal) * 100) : 0;
              return (
                <article key={d.device}>
                  <b>{pct}%</b>
                  <strong>{DEVICE[d.device] || d.device}</strong>
                  <span>{fmtNum(d.sessions)} כניסות</span>
                </article>
              );
            })}
          </div>
        </section>

        <section className="panel">
          <div className="panel-h">
            <h2>מתי נכנסים</h2>
            <p>{hourTotal ? `${fmtNum(hourTotal)} כניסות ב־24 השעות האחרונות` : "היום שקט. כמעט אין כניסות ביממה האחרונה."}</p>
          </div>
          <div className="hours" aria-hidden="true">
            {hours.map((h) => (
              <i key={h.hour} style={{ height: `${Math.max(6, (h.sessions / hourMax) * 100)}%` }} title={h.hour} />
            ))}
          </div>
          <div className="hour-scale">
            <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
          </div>
        </section>

        <section className="split">
          <article className="panel">
            <div className="panel-h">
              <h2>מאיפה הגיעו</h2>
            </div>
            <ul className="plain">
              {s.refs.map((r) => (
                <li key={r.ref}>
                  <b>{r.ref}</b>
                  <span>{fmtNum(r.sessions)}</span>
                </li>
              ))}
            </ul>
          </article>
          <article className="panel">
            <div className="panel-h">
              <h2>מה נפתח עכשיו</h2>
              <p>רק פתיחות מסך, בלי פעימות הרקע.</p>
            </div>
            {recentPages.length ? (
              <ul className="feed">
                {recentPages.map((r, i) => (
                  <li key={i}>
                    <b>{r.name || KIND[r.kind] || r.kind}</b>
                    <span>{r.label && r.label !== r.name ? r.label : DEVICE[r.device] || r.device || "—"}</span>
                    <time>{r.ts.slice(5)}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="quiet">אין פתיחות אחרונות.</p>
            )}
          </article>
        </section>

        <p className="foot">המעקב עלה ב־30.8.2026. אין מספרים מלפני כן. {fmtNum(s.pwa)} אנשים פתחו את האתר ממסך הבית.</p>
      </main>
      <Style />
    </div>
  );
}

function Style() {
  return (
    <style>{`
      .dash-root{min-height:100dvh;background:#07090d;color:#f4f6f8;font-family:Heebo,system-ui,sans-serif}
      .top{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:14px 16px;background:rgba(7,9,13,.9);backdrop-filter:blur(12px);border-bottom:1px solid rgba(255,255,255,.06)}
      .brand{color:#c4ff2a;font-weight:800;font-size:12px;letter-spacing:.08em}
      .top h1{margin:0;font-size:20px;font-weight:800}
      .top a,.link-btn{color:#07090d;background:#c4ff2a;text-decoration:none;font-weight:800;font-size:13px;border-radius:999px;padding:8px 14px;border:0;font-family:inherit}
      .top-side{display:flex;align-items:center;gap:8px}
      .live{display:flex;align-items:center;gap:6px;color:#c4ff2a;font-size:12px;font-weight:800}
      .live i{width:8px;height:8px;border-radius:50%;background:#c4ff2a;box-shadow:0 0 0 0 rgba(196,255,42,.7);animation:pulse 1.6s infinite}
      @keyframes pulse{70%{box-shadow:0 0 0 8px rgba(196,255,42,0)}100%{box-shadow:0 0 0 0 rgba(196,255,42,0)}}
      main{max-width:880px;margin:0 auto;padding:16px 16px 40px;display:grid;gap:14px}
      .hero{position:relative;overflow:hidden;border-radius:28px;padding:22px 18px 18px;background:
        radial-gradient(120% 80% at 100% 0%, rgba(196,255,42,.22), transparent 55%),
        linear-gradient(160deg,#121a12,#0c1016 55%,#101820);
        box-shadow:inset 0 0 0 1px rgba(196,255,42,.18)}
      .kicker{margin:0;color:#c4ff2a;font-weight:800;font-size:13px}
      .giant{font-size:76px;line-height:.9;font-weight:800;letter-spacing:-.04em;margin-top:8px}
      .giant-label{margin:4px 0 0;font-size:18px;font-weight:800}
      .story{margin:12px 0 0;color:#c5ced8;font-size:15px;line-height:1.55;font-weight:600}
      .hero-pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
      .hero-pills span{background:rgba(255,255,255,.06);border-radius:999px;padding:6px 10px;font-size:12px;font-weight:800;color:#d5deE6}
      .windows{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      .win{background:#141c27;border-radius:22px;padding:14px 14px 12px}
      .win.today{grid-column:1 / -1;background:#c4ff2a;color:#10140a}
      .win h2{margin:0;font-size:13px;font-weight:800;opacity:.7}
      .win b{display:block;margin-top:2px;font-size:40px;line-height:1;font-weight:800;letter-spacing:-.03em}
      .win span{display:block;margin-top:4px;font-size:13px;font-weight:700}
      .panel{background:#141c27;border-radius:22px;padding:16px 14px 14px}
      .panel-h h2{margin:0;font-size:18px;font-weight:800}
      .panel-h p{margin:4px 0 12px;color:#9aa6b4;font-size:13px;line-height:1.45;font-weight:650}
      .bars{display:flex;align-items:flex-end;gap:4px;height:168px}
      .bar{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px}
      .bar i{display:block;width:100%;max-width:18px;border-radius:7px 7px 3px 3px;background:#2a3544;min-height:4px}
      .bar.hot i{background:#c4ff2a}
      .bar em{font-style:normal;font-size:9px;font-weight:800;color:#c4ff2a;min-height:11px}
      .bar span{font-size:9px;font-weight:700;color:#8b97a6;white-space:nowrap}
      .ranks{list-style:none;margin:0;padding:0;display:grid;gap:12px}
      .rank-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
      .rank-top b{font-size:15px}
      .rank-top span{color:#9aa6b4;font-size:12px;font-weight:700;white-space:nowrap}
      .track{margin-top:6px;height:8px;border-radius:99px;background:#0c1218;overflow:hidden}
      .track i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#f5c518,#c4ff2a)}
      .devices{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
      .devices article{background:#0c1218;border-radius:16px;padding:12px 10px}
      .devices b{display:block;color:#c4ff2a;font-size:26px;line-height:1}
      .devices strong{display:block;margin-top:6px;font-size:14px}
      .devices span{color:#9aa6b4;font-size:12px;font-weight:700}
      .hours{display:flex;align-items:flex-end;gap:3px;height:72px}
      .hours i{flex:1;display:block;border-radius:4px 4px 2px 2px;background:#c4ff2a;opacity:.85;min-height:4px}
      .hour-scale{display:flex;justify-content:space-between;margin-top:6px;color:#8b97a6;font-size:11px;font-weight:800}
      .split{display:grid;gap:14px}
      .plain,.feed{list-style:none;margin:0;padding:0}
      .plain li,.feed li{display:flex;justify-content:space-between;gap:10px;align-items:baseline;padding:10px 0;border-top:1px solid rgba(255,255,255,.06)}
      .plain li:first-child,.feed li:first-child{border-top:0}
      .plain span,.feed time,.feed span{color:#9aa6b4;font-size:13px;font-weight:700}
      .feed li{display:grid;grid-template-columns:1fr auto; }
      .feed span{grid-column:1}
      .feed time{grid-column:2;grid-row:1 / span 2;align-self:center}
      .quiet{color:#9aa6b4;font-size:14px}
      .foot{margin:0;color:#7e8b99;font-size:12px;line-height:1.5;font-weight:650}
      .gate{max-width:380px;margin:12vh auto 0;background:#141c27;border-radius:28px;padding:28px 22px}
      .mark{width:54px;height:54px;border-radius:16px;background:#c4ff2a;color:#10140a;display:grid;place-items:center;font-weight:800;font-size:20px}
      .gate h1{margin:14px 0 0;font-size:28px}
      .gate p{color:#9aa6b4;margin:6px 0 0}
      .gate input{width:100%;margin-top:16px;background:#07090d;color:#fff;border:0;border-radius:14px;padding:14px;font:700 16px Heebo,sans-serif}
      .gate button{width:100%;margin-top:10px;background:#c4ff2a;color:#10140a;border:0;border-radius:14px;padding:14px;font:800 16px Heebo,sans-serif}
      @media(min-width:720px){
        .windows{grid-template-columns:1.3fr 1fr 1fr}
        .win.today{grid-column:auto}
        .split{grid-template-columns:1fr 1.2fr}
        .giant{font-size:96px}
      }
    `}</style>
  );
}
