/* Sancho Telemetrie – Bits-Schiffsaktionen: Entscheidung „welche Spielaktion, und passt der Zustand?“ (Auftrag 59, 21.12.2026).
 *
 * Reine Logik ohne Netzwerk und ohne Spielaufruf (testbar). Der Server schickt nur einen Schlüssel aus der festen Preisliste (licht, fahrwerk …);
 * HIER wird daraus entschieden, ob und welche Spielaktion läuft – anhand der lokalen Telemetrie. So gibt es keine „Umschalter-Falle“:
 *   „Schilde aus“, „Triebwerke aus“, „Power aus“ sind Ein-Weg-Aktionen und laufen nur, wenn der Zustand sie noch nicht erfüllt (sonst SCHON);
 *   Licht und Fahrwerk wählen je nach Ist-Zustand die passende Richtung; Quantum spoolt nur, wenn noch kein Spool/Sprung läuft.
 * Geht eine Aktion gerade nicht (zu Fuß, kein Fahrzeug, Fahrwerk in Bewegung …), passiert nichts: keine Rückerstattung, keine Extra-Logik (Smokas Regel).
 * Ergebnis: { aktion: "<Spielaktion>" } oder { status: "SCHON" | "NICHT_MOEGLICH", meldung } */
"use strict";

const SCHLUESSEL = ["licht", "fahrwerk", "decoupled", "quantum", "schilde", "triebwerke", "power"];
const ZUSTAND_MAX_ALTER_MS = 10000;   // Fahrzeug-/Akteurdaten älter als das gelten als unbekannt (Spiel sendet sie laufend; nie auf Altem entscheiden)
const ohnePrefix = (wert, prefix) => typeof wert === "string" ? wert.replace(prefix, "") : undefined;

/** zust = zusammengeführte Telemetrie ({ vehicle, actor, … }), zeiten = { vehicle: ms, actor: ms } (Zeitpunkt des letzten Eintreffens). */
function entscheide(key, zust, zeiten = {}, jetzt = Date.now()) {
  const nein = meldung => ({ status: "NICHT_MOEGLICH", meldung });
  if (!SCHLUESSEL.includes(key)) return nein("Unbekannte Aktion");
  const frisch = k => zust?.[k] && typeof zeiten[k] === "number" && jetzt - zeiten[k] <= ZUSTAND_MAX_ALTER_MS;
  if (!frisch("actor") || !frisch("vehicle")) return nein("Kein aktueller Schiffs-Status");
  const bewegung = ohnePrefix(zust.actor.state?.locomotion, "ACTOR_LOCOMOTION_STATE_");
  if (bewegung !== "SEATED") return nein("Nicht im Schiff (zu Fuß, im Freien oder unbekannt)");
  const v = zust.vehicle.state;
  if (!v) return nein("Kein Fahrzeug");
  const p = v.power;
  switch (key) {
    case "licht":
      return { aktion: v.lights_enabled === true ? "v_lights_off" : "v_lights_on" };   // proto3: ausgeschaltet = Feld fehlt
    case "fahrwerk": {
      const gear = ohnePrefix(v.flight?.state?.gear, "VEHICLE_COMPONENT_DEPLOYMENT_STATE_");
      if (gear === "DEPLOYED") return { aktion: "v_retract_landing_system" };
      if (gear === "RETRACTED") return { aktion: "v_deploy_landing_system" };
      return nein(gear ? "Fahrwerk bewegt sich gerade" : "Dieses Schiff meldet kein Fahrwerk");
    }
    case "decoupled":
      return { aktion: "v_ifcs_vector_decoupling_toggle" };   // echter Umschalter ohne Richtung – es gibt keine falsche Richtung
    case "quantum": {
      const q = v.quantum_travel;
      if (!q) return nein("Kein Quantum-Status");
      const s = ohnePrefix(q.state, "QUANTUM_TRAVEL_STATE_");
      if (s === "ALIGNING" || s === "TRAVELING" || s === "COOLDOWN" || (typeof q.spool_ratio === "number" && q.spool_ratio > 0)) return { status: "SCHON", meldung: "Quantum-Drive spoolt oder springt schon" };
      if (s !== "IDLE") return nein("Quantum-Drive ist nicht bereit");
      return { aktion: "v_toggle_qdrive_engagement" };
    }
    case "schilde":
      if (!p) return nein("Kein Energie-Status");
      return p.shield_generators === true || p.shield_emitters === true ? { aktion: "v_power_set_shields_off" } : { status: "SCHON", meldung: "Schilde sind schon aus" };
    case "triebwerke":
      if (!p) return nein("Kein Energie-Status");
      return p.engines === true ? { aktion: "v_power_set_thrusters_off" } : { status: "SCHON", meldung: "Triebwerke sind schon aus" };
    case "power":
      if (!p) return nein("Kein Energie-Status");
      return Object.values(p).some(x => x === true) ? { aktion: "v_power_set_off" } : { status: "SCHON", meldung: "Power ist schon aus" };
  }
  return nein("Unbekannte Aktion");
}
module.exports = { entscheide, SCHLUESSEL, ZUSTAND_MAX_ALTER_MS };
