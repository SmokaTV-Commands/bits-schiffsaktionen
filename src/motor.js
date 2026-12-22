/* Bits-Schiffsaktionen (Standalone) – Motor: Cheer → Preis-Treffer → Warteschlange → Abklingzeit → Spielaktion → Einblendung.
 * Reine Logik ohne Netzwerk (Spiel und Einblendung werden hineingereicht), damit sie testbar ist.
 * Regeln: nur der GENAUE Betrag löst aus · eine Abklingzeit für alle Aktionen zusammen · Warteschlange mit Grenze (darüber verworfen) ·
 * dieselbe Ereignis-ID nur einmal · Spiel offline → nichts eingereiht, Schlange leer · Not-Aus leert die Schlange · geht eine Aktion gerade
 * nicht (zu Fuß, schon aus …) passiert nichts (keine Erstattung, kein Wiederholen). */
"use strict";

const AKTIONEN = [
  { key: "licht",      label: "Licht an/aus",         preis: 33 },
  { key: "fahrwerk",   label: "Fahrwerk ein/aus",     preis: 69 },
  { key: "decoupled",  label: "Decoupled umschalten", preis: 111 },
  { key: "quantum",    label: "Quantum-Drive spoolen", preis: 169 },
  { key: "schilde",    label: "Schilde aus",          preis: 222 },
  { key: "triebwerke", label: "Triebwerke aus",       preis: 269 },
  { key: "power",      label: "Power aus",            preis: 333 },
];
const PREIS_MIN = 1, PREIS_MAX = 100000;   // Twitch: ein Cheer hat 1 bis 100 000 Bits

function standardEinstellungen() {
  const aktionen = {};
  for (const a of AKTIONEN) aktionen[a.key] = { an: true, preis: a.preis };
  return { aktiv: true, abklingSek: 15, queueMax: 5, aktionen, spielPort: 2942, twitchClientId: "" };
}

/** Prüft Eingaben aus der Oberfläche. Gibt { ok, fehler: [..], einst } zurück; bei Fehlern wird NICHTS übernommen. */
function pruefeEinstellungen(roh, alt) {
  const fehler = [], e = JSON.parse(JSON.stringify(alt || standardEinstellungen()));
  const r = roh || {};
  if (r.abklingSek !== undefined) {
    const n = Number(r.abklingSek);
    if (!Number.isFinite(n) || n < 2 || n > 600) fehler.push("Abklingzeit: Zahl von 2 bis 600 Sekunden (das Spiel braucht mindestens 1,5 s zwischen zwei Aktionen).");
    else e.abklingSek = n;
  }
  if (r.queueMax !== undefined) {
    const n = Number(r.queueMax);
    if (!Number.isInteger(n) || n < 0 || n > 50) fehler.push("Warteschlange: ganze Zahl von 0 bis 50.");
    else e.queueMax = n;
  }
  if (r.aktionen && typeof r.aktionen === "object") {
    for (const a of AKTIONEN) {
      const x = r.aktionen[a.key]; if (!x) continue;
      if (x.an !== undefined) e.aktionen[a.key].an = x.an === true;
      if (x.preis !== undefined) {
        const n = Number(x.preis);
        if (!Number.isInteger(n) || n < PREIS_MIN || n > PREIS_MAX) fehler.push(`${a.label}: Preis muss eine ganze Zahl von ${PREIS_MIN} bis ${PREIS_MAX} sein.`);
        else e.aktionen[a.key].preis = n;
      }
    }
  }
  if (r.spielPort !== undefined) {
    const n = Number(r.spielPort);
    if (!Number.isInteger(n) || n < 1 || n > 65535) fehler.push("Spiel-Port: Zahl von 1 bis 65535.");
    else e.spielPort = n;
  }
  if (r.twitchClientId !== undefined) {
    const s = String(r.twitchClientId).trim();
    if (s && !/^[a-z0-9]{10,64}$/i.test(s)) fehler.push("Twitch Client-ID: nur Buchstaben und Ziffern.");
    else e.twitchClientId = s;
  }
  // doppelte Beträge verhindern (auch bei ausgeschalteten Aktionen, damit nichts durcheinanderkommt)
  const gesehen = new Map();
  for (const a of AKTIONEN) {
    const p = e.aktionen[a.key].preis;
    if (gesehen.has(p)) fehler.push(`Preis ${p} ist doppelt (${gesehen.get(p)} und ${a.label}). Jeder Betrag darf nur einmal vorkommen.`);
    else gesehen.set(p, a.label);
  }
  return { ok: fehler.length === 0, fehler, einst: e };
}

/** Sauberer Anzeigename (keine Steuerzeichen/Tags, gekürzt). */
const sauber = (s, n = 25) => typeof s === "string" ? s.replace(/[\u0000-\u001F\u007F<>]/g, "").trim().slice(0, n) : "";

/**
 * spiel: { bereit() → { ok, grund }, ausfuehren(key) → { status, meldung } }   (status "OK" = ausgeführt)
 * senden(ereignis): Einblendung (Overlay) · speichern(einst): Einstellungen sichern · jetzt/setzeTimer: für Tests austauschbar
 */
