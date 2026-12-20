import { createFileRoute } from "@tanstack/react-router";
import { ingestHits, type HitEvent } from "@/lib/analytics";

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
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "content-type",
          },
        }),
      POST: async ({ request }) => {
        try {
          const body = await readBody(request);
          await ingestHits(String(body.sid || ""), String(body.vid || ""), body.events || []);
          return Response.json(
            { ok: true },
            { headers: { "Access-Control-Allow-Origin": "*" } },
          );
        } catch {
          return Response.json({ ok: false }, { status: 400 });
        }
      },
    },
  },
});
