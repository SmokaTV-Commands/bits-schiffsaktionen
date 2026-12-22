/* Spiel-Anbindung (lokale Telemetrie, gRPC 127.0.0.1:Port): hält den Telemetrie-Strom, prüft den Schiffszustand (bits.js, gegen die „Umschalter-Falle“)
 * und löst genau eine Aktion aus (aktionen.js). Aus dem Sancho-Telemetrie-Client übernommen; aktionen.js, bits.js und proto-text.js sind unverändert.
 * bereit() = Spiel verbunden UND „Game Telemetry Actions“ im Spiel an (sonst „Bordsysteme offline“). */
"use strict";
const grpc = require("@grpc/grpc-js");
const protobuf = require("protobufjs");
const { TYPES_PROTO, API_PROTO } = require("./proto-text.js");
const aktionenModul = require("./aktionen.js");
const bitsModul = require("./bits.js");

const SERVICE = "sc.game.telemetry.v1.GameTelemetryService";
const LISTE_ALLE_MS = 15000;
const root = new protobuf.Root();
protobuf.parse(TYPES_PROTO, root, { keepCase: true });
protobuf.parse(API_PROTO, root, { keepCase: true });
const ReqT = root.lookupType("sc.game.telemetry.v1.TelemetryStreamRequest");
const ResT = root.lookupType("sc.game.telemetry.v1.TelemetryStreamResponse");
const ohnePrefix = (wert, prefix) => typeof wert === "string" ? wert.replace(prefix, "") : undefined;

function erzeugeSpiel({ bei = () => {} } = {}) {
  let port = 2942, passphrase = "", client = null, stream = null, akt = null, an = false, wiederT = null, pruefT = null, versuch = 0;
  let spielOk = false, zust = {}, zustZeit = {}, aktionenOk = false, grund = "Passphrase fehlt", letzteListe = 0, falsch = false;
  const melde = () => { try { bei(); } catch {} };

  function oeffne() {
    if (!an || !passphrase) return;
    client = new grpc.Client(`127.0.0.1:${port}`, grpc.credentials.createInsecure(), { "grpc.initial_reconnect_backoff_ms": 1000, "grpc.max_reconnect_backoff_ms": 5000 });
    const md = new grpc.Metadata(); md.set("authorization", "Bearer " + passphrase);
    const call = client.makeServerStreamRequest(`/${SERVICE}/TelemetryStream`, o => Buffer.from(ReqT.encode(ReqT.fromObject(o)).finish()),
      b => ResT.toObject(ResT.decode(b), { enums: String, longs: String }), {}, md);
    stream = call;
    call.on("data", f => {
      versuch = 0; falsch = false;
      if (!spielOk) { spielOk = true; letzteListe = 0; pruefe(); }
      for (const k of ["vehicle", "weapons", "actor", "game"]) if (f[k]) { zust[k] = f[k]; zustZeit[k] = Date.now(); }
    });
    const ende = err => {
      if (stream !== call) return;
      stream = null; spielOk = false; aktionenOk = false; zust = {}; zustZeit = {};
      try { client.close(); } catch {}
      client = null;
      if (err && err.code === grpc.status.UNAUTHENTICATED) { falsch = true; grund = "Passphrase vom Spiel nicht akzeptiert"; melde(); return; }   // nicht dauernd neu versuchen
      grund = "Spiel nicht erreichbar"; versuch++; melde();
      wiederT = setTimeout(oeffne, Math.min(10000, 1500 * versuch));
    };
    call.on("error", ende);
    call.on("end", () => ende());
  }

  async function pruefe() {   // Aktionen-Menü im Spiel an? (billige lokale Abfrage)
    if (!an || !spielOk || !akt) return;
    if (Date.now() - letzteListe < LISTE_ALLE_MS) return;
    letzteListe = Date.now();
    const l = await akt.liste({ bits: true });
    const neu = l.ok && l.aktionen.length > 0, alt = aktionenOk;
    aktionenOk = neu;
    grund = neu ? "" : (l.meldung || "Das Spiel bietet keine Aktionen an – „Game Telemetry Actions“ im Spiel einschalten");
    if (!l.ok) letzteListe = Date.now() - LISTE_ALLE_MS + 4000;
    if (alt !== neu) melde();
  }

  function stoppe() {
    an = false; clearTimeout(wiederT); clearInterval(pruefT);
    if (akt) { akt.schliessen(); akt = null; }
    if (stream) { const s = stream; stream = null; try { s.cancel(); } catch {} }
    if (client) { try { client.close(); } catch {} client = null; }
    spielOk = false; aktionenOk = false; zust = {}; zustZeit = {};
  }
  function starte(p, pw) {
    stoppe(); port = p; passphrase = pw || ""; falsch = false; versuch = 0;
    if (!passphrase) { grund = "Passphrase fehlt"; melde(); return; }
    an = true; grund = "Spiel nicht erreichbar";
    akt = aktionenModul.erzeuge({ port, passphrase });
    oeffne();
    pruefT = setInterval(() => { pruefe().catch(() => {}); }, 3000);
    melde();
  }

  return {
    starte, stoppe,
    bereit() {
      if (!an) return { ok: false, grund: grund || "Passphrase fehlt" };
      if (!spielOk) return { ok: false, grund: falsch ? "Passphrase vom Spiel nicht akzeptiert" : "Spiel nicht erreichbar (läuft Star Citizen, ist „Game Telemetry“ an?)" };
      if (!aktionenOk) return { ok: false, grund: grund || "Prüfe Spiel-Aktionen …" };
      return { ok: true, grund: "" };
    },
    /** Schlüssel (licht, fahrwerk …) → Zustand prüfen → genau eine Spielaktion. */
    async ausfuehren(key) {
      if (!spielOk || !akt) return { status: "FEHLER", meldung: "Spiel nicht verbunden" };
      const e = bitsModul.entscheide(key, zust, zustZeit);
      if (!e.aktion) return { status: e.status, meldung: e.meldung };
      const erg = await akt.ausloesen(e.aktion, { bits: true });
      if (erg.status === "UNKNOWN_ACTION" || erg.status === "MAP_INACTIVE") letzteListe = 0;
      return erg;
    },
  };
}
module.exports = { erzeugeSpiel };
