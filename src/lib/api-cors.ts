/** v179: CORS רק לדומיין האתר. בקשות מאותו מקור לא צריכות CORS בכלל. */
export const SITE_ORIGIN = "https://sportbblive.com";

export function corsHeaders(request: Request, methods: string): Record<string, string> {
  const origin = request.headers.get("origin") || "";
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin === SITE_ORIGIN) {
    h["Access-Control-Allow-Origin"] = SITE_ORIGIN;
    h["Access-Control-Allow-Methods"] = methods;
    h["Access-Control-Allow-Headers"] = "content-type";
  }
  return h;
}
