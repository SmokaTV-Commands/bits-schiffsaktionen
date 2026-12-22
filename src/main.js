/* Bits-Schiffsaktionen (Standalone) – Hauptprogramm: lokale Webseite (nur 127.0.0.1) für Einstellungen, Overlay-Quelle für OBS, Motor, Spiel, Twitch.
 * Aufruf: node app.js [--port 47321] [--nicht-oeffnen]. Alles bleibt lokal; nichts geht an uns. */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), { exec } = require("child_process");
const speicher = require("./speicher.js");
const { AKTIONEN, standardEinstellungen, pruefeEinstellungen, erzeugeMotor, sauber } = require("./motor.js");
const { erzeugeSpiel } = require("./spiel.js");
const { erzeugeTwitch } = require("./twitch.js");

const VERSION = "1.0.0";
const arg = n => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const PORT = Number(arg("--port") || process.env.BITS_PORT || 47321);
const WEB = path.join(__dirname, "web");
const log = (...a) => console.log(new Date().toLocaleTimeString("de-DE"), ...a);

let einst = { ...standardEinstellungen(), ...speicher.lade("einstellungen.json", {}) };
{ const std = standardEinstellungen(); einst.aktionen = { ...std.aktionen, ...(einst.aktionen || {}) }; for (const k of Object.keys(std.aktionen)) einst.aktionen[k] = { ...std.aktionen[k], ...einst.aktionen[k] }; }
// Prüfen, was von der Platte kam (kaputte Datei → Standard, nie halb übernehmen)
{ const p = pruefeEinstellungen(einst, standardEinstellungen()); if (p.ok) { p.einst.aktiv = einst.aktiv !== false; einst = p.einst; } else { log("Einstellungen unbrauchbar, Standard verwendet:", p.fehler.join(" ")); einst = standardEinstellungen(); } }
// Standard-Client-ID aus dem Paket (leer, außer der Verteiler trägt eine ein)
const paketId = (() => { try { return fs.readFileSync(path.join(__dirname, "twitch-client-id.txt"), "utf8").trim(); } catch { return ""; } })();
const geheim = speicher.ladeGeheim();
const sichereEinst = e => speicher.sichere("einstellungen.json", e);
const sichereGeheim = () => speicher.sichereGeheim(geheim);

/* ── Overlay (Server-Sent Events) ── */
const overlayKunden = new Set();
function overlaySenden(ev) { const s = "data: " + JSON.stringify(ev) + "\n\n"; for (const r of overlayKunden) { try { r.write(s); } catch { overlayKunden.delete(r); } } }

const spiel = erzeugeSpiel({ bei: () => motor.spielGeaendert() });
const motor = erzeugeMotor({ einst, spiel, senden: overlaySenden, speichern: sichereEinst, log });
const twitch = erzeugeTwitch({
  clientId: () => einst.twitchClientId || paketId, geheim: geheim.twitch, speichereGeheim: sichereGeheim, log,
  onCheer: c => { const r = motor.onCheer(c); log(`Cheer ${c.bits} von ${c.name}: ${r.ergebnis} (${r.grund})`); },
});
function spielNeu() { if (geheim.passphrase) spiel.starte(einst.spielPort, geheim.passphrase); else spiel.stoppe(); motor.spielGeaendert(); }

/* ── HTTP ── */
const MIME = { ".html": "text/html; charset=utf-8" };
const okHost = h => { const m = String(h || "").match(/^(127\.0\.0\.1|localhost):(\d+)$/i); return !!m && Number(m[2]) === PORT; };
function antwort(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(b); }
function body(req) { return new Promise((ok, fehl) => { let s = ""; req.on("data", d => { s += d; if (s.length > 20000) { fehl(new Error("zu groß")); req.destroy(); } }); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { fehl(new Error("kein JSON")); } }); req.on("error", fehl); }); }

