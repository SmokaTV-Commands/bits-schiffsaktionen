/* Twitch-Anmeldung (Device-Code-Flow, öffentlicher Client, Scope bits:read, KEIN Client-Secret) + EventSub per WebSocket auf channel.cheer des eigenen Kanals.
 * Die Client-ID gehört dem Nutzer (eigene Twitch-App, Typ „Öffentlich“) – es steckt keine fremde ID und kein Secret in der App.
 * Nur echte Cheers (channel.cheer); Power-up-Bits (channel.bits.use) werden gar nicht abonniert. */
"use strict";

const ID = () => process.env.BITS_TWITCH_ID || "https://id.twitch.tv";
const API = () => process.env.BITS_TWITCH_API || "https://api.twitch.tv";
const WSURL = () => process.env.BITS_TWITCH_WS || "wss://eventsub.wss.twitch.tv/ws";
const SCOPE = "bits:read";
const form = o => new URLSearchParams(o).toString();
const warte = ms => new Promise(r => setTimeout(r, ms));

function erzeugeTwitch({ clientId, geheim, speichereGeheim, onCheer, bei = () => {}, log = () => {} }) {
  // geheim: { access, refresh, userId, login } (Objekt wird hier aktualisiert und über speichereGeheim gesichert)
  const z = { zustand: "aus", text: "Nicht verbunden", code: "", url: "" };
  let ws = null, gen = 0, wsT = null, loginGen = 0, valT = null, stopp = false, backoff = 0;
  const setz = (zustand, text, extra = {}) => { Object.assign(z, { zustand, text, code: "", url: "" }, extra); bei(); };

  async function json(url, opt) {
    const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(15000) });
    let d = {}; try { d = await r.json(); } catch {}
    return { status: r.status, d };
  }

  /** Device-Code-Anmeldung starten. Gibt sofort zurück, sobald der Code da ist ({ok, code, url} oder {ok:false, fehler}); das Warten läuft im Hintergrund. */
  async function loginStart() {
    const cid = clientId();
    if (!cid) return { ok: false, fehler: "Keine Twitch Client-ID eingetragen (siehe LIESMICH, Schritt „Twitch verbinden“)." };
    const meine = ++loginGen; stopp = false;
    let r;
    try { r = await json(ID() + "/oauth2/device", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ client_id: cid, scopes: SCOPE }) }); }
    catch { setz("fehler", "Twitch nicht erreichbar (Internet?)"); return { ok: false, fehler: "Twitch nicht erreichbar (Internet?)" }; }
    if (r.status !== 200 || !r.d.device_code) {
      const t = r.status === 400 || r.status === 401 ? "Twitch lehnt die Client-ID ab. Ist es eine eigene App vom Typ „Öffentlich“ (Public)?" : "Twitch-Fehler " + r.status;
      setz("fehler", t); return { ok: false, fehler: t };
    }
    const { device_code, user_code, verification_uri, expires_in } = r.d;
    let intervall = Math.max(2, Number(r.d.interval) || 5);
    setz("code", `Auf ${verification_uri} den Code ${user_code} eingeben und bestätigen`, { code: user_code, url: verification_uri });
    (async () => {
      const ende = Date.now() + (Number(expires_in) || 600) * 1000;
      while (meine === loginGen && !stopp && Date.now() < ende) {
        await warte(intervall * 1000);
        if (meine !== loginGen || stopp) return;
        let t;
        try { t = await json(ID() + "/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form({ client_id: cid, scopes: SCOPE, device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }) }); } catch { continue; }
        if (t.status === 200 && t.d.access_token) {
          if (!(t.d.scope || []).includes(SCOPE)) { setz("fehler", "Twitch hat den Zugriff „bits:read“ nicht erteilt"); return; }
          geheim.access = t.d.access_token; geheim.refresh = t.d.refresh_token || ""; speichereGeheim();
          await verbinde(); return;
        }
        const msg = String(t.d.message || "");
        if (/slow_down/i.test(msg)) intervall += 5;
        else if (/authorization_pending/i.test(msg)) continue;
        else if (/access_denied|denied/i.test(msg)) { setz("fehler", "Anmeldung abgelehnt"); return; }
        else if (t.status >= 400 && !/pending/i.test(msg)) { setz("fehler", "Anmeldung fehlgeschlagen: " + msg.slice(0, 80)); return; }
      }
      if (meine === loginGen && !stopp) setz("fehler", "Der Code ist abgelaufen – bitte neu starten");
    })().catch(e => setz("fehler", "Interner Fehler: " + String(e.message || e).slice(0, 80)));
    return { ok: true, code: user_code, url: verification_uri };
  }

  async function auffrischen() {
    if (!geheim.refresh) return false;
    try {
      const t = await json(ID() + "/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ client_id: clientId(), grant_type: "refresh_token", refresh_token: geheim.refresh }) });
      if (t.status === 200 && t.d.access_token) { geheim.access = t.d.access_token; if (t.d.refresh_token) geheim.refresh = t.d.refresh_token; speichereGeheim(); return true; }
    } catch {}
    return false;
  }
  async function pruefeToken() {   // Rückgabe: true = gültiger Token mit bits:read
    for (let i = 0; i < 2; i++) {
      let v; try { v = await json(ID() + "/oauth2/validate", { headers: { Authorization: "OAuth " + geheim.access } }); } catch { throw new Error("netz"); }
      if (v.status === 200 && (v.d.scopes || []).includes(SCOPE) && v.d.user_id) { geheim.userId = String(v.d.user_id); geheim.login = String(v.d.login || ""); speichereGeheim(); return true; }
      if (i === 0 && await auffrischen()) continue;
      return false;
    }
    return false;
  }

  async function verbinde() {
    stopp = false; clearTimeout(wsT); clearTimeout(valT);
    if (!geheim.access) { setz("aus", "Nicht verbunden"); return; }
    if (!clientId()) { setz("fehler", "Keine Twitch Client-ID eingetragen"); return; }
    setz("verbindet", "Verbinde mit Twitch …");
    try { if (!(await pruefeToken())) { geheim.access = geheim.refresh = ""; speichereGeheim(); setz("aus", "Anmeldung abgelaufen – bitte neu verbinden"); return; } }
    catch { setz("fehler", "Twitch nicht erreichbar – neuer Versuch …"); wsT = setTimeout(verbinde, 15000); return; }
    oeffneWs(WSURL(), true);
    valT = setTimeout(function stuendlich() { pruefeToken().then(ok => { if (!ok) { setz("aus", "Anmeldung abgelaufen – bitte neu verbinden"); trenneWs(); } }).catch(() => {}).finally(() => { if (!stopp && z.zustand === "verbunden") valT = setTimeout(stuendlich, 55 * 60000); }); }, 55 * 60000);
  }

  function trenneWs() { gen++; if (ws) { try { ws.close(); } catch {} ws = null; } }

  function oeffneWs(url, neueSitzung) {
    const meine = ++gen; let alt = ws, wachhund = null, timeoutMs = 15000;
    const w = new WebSocket(url); ws = w;
    const wach = () => { clearTimeout(wachhund); wachhund = setTimeout(() => { if (meine === gen) { log("EventSub: Zeitüberschreitung"); try { w.close(); } catch {} } }, timeoutMs + 5000); };
    w.onmessage = async ev => {
      if (meine !== gen) return;
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      wach();
      const typ = m.metadata?.message_type;
      if (typ === "session_welcome") {
        timeoutMs = (Number(m.payload?.session?.keepalive_timeout_seconds) || 10) * 1000; wach(); backoff = 0;
        if (alt && alt !== w) { try { alt.close(); } catch {} alt = null; }   // nach Umzug (reconnect) altes schließen
        if (neueSitzung) {
          const ok = await abonniere(m.payload.session.id);
          if (meine !== gen) return;
          if (!ok.ok) { setz("fehler", ok.fehler); trenneWs(); return; }
        }
        neueSitzung = true;
        setz("verbunden", `Verbunden als ${geheim.login || "?"} – warte auf Cheers`);
      } else if (typ === "session_reconnect") {
        oeffneWs(m.payload.session.reconnect_url, false);   // Twitch-Umzug: Abos bleiben erhalten
      } else if (typ === "notification" && m.metadata.subscription_type === "channel.cheer") {
        const e = m.payload?.event || {};
        try { onCheer({ id: m.metadata.message_id, name: e.is_anonymous ? "Anonym" : (e.user_name || e.user_login), bits: Number(e.bits), anonym: e.is_anonymous === true }); } catch (x) { log("Cheer-Fehler: " + x.message); }
      } else if (typ === "revocation") {
        setz("fehler", "Twitch hat das Abo beendet (Anmeldung ungültig?) – bitte neu verbinden"); trenneWs();
      }
    };
    const zu = () => {
      clearTimeout(wachhund);
      if (meine !== gen) return;   // gewollt / abgelöst
      ws = null; backoff = Math.min(60000, (backoff || 1000) * 2);
      setz("verbindet", "Verbindung unterbrochen – neuer Versuch …");
      wsT = setTimeout(() => { if (!stopp && meine === gen) verbinde().catch(() => {}); }, backoff);
    };
    w.onclose = zu; w.onerror = () => {};
    wach();
  }

  async function abonniere(sessionId) {
    for (let i = 0; i < 2; i++) {
      let r;
      try { r = await json(API() + "/helix/eventsub/subscriptions", { method: "POST", headers: { Authorization: "Bearer " + geheim.access, "Client-Id": clientId(), "Content-Type": "application/json" },
        body: JSON.stringify({ type: "channel.cheer", version: "1", condition: { broadcaster_user_id: geheim.userId }, transport: { method: "websocket", session_id: sessionId } }) }); }
      catch { return { ok: false, fehler: "Twitch nicht erreichbar" }; }
      if (r.status === 202 || r.status === 200) return { ok: true };
      if (r.status === 401 && i === 0 && await auffrischen()) continue;
      if (r.status === 403) return { ok: false, fehler: "Twitch verweigert das Abo (fehlt „bits:read“?) – bitte neu verbinden" };
      return { ok: false, fehler: "Abo bei Twitch fehlgeschlagen (" + r.status + ")" };
    }
    return { ok: false, fehler: "Abo bei Twitch fehlgeschlagen" };
  }

  return {
    status: () => ({ ...z, login: geheim.login || "", verbundenMitKonto: !!geheim.access }),
    loginStart, verbinde,
    abmelden() { stopp = true; loginGen++; trenneWs(); clearTimeout(wsT); clearTimeout(valT); geheim.access = geheim.refresh = ""; geheim.userId = geheim.login = ""; speichereGeheim(); setz("aus", "Nicht verbunden"); },
    stoppe() { stopp = true; loginGen++; trenneWs(); clearTimeout(wsT); clearTimeout(valT); },
  };
}
module.exports = { erzeugeTwitch };
