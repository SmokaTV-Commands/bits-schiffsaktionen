/* Sancho Telemetrie – Spiel-Aktionen (gRPC ListTriggerableActions + TriggerGameAction auf 127.0.0.1:2942).
 *
 * UNABHÄNGIG VON ANDEREN DIENSTEN: Diese Datei kennt nur das Spiel – keinen Server, keine Operation, keine Rechte. Sie ist der Baustein, den die
 * spätere Community-Auskopplung „StarDeck – Smoka Edition“ unverändert wiederverwenden kann (Knopf → ausloesen(name)). Wer entscheidet, WANN eine
 * Aktion läuft (Offizier per Dashboard, später Touch-Knopf am eigenen Schiff), liegt außerhalb: kern.js (Rückkanal zum Orga-Server).
 *
 * Spielregeln (CIG, Comm-Link 21500 / SDK-Doku), hier fest eingebaut:
 *  - Nur auf ausdrücklichen Befehl, eine Aktion pro Aufruf: keine Schleifen, keine Automatik, kein Wiederholen bei Fehlern.
 *  - Nur diese Liste (ERLAUBT), keine Kampfaktionen; GESPERRT nie, egal wer fragt.
 *  - Das Spiel limitiert stark (Status RATE_LIMITED): dann wird NICHT erneut versucht, sondern 10 s pausiert; zusätzlich mindestens MIN_ABSTAND_MS
 *    zwischen zwei Aktionen. Gehalten wird nie (hold_ms wird nie gesendet).
 *  - Ob Aktionen überhaupt gehen, bestimmt der Spieler im Spiel (Menü „Game Telemetry Actions“); ohne das antwortet das Spiel mit Fehler/Status.
 * Benutzung:  const a = erzeuge({ port: 2942, passphrase });  await a.liste();  await a.ausloesen("v_lights_on");  a.schliessen();
 * Antworten: { status, meldung } mit status ∈ OK | ABGELEHNT | UNKNOWN_ACTION | MAP_INACTIVE | RATE_LIMITED | FAILED | HOLD_NOT_ALLOWED | FILTERED | FEHLER */
"use strict";
const grpc = require("@grpc/grpc-js");
const protobuf = require("protobufjs");
const { TYPES_PROTO, API_PROTO } = require("./proto-text.js");

const SERVICE = "sc.game.telemetry.v1.GameTelemetryService";
const MIN_ABSTAND_MS = 1500, RATE_PAUSE_MS = 10000, FRIST_MS = 4000;

/** Nur diese Aktionen sind erlaubt (Namen wie in ListTriggerableActions, zolij-Katalog 5.0.202.10025). Deckungsgleich mit dem Server (telemetrie.js AKTIONEN). */
const ERLAUBT = new Set([
  "v_lights_on", "v_lights_off", "v_deploy_landing_system", "v_retract_landing_system", "v_atc_request", "v_invoke_ping", "v_target_hail",
  "v_master_mode_set_nav", "v_master_mode_set_scm", "v_power_set_shields_on", "v_power_set_shields_off", "v_power_set_weapons_on", "v_power_set_weapons_off",
  "v_toggle_qdrive_engagement",
]);
/** Zusätzlich NUR für die Bits-Schiffsaktionen (bits.js, Auftrag 59; Smokas eigenes Gerät, vom Server freigegeben): `ausloesen(name, { bits: true })`. Ohne dieses Flag bleiben sie gesperrt. */
const BITS_ERLAUBT = new Set([
  "v_lights_on", "v_lights_off", "v_deploy_landing_system", "v_retract_landing_system", "v_ifcs_vector_decoupling_toggle", "v_toggle_qdrive_engagement",
  "v_power_set_shields_off", "v_power_set_thrusters_off", "v_power_set_off",
]);
/** Nie – Selbstzerstörung, Schleudersitz, Notausstieg. */
const GESPERRT = new Set(["v_self_destruct", "v_eject", "v_emergency_exit"]);

const root = new protobuf.Root();
protobuf.parse(TYPES_PROTO, root, { keepCase: true });
protobuf.parse(API_PROTO, root, { keepCase: true });
const T = n => root.lookupType("sc.game.telemetry.v1." + n);
const TrigReq = T("TriggerGameActionRequest"), TrigRes = T("TriggerGameActionResponse"), ListReq = T("ListTriggerableActionsRequest"), ListRes = T("ListTriggerableActionsResponse");
const enc = (Typ, o) => Buffer.from(Typ.encode(Typ.fromObject(o)).finish());

