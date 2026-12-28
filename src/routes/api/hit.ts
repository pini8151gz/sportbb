import { createFileRoute } from "@tanstack/react-router";
import { ingestHits, type HitEvent } from "@/lib/analytics";
import { corsHeaders } from "@/lib/api-cors";

async function readBody(request: Request): Promise<{ sid?: string; vid?: string; events?: HitEvent[] }> {
  const raw = await request.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export const Route = createFileRoute("/api/hit")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) =>
        new Response(null, {
          status: 204,
          headers: corsHeaders(request, "POST, OPTIONS"),
        }),
      POST: async ({ request }) => {
        const cors = corsHeaders(request, "POST, OPTIONS");
        try {
          const body = await readBody(request);
          const r = await ingestHits(String(body.sid || ""), String(body.vid || ""), body.events || []);
          return Response.json({ ok: !!r?.ok }, { headers: cors });
        } catch (err) {
          // v179: כשל אחסון לא מחזיר 400 לגולש — המדידה שקטה, והשגיאה נרשמת בלוג בלבד.
          console.error("[hit] store failed:", err instanceof Error ? err.message : String(err));
          return Response.json({ ok: false }, { headers: cors });
        }
      },
    },
  },
});