function erzeugeMotor({ einst, spiel, senden = () => {}, speichern = () => {}, log = () => {}, jetzt = Date.now, timer = setTimeout, abbruch = clearTimeout }) {
  let queue = [], laeuft = false, naechsterOk = 0, letzteAktion = 0, t = null;
  const gesehen = new Set(), protokoll = [];
  const eintrag = (text, art = "info") => { protokoll.unshift({ t: jetzt(), art, text }); if (protokoll.length > 40) protokoll.pop(); log(text); };
  const ausVerz = () => new Map(AKTIONEN.map(a => [a.key, a]));

  function offlineZustand() {
    const b = spiel.bereit();
    return !(einst.aktiv && b.ok);
  }
  const zustandSenden = () => senden({ typ: "zustand", offline: offlineZustand() });

  function plane() {
    if (laeuft || !queue.length) return;
    const warte = naechsterOk - jetzt();
    if (warte > 0) { abbruch(t); t = timer(plane, warte + 5); return; }
    lauf().catch(e => { laeuft = false; eintrag("Interner Fehler: " + String(e.message || e).slice(0, 100), "fehler"); });
  }
  async function lauf() {
    laeuft = true;
    const b = queue.shift(), a = ausVerz().get(b.key);
    let erg;
    try {
      if (!einst.aktiv) erg = { status: "ABGELEHNT", meldung: "Not-Aus" };
      else if (b.ohneSpiel) erg = { status: "OK" };   // Trockenlauf: nur Einblendung, keine Spielaktion
      else if (!spiel.bereit().ok) erg = { status: "FEHLER", meldung: "Bordsysteme offline" };
      else erg = await spiel.ausfuehren(b.key);
    } catch (e) { erg = { status: "FEHLER", meldung: String(e.message || e).slice(0, 80) }; }
    if (erg.status === "OK") {
      letzteAktion = jetzt(); naechsterOk = letzteAktion + Math.round(einst.abklingSek * 1000);
      if (einst.aktiv) senden({ typ: "aktion", name: b.name, key: b.key, label: a.label });   // nach Not-Aus nicht mehr einblenden
      eintrag(`${a.label} von ${b.name}${b.test ? " (Test)" : ""}: ausgeführt`, "ok");
    } else {
      eintrag(`${a.label} von ${b.name}${b.test ? " (Test)" : ""}: nichts passiert – ${erg.meldung || erg.status}`, "nichts");
    }
    laeuft = false; plane();
  }

  return {
    /** Ein Cheer. Gibt { ergebnis, grund } zurück (ergebnis: eingereiht | ignoriert). */
    onCheer({ id, name, bits, anonym = false, test = false, ohneSpiel = false }) {
      const n = anonym ? "Anonym" : (sauber(name) || "Anonym");
      if (id) { if (gesehen.has(id)) return { ergebnis: "ignoriert", grund: "doppelt" }; gesehen.add(id); if (gesehen.size > 1000) gesehen.delete(gesehen.values().next().value); }
      if (!einst.aktiv) { eintrag(`${bits} Bits von ${n}: ignoriert (App ist AUS)`); return { ergebnis: "ignoriert", grund: "aus" }; }
      const treffer = AKTIONEN.find(a => einst.aktionen[a.key].an && einst.aktionen[a.key].preis === bits);
      if (!treffer || !Number.isInteger(bits)) { eintrag(`${bits} Bits von ${n}: kein Preis passt – ignoriert`); return { ergebnis: "ignoriert", grund: "kein_preis" }; }
      const b = ohneSpiel ? { ok: true } : spiel.bereit();
      if (!b.ok) { eintrag(`${treffer.label} von ${n}: Bordsysteme offline – ignoriert`, "nichts"); return { ergebnis: "ignoriert", grund: "offline" }; }
      if (queue.length >= einst.queueMax) { eintrag(`${treffer.label} von ${n}: Warteschlange voll – verworfen`, "nichts"); return { ergebnis: "ignoriert", grund: "voll" }; }
      queue.push({ key: treffer.key, name: n, test, ohneSpiel });
      eintrag(`${treffer.label} von ${n}${test ? " (Test)" : ""}: eingereiht`);
      plane();
      return { ergebnis: "eingereiht", grund: treffer.key };
    },
    /** AN/AUS. AUS = Not-Aus: Schlange wird geleert. */
    setAktiv(an) {
      einst.aktiv = an === true;
      if (!einst.aktiv) { const k = queue.length; queue = []; abbruch(t); eintrag(`NOT-AUS${k ? `: ${k} wartende gelöscht` : ""}`, "nichts"); }
      else eintrag("App eingeschaltet");
      speichern(einst); zustandSenden();
    },
    /** Spiel meldet sich neu (poller): bei offline Schlange leeren. */
    spielGeaendert() { if (!spiel.bereit().ok && queue.length) { eintrag(`Bordsysteme offline: ${queue.length} wartende gelöscht`, "nichts"); queue = []; abbruch(t); } zustandSenden(); },
    uebernehmen(neu) { Object.assign(einst, neu); if (letzteAktion) naechsterOk = letzteAktion + Math.round(einst.abklingSek * 1000); speichern(einst); zustandSenden(); plane(); },   // geänderte Abklingzeit gilt sofort
    status() {
      const b = spiel.bereit();
      return { aktiv: einst.aktiv, wartend: queue.length, laeuft, abklingNochMs: Math.max(0, naechsterOk - jetzt()), spielBereit: b.ok, spielGrund: b.ok ? "" : b.grund, offline: offlineZustand(), protokoll: protokoll.slice(0, 20) };
    },
    overlayZustand: () => ({ typ: "zustand", offline: offlineZustand() }),
  };
}

module.exports = { AKTIONEN, standardEinstellungen, pruefeEinstellungen, erzeugeMotor, sauber, PREIS_MIN, PREIS_MAX };
