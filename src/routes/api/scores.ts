import { createFileRoute } from "@tanstack/react-router";
import { corsHeaders } from "@/lib/api-cors";

const HOST = "webws.365scores.com";

export const Route = createFileRoute("/api/scores")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const raw = new URL(request.url).searchParams.get("u") || "";
        let target: URL;
        try {
          target = new URL(raw);
        } catch {
          return new Response("bad url", { status: 400 });
        }
        if (target.protocol !== "https:" || target.hostname !== HOST) {
          return new Response("forbidden", { status: 403 });
        }
        const res = await fetch(target, {
          headers: { accept: "application/json", "user-agent": "Mozilla/5.0" },
        });
        return new Response(await res.arrayBuffer(), {
          status: res.status,
          headers: {
            "content-type": res.headers.get("content-type") || "application/json",
            "cache-control": "public, max-age=15, s-maxage=20, stale-while-revalidate=60",
            ...corsHeaders(request, "GET, OPTIONS"),
          },
        });
      },
    },
  },
});
