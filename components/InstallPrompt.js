"use client";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";

/** Shows an "Install app" button when the browser fires `beforeinstallprompt`
 *  (Chrome/Edge on Android + desktop). On iOS Safari we show step-by-step
 *  instructions since Safari doesn't expose the install API.
 *  Renders nothing once installed — or once dismissed: a pill that can land on
 *  top of the dashboard's cards must be closable, and must stay closed. */

const DISMISS_KEY = "nordbok-install-dismissed";

const T = {
  sv: { install: "Installera som app", iosTitle: "Lägg till på hemskärmen", dismiss: "Stäng" },
  en: { install: "Install as app", iosTitle: "Add to Home Screen", dismiss: "Dismiss" },
};

export default function InstallPrompt() {
  const { locale } = useT();
  const t = T[locale] || T.sv;
  const [evt, setEvt] = useState(null);
  const [showIos, setShowIos] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    let dismissed = false;
    try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch {}
    if (isStandalone || dismissed) { setHidden(true); return; }

    const onBip = (e) => { e.preventDefault(); setEvt(e); };
    const onInstalled = () => { setHidden(true); setEvt(null); };
    window.addEventListener("beforeinstallprompt", onBip);
    window.addEventListener("appinstalled", onInstalled);

    const ua = navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
    if (isIos && isSafari && !isStandalone) setShowIos(true);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch {}
    setHidden(true); setEvt(null); setShowIos(false);
  };

  if (hidden) return null;

  if (evt) {
    return (
      <div style={{ position: "fixed", right: 14, bottom: "calc(var(--nav-h) + var(--safe-bottom) + 14px)", zIndex: 60, display: "flex", alignItems: "center", gap: 6 }}>
        <button
          onClick={async () => {
            evt.prompt();
            const { outcome } = await evt.userChoice;
            if (outcome === "accepted") setEvt(null);
          }}
          className="btn"
          style={{ boxShadow: "0 8px 24px rgba(24,24,27,.25)" }}
        >
          {t.install}
        </button>
        <button onClick={dismiss} aria-label={t.dismiss} className="btn btn-ghost btn-sm" style={{ minHeight: 28, padding: "4px 8px" }}>×</button>
      </div>
    );
  }

  if (showIos) {
    return (
      <div style={{ position: "fixed", left: 12, right: 12, bottom: "calc(var(--nav-h) + var(--safe-bottom) + 14px)", zIndex: 60, background: "var(--bg-card)", border: "1px solid var(--line)", borderRadius: 12, padding: 12, boxShadow: "0 8px 24px rgba(0,0,0,.18)", fontSize: 13 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <strong>{t.iosTitle}</strong>
            <div className="muted" style={{ marginTop: 4 }}>
              {locale === "en"
                ? <>Tap the <strong>Share</strong> icon in Safari (square with arrow ↑) → choose <strong>“Add to Home Screen”</strong>. Nordbok then opens as a real app.</>
                : <>Tryck på <strong>Dela</strong>-ikonen i Safari (rektangel med pil ↑) → välj <strong>”Lägg till på hemskärmen”</strong>. Då öppnas Nordbok som en riktig app.</>}
            </div>
          </div>
          <button onClick={dismiss} aria-label={t.dismiss} className="btn btn-ghost btn-sm" style={{ minHeight: 28, padding: "4px 8px" }}>×</button>
        </div>
      </div>
    );
  }

  return null;
}
