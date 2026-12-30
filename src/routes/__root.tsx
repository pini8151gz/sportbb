import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import "../styles.css";
import sportCss from "../sport.css?raw";

const APP_NAME = "ספורט BB";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: APP_NAME },
      { name: "theme-color", content: "#05070A" },
      { name: "color-scheme", content: "dark" },
      { name: "description", content: "תוצאות כדורגל בזמן אמת — ליגת העל וכל הליגות הבכירות" },
    ],
    links: [
      { rel: "icon", type: "image/png", href: "/favicon-32.png?v=15" },
      { rel: "apple-touch-icon", href: "/apple-touch.png?v=15" },
      { rel: "preconnect", href: "https://webws.365scores.com" },
      { rel: "preconnect", href: "https://imagescache.365scores.com" },
      { rel: "preload", href: "/sport-app.js?v=199", as: "script" },
      { rel: "stylesheet", href: "/sport.css?v=142" },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Heebo:wght@400;600;700;800&family=Rubik+Mono+One&display=swap",
      },
    ],
    scripts: [
      { src: "/sport-app.js?v=199", defer: true },
      // v190: Vercel Web Analytics (page views / visitors), enabled 29 Dec 2026
      { src: "/_vercel/insights/script.js", defer: true },
    ],
  }),
  component: () => (
    <html lang="he" dir="rtl" suppressHydrationWarning>
      <head>
        <HeadContent />
        <style dangerouslySetInnerHTML={{ __html: sportCss }} />
        {/* v195: a #basketball link opens straight into basketball, without a football flash (failsafe after 4s) */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(/^#basketball(\\/|$)/.test(location.hash)){var d=document.documentElement;d.classList.add('bkx-boot');setTimeout(function(){d.classList.remove('bkx-boot')},4000)}}catch(e){}",
          }}
        />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
});