const STATUS_TEXT = {
  OK: "ausgeführt", UNKNOWN_ACTION: "Das Spiel kennt diese Aktion nicht", MAP_INACTIVE: "Gerade nicht möglich (falsches Fahrzeug oder Spielzustand)",
  RATE_LIMITED: "Das Spiel bremst gerade", FAILED: "Das Spiel hat es nicht ausgeführt", HOLD_NOT_ALLOWED: "Halten ist nicht erlaubt", FILTERED: "Das Spiel hat es gefiltert",
};

function erzeuge({ port = 2942, passphrase, jetzt = Date.now } = {}) {
  let client = null, letzte = 0, pauseBis = 0, zu = false;
  const hole = () => {
    if (!client) client = new grpc.Client(`127.0.0.1:${port}`, grpc.credentials.createInsecure(), { "grpc.initial_reconnect_backoff_ms": 1000, "grpc.max_reconnect_backoff_ms": 5000 });
    return client;
  };
  const md = () => { const m = new grpc.Metadata(); m.set("authorization", "Bearer " + passphrase); return m; };
  const rufe = (methode, ReqTyp, ResTyp, body) => new Promise((ok, fehl) => {
    hole().makeUnaryRequest(`/${SERVICE}/${methode}`, o => enc(ReqTyp, o), b => ResTyp.toObject(ResTyp.decode(b), { enums: String, longs: String }), body, md(), { deadline: Date.now() + FRIST_MS },
      (err, res) => err ? fehl(err) : ok(res));
  });
  const grpcFehler = err => err?.code === grpc.status.UNAUTHENTICATED ? "Passphrase vom Spiel nicht akzeptiert"
    : err?.code === grpc.status.DEADLINE_EXCEEDED || err?.code === grpc.status.UNAVAILABLE ? "Spiel nicht erreichbar"
    : err?.code === grpc.status.PERMISSION_DENIED || err?.code === grpc.status.UNIMPLEMENTED ? "Im Spiel sind „Game Telemetry Actions“ nicht eingeschaltet"
    : "Spiel-Fehler: " + String(err?.details || err?.message || err).slice(0, 80);

  return {
    ERLAUBT, GESPERRT,
    /** Welche Aktionen bietet das Spiel gerade an? → { ok, aktionen: [Namen, nur ERLAUBTE], meldung? } */
    async liste({ bits = false } = {}) {
      if (zu) return { ok: false, aktionen: [], meldung: "geschlossen" };
      try {
        const r = await rufe("ListTriggerableActions", ListReq, ListRes, {});
        return { ok: true, aktionen: (r.actions || []).map(a => a.action_name).filter(n => (ERLAUBT.has(n) || (bits && BITS_ERLAUBT.has(n))) && !GESPERRT.has(n)) };
      } catch (e) { return { ok: false, aktionen: [], meldung: grpcFehler(e) }; }
    },
    /** Genau eine Aktion auslösen. Kein Halten, kein Wiederholen. */
    async ausloesen(name, { bits = false } = {}) {
      if (zu) return { status: "FEHLER", meldung: "geschlossen" };
      if (typeof name !== "string" || GESPERRT.has(name) || !(ERLAUBT.has(name) || (bits && BITS_ERLAUBT.has(name)))) return { status: "ABGELEHNT", meldung: "Diese Aktion ist nicht erlaubt" };
      const t = jetzt();
      if (t < pauseBis) return { status: "RATE_LIMITED", meldung: "Das Spiel bremst gerade – kurz warten" };
      if (t - letzte < MIN_ABSTAND_MS) return { status: "RATE_LIMITED", meldung: "Zu schnell nacheinander – kurz warten" };
      letzte = t;
      try {
        const r = await rufe("TriggerGameAction", TrigReq, TrigRes, { action_name: name });   // hold_ms bewusst nie gesetzt
        const s = String(r.status || "").replace("TRIGGER_GAME_ACTION_STATUS_", "") || "FAILED";
        const status = s in STATUS_TEXT ? s : "FAILED";
        if (status === "RATE_LIMITED") pauseBis = jetzt() + RATE_PAUSE_MS;
        return { status, meldung: STATUS_TEXT[status] };
      } catch (e) { return { status: "FEHLER", meldung: grpcFehler(e) }; }
    },
    schliessen() { zu = true; if (client) { try { client.close(); } catch {} client = null; } },
  };
}
module.exports = { erzeuge, ERLAUBT, BITS_ERLAUBT, GESPERRT, MIN_ABSTAND_MS, RATE_PAUSE_MS };
