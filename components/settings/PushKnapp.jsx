"use client";
import { useState } from "react";

/* ─────────────────────────────────────────────────────────────────────────────
   Knappen som slår på push på den här telefonen.

   Logiken fanns sedan länge i components/QuickActions.js, men den komponenten
   renderades aldrig på någon sida — därför stod push_enabled false för samtliga
   användare: det gick helt enkelt inte att säga ja. Den här sitter i
   inställningarnas Notiser-avsnitt, där man letar efter den.

   Prenumerationen hör till EN webbläsare på EN enhet, inte till kontot. Därför
   säger texten "den här enheten" och inget annat.
   ───────────────────────────────────────────────────────────────────────────── */
export default function PushKnapp({ aktiv = false }) {
  const [laget, setLaget] = useState(aktiv ? "på" : "av");
  const [jobbar, setJobbar] = useState(false);
  const [fel, setFel] = useState("");

  async function slaPa() {
    setJobbar(true); setFel("");
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error(
          "Den här webbläsaren stöder inte push. På iPhone måste appen först " +
          "läggas till på hemskärmen — dela-knappen i Safari, Lägg till på hemskärmen " +
          "— och öppnas därifrån."
        );
      }
      const r = await fetch("/api/push/subscribe");
      const { vapidPublicKey } = await r.json();
      if (!vapidPublicKey) throw new Error("Servern har ingen VAPID-nyckel satt.");

      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        throw new Error("Notiser nekades. Slå på dem för appen i telefonens inställningar.");
      }

      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8(vapidPublicKey),
      });

      const r2 = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub }),
      });
      const j2 = await r2.json();
      if (!r2.ok) throw new Error(j2.error || "Kunde inte spara prenumerationen.");
      setLaget("på");
    } catch (e) {
      setFel(e.message);
    } finally {
      setJobbar(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={slaPa}
          disabled={jobbar || laget === "på"}
          className="rounded-[var(--radius-ctl)] border border-border px-3 py-2 text-[13.5px] font-medium disabled:opacity-40"
        >
          {jobbar ? "Slår på…" : laget === "på" ? "Push är på för den här enheten" : "Slå på push på den här enheten"}
        </button>
        {laget === "på" && !fel && (
          <span className="text-[12.5px] text-ink-3">
            Du hörs av när en momsdeadline närmar sig.
          </span>
        )}
      </div>
      {fel && <div className="text-[12.5px] text-ink-3">{fel}</div>}
    </div>
  );
}

function urlBase64ToUint8(b64) {
  const padding = "=".repeat((4 - (b64.length % 4)) % 4);
  const norm = (b64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(norm);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
