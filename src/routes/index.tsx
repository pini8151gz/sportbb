import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import bodyHtml from "../sport-body.html?raw";

export const Route = createFileRoute("/")({ component: Home });

function uid(prefix: string) {
  try {
    if (crypto.randomUUID) return crypto.randomUUID();
  } catch {
    /* ignore */
  }
  return prefix + Date.now().toString(16) + Math.random().toString(16).slice(2);
}

function pingHit() {
  try {
    if (sessionStorage.getItem("sbb_pv")) return;
    sessionStorage.setItem("sbb_pv", "1");
    const sid = sessionStorage.getItem("sbb_sid") || uid("s");
    const vid = localStorage.getItem("sbb_vid") || uid("v");
    sessionStorage.setItem("sbb_sid", sid);
    localStorage.setItem("sbb_vid", vid);
    const ua = navigator.userAgent || "";
    const device = /iPhone|iPad|iPod/i.test(ua) ? "ios" : /Android/i.test(ua) ? "android" : "desktop";
    const pwa = !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (window.navigator as { standalone?: boolean }).standalone === true;
    let ref = "";
    try {
      if (document.referrer) {
        const h = new URL(document.referrer).hostname;
        if (h && h !== location.hostname) ref = h.slice(0, 80);
      }
    } catch {
      /* ignore */
    }
    const path = (location.hash || "#home").replace(/^#/, "").slice(0, 80) || "home";
    const body = JSON.stringify({
      sid,
      vid,
      events: [{ kind: "page", path, label: path, dur: 0, ref, device, pwa }],
    });
    fetch("/api/hit", { method: "POST", headers: { "content-type": "text/plain" }, body, keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}

function Home() {
  useEffect(() => {
    pingHit();
    if (
      document.getElementById("sport-app-js") ||
      (window as { __sportbbStarted?: boolean }).__sportbbStarted ||
      document.querySelector('script[src*="sport-app.js"]')
    ) return;
    const s = document.createElement("script");
    s.id = "sport-app-js";
    s.src = "/sport-app.js?v=162";
    document.body.appendChild(s);
  }, []);
  return <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />;
}
