import { createFileRoute } from "@tanstack/react-router";

const LIST = "https://syndication.twitter.com/srv/timeline-list/list-id/2077441250601672902?dnt=true&showHeader=false&theme=dark&lang=he";
type Item = { id: string; name: string; handle: string; avatar: string; text: string; photo: string; time: number; href: string };
let cache: { at: number; items: Item[] } | null = null;

function cleanText(tw: Record<string, unknown>) {
  let text = String(tw.full_text || tw.text || "");
  const ents = (tw.entities || {}) as { media?: { url?: string }[]; urls?: { url?: string; expanded_url?: string }[] };
  const drop = new Set((ents.media || []).map((m) => m.url).filter(Boolean) as string[]);
  for (const u of ents.urls || []) if (u.url && drop.has(u.url)) text = text.split(u.url).join("");
  return text.replace(/\s+/g, " ").trim();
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
        try {
          const items = await pull();
          if (items.length) cache = { at: now, items };
          return Response.json(items.length ? items : cache?.items || [], { headers });
        } catch {
          return Response.json(cache?.items || [], { headers, status: cache ? 200 : 502 });
        }
      },
    },
  },
});