function statusObjekt() {
  const m = motor.status(), t = twitch.status();
  return {
    version: VERSION, port: PORT, overlayUrl: `http://127.0.0.1:${PORT}/overlay`,
    einst: { abklingSek: einst.abklingSek, queueMax: einst.queueMax, spielPort: einst.spielPort, aktionen: einst.aktionen, twitchClientId: einst.twitchClientId, clientIdImPaket: !!paketId },
    aktionenListe: AKTIONEN.map(a => ({ key: a.key, label: a.label, standardPreis: a.preis })),
    passphraseGesetzt: !!geheim.passphrase,
    motor: m, twitch: t,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    if (!okHost(req.headers.host)) { res.writeHead(403); return res.end("Host nicht erlaubt"); }   // schützt gegen DNS-Rebinding
    const url = new URL(req.url, "http://127.0.0.1");
    const p = url.pathname;
    if (req.method === "GET") {
      if (p === "/" || p === "/index.html") { res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" }); return res.end(fs.readFileSync(path.join(WEB, "index.html"))); }
      if (p === "/overlay") { res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" }); return res.end(fs.readFileSync(path.join(WEB, "overlay.html"))); }
      if (p === "/api/status") return antwort(res, 200, statusObjekt());
      if (p === "/api/overlay") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write("retry: 2000\n\ndata: " + JSON.stringify(motor.overlayZustand()) + "\n\n");
        overlayKunden.add(res); req.on("close", () => overlayKunden.delete(res)); return;
      }
      res.writeHead(404); return res.end("nicht gefunden");
    }
    if (req.method === "POST") {
      // Schutz vor fremden Webseiten: eigener Kopf (löst im Browser einen Preflight aus, den wir nie erlauben) und gleiche Herkunft
      if (req.headers["x-bits-app"] !== "1") return antwort(res, 403, { fehler: "nicht erlaubt" });
      if (req.headers.origin && !okHost(req.headers.origin.replace(/^https?:\/\//, ""))) return antwort(res, 403, { fehler: "fremde Herkunft" });
      const b = await body(req);
      if (p === "/api/einstellungen") {
        const r = pruefeEinstellungen(b, einst);
        if (!r.ok) return antwort(res, 400, { ok: false, fehler: r.fehler });
        const portNeu = r.einst.spielPort !== einst.spielPort, idNeu = r.einst.twitchClientId !== einst.twitchClientId;
        motor.uebernehmen(r.einst);
        if (portNeu) spielNeu();
        if (idNeu && geheim.twitch.access) twitch.verbinde().catch(() => {});
        return antwort(res, 200, { ok: true });
      }
      if (p === "/api/aktiv") { motor.setAktiv(b.an === true); return antwort(res, 200, { ok: true }); }
      if (p === "/api/passphrase") {
        const s = String(b.passphrase || "").trim();
        if (s.length > 200 || /[\u0000-\u001F]/.test(s)) return antwort(res, 400, { ok: false, fehler: ["Passphrase ungültig."] });
        geheim.passphrase = s; sichereGeheim(); spielNeu(); return antwort(res, 200, { ok: true });
      }
      if (p === "/api/test") {
        const a = AKTIONEN.find(x => x.key === b.key);
        if (!a) return antwort(res, 400, { ok: false, fehler: ["Unbekannte Aktion"] });
        const bits = b.betrag !== undefined ? Number(b.betrag) : einst.aktionen[a.key].preis;
        const r = motor.onCheer({ name: sauber(String(b.name || "Testperson")) || "Testperson", bits, anonym: b.anonym === true, test: true, ohneSpiel: b.ohneSpiel === true });
        return antwort(res, 200, { ok: true, ...r });
      }
      if (p === "/api/twitch/login") { const r = await twitch.loginStart(); return antwort(res, r.ok ? 200 : 400, r); }
      if (p === "/api/twitch/logout") { twitch.abmelden(); return antwort(res, 200, { ok: true }); }
      res.writeHead(404); return res.end("nicht gefunden");
    }
    res.writeHead(405); res.end();
  } catch (e) { try { antwort(res, 500, { fehler: String(e.message || e).slice(0, 100) }); } catch {} }
});
setInterval(() => { for (const r of overlayKunden) { try { r.write(": \n\n"); } catch { overlayKunden.delete(r); } } }, 15000);

server.on("error", e => {
  if (e.code === "EADDRINUSE") {
    console.log(`\nPort ${PORT} ist belegt – läuft das Programm schon? Dann öffne  http://127.0.0.1:${PORT}/\nSonst anderen Port nehmen: Bits-Schiffsaktionen-starten.cmd 47400`);
    if (process.argv.includes("--oeffnen")) exec(`start "" http://127.0.0.1:${PORT}/`);
    setTimeout(() => process.exit(2), 3000);
  } else { console.log("Fehler:", e.message); process.exit(1); }
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nBits-Schiffsaktionen ${VERSION} läuft.\n  Einstellungen: http://127.0.0.1:${PORT}/\n  OBS-Browserquelle: http://127.0.0.1:${PORT}/overlay\nDieses Fenster offen lassen. Beenden: Fenster schließen oder Strg+C.\n`);
  if (process.argv.includes("--oeffnen")) exec(`start "" http://127.0.0.1:${PORT}/`);
  spielNeu();
  if (geheim.twitch.access) twitch.verbinde().catch(e => log("Twitch:", e.message));
});
process.on("uncaughtException", e => log("Interner Fehler:", String(e.message || e).slice(0, 150)));
process.on("SIGINT", () => { try { twitch.stoppe(); spiel.stoppe(); } catch {} process.exit(0); });
