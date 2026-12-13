"use client";

/* components/Sidebar.js — desktop rail, v2.
 *
 * Samma hierarki som mobilen: fyra primära destinationer bär vikten, Underlags
 * tre delar listas under en tyst rubrik, och resten ligger i hopfällbara
 * grupper som öppnar sig själva när någon av deras sidor är aktiv. Tretton
 * lika tunga rader var varför ingenting gick att hitta. Etiketterna följer
 * språkvalet via lib/nav.js. */

import Link from "next/link";
import { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { browserClient } from "@/lib/supabase";
import NavIcon from "@/components/nav/icons";
import { useT } from "@/lib/i18n";
import { PRIMARY, UNDERLAG, MORE_SECTIONS, isOn, navLabel, navHint, navTitle } from "@/lib/nav";

export default function Sidebar({ email }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale } = useT();

  async function signOut() {
    const sb = browserClient();
    await sb.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const Item = ({ l, quiet }) => (
    <Link
      href={l.href}
      title={navHint(l, locale) || undefined}
      className={`nav-link ${quiet ? "quiet" : ""} ${isOn(pathname, l.href) ? "active" : ""}`}
    >
      <NavIcon name={l.icon} size={quiet ? 16 : 18} />
      <span>{navLabel(l, locale)}</span>
    </Link>
  );

  function Group({ sec }) {
    const activeInside = sec.items.some((m) => isOn(pathname, m.href));
    const [open, setOpen] = useState(activeInside);
    useEffect(() => { if (activeInside) setOpen(true); }, [activeInside]);
    return (
      <details className="nav-group" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="micro-label">
          {navTitle(sec, locale)} <span className="chev" aria-hidden="true">▸</span>
        </summary>
        {sec.items.map((l) => <Item key={l.href} l={l} quiet />)}
      </details>
    );
  }

  return (
    <aside className="sidebar">
      <Link href="/hem" className="brand">
        <span className="brand-dot">N</span>
        <span>Nordbok Studio</span>
      </Link>

      {PRIMARY.slice(0, 3).map((l) => <Item key={l.href} l={l} />)}

      <div className="micro-label" style={{ padding: "12px 10px 4px" }}>{navLabel(PRIMARY[3], locale)}</div>
      {UNDERLAG.map((l) => <Item key={l.href} l={l} quiet />)}

      {MORE_SECTIONS.map((sec) => <Group key={sec.title} sec={sec} />)}

      <div style={{ flex: 1 }} />
      <div className="signout" style={{ borderTop: "1px solid var(--line)", paddingTop: 10, marginTop: 10 }}>
        <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "4px 10px", overflow: "hidden", textOverflow: "ellipsis" }}>{email}</div>
        <button className="nav-link" style={{ width: "100%", border: 0, background: "transparent", textAlign: "left", cursor: "pointer" }} onClick={signOut}>
          <NavIcon name="signout" size={18} /> <span>{locale === "en" ? "Log out" : "Logga ut"}</span>
        </button>
      </div>
    </aside>
  );
}
