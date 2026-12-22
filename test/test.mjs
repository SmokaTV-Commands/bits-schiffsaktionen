// Ende-zu-Ende-Test der Standalone-App (Black-Box gegen dist\Bits-Schiffsaktionen): Spiel-Attrappe (gRPC, Passphrase, Schiffsmodell) + Twitch-Attrappe
// (Device-Code, Token, Validate, EventSub-WebSocket). Keine echten Bits, kein Ton, kein OBS. Aufruf: tools\node\node.exe test\test.mjs
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import http from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const HIER = path.resolve(import.meta.dirname, "..");
const APP = path.join(HIER, "dist", "Bits-Schiffsaktionen");
const req = createRequire(path.join(HIER, "package.json"));
const grpc = req("@grpc/grpc-js"), protobuf = req("protobufjs");
const { TYPES_PROTO, API_PROTO } = createRequire(import.meta.url)("../src/proto-text.js");
const PORT = 47391, SPIELPORT = 29441, TWPORT = 29442, PASS = "test-wort-geheim-123";
const TOKEN_A = "acc-token-GEHEIM-" + "a".repeat(20), TOKEN_R = "ref-token-GEHEIM-" + "r".repeat(20);

let ok = 0, fehl = 0;
const pruefe = (name, bed, info = "") => { if (bed) { ok++; console.log("  ✔", name); } else { fehl++; console.log("  ✘", name, info, "| Aufrufe:", JSON.stringify(spiel.aufrufe.map(a => a.name))); } };
const warte = ms => new Promise(r => setTimeout(r, ms));
const bis = async (f, ms = 12000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await warte(60); } return false; };

/* ── Spiel-Attrappe ── */
const root = new protobuf.Root(); protobuf.parse(TYPES_PROTO, root, { keepCase: true }); protobuf.parse(API_PROTO, root, { keepCase: true });
const T = n => root.lookupType("sc.game.telemetry.v1." + n);
const enc = (Typ, o) => Buffer.from(Typ.encode(Typ.fromObject(o)).finish()), dec = (Typ, b) => Typ.toObject(Typ.decode(b), { enums: String });
const def = (name, Rq, Rs, stream) => ({ path: "/sc.game.telemetry.v1.GameTelemetryService/" + name, requestStream: false, responseStream: stream,
  requestSerialize: o => enc(T(Rq), o), requestDeserialize: b => dec(T(Rq), b), responseSerialize: o => enc(T(Rs), o), responseDeserialize: b => dec(T(Rs), b) });
const frisch = () => ({ lights: false, gear: "RETRACTED", power: { powerplants: true, engines: true, weapons: true, shield_generators: true, shield_emitters: true }, qt: "IDLE", spool: 0, loco: "SEATED", coupled: true });
const spiel = { aufrufe: [], aktionenAn: true, antwort: () => "OK", schiff: frisch(),
  angeboten: ["v_lights_on", "v_lights_off", "v_deploy_landing_system", "v_retract_landing_system", "v_ifcs_vector_decoupling_toggle", "v_toggle_qdrive_engagement", "v_power_set_shields_off", "v_power_set_thrusters_off", "v_power_set_off", "v_self_destruct"] };
const wirke = n => { const s = spiel.schiff, p = s.power;
  if (n === "v_lights_on") s.lights = true; else if (n === "v_lights_off") s.lights = false;
  else if (n === "v_deploy_landing_system") s.gear = "DEPLOYED"; else if (n === "v_retract_landing_system") s.gear = "RETRACTED";
  else if (n === "v_ifcs_vector_decoupling_toggle") s.coupled = !s.coupled;
  else if (n === "v_toggle_qdrive_engagement") { s.qt = "ALIGNING"; s.spool = 0.2; }
  else if (n === "v_power_set_shields_off") p.shield_generators = p.shield_emitters = false;
  else if (n === "v_power_set_thrusters_off") p.engines = false;
  else if (n === "v_power_set_off") for (const k of Object.keys(p)) p[k] = false; };
const auth = call => call.metadata.get("authorization")[0] === "Bearer " + PASS;
const frame = () => { const s = spiel.schiff, power = {}; for (const [k, v] of Object.entries(s.power)) if (v) power[k] = true;
  return { vehicle: { state: { name: "Prospector", health: 0.9, ...(s.lights ? { lights_enabled: true } : {}), flight: { state: { gear: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_" + s.gear } },
      power, quantum_travel: { state: "QUANTUM_TRAVEL_STATE_" + s.qt, ...(s.spool ? { spool_ratio: s.spool } : {}) } } }, actor: { state: { locomotion: "ACTOR_LOCOMOTION_STATE_" + s.loco } } }; };
const gs = new grpc.Server();
gs.addService({ TelemetryStream: def("TelemetryStream", "TelemetryStreamRequest", "TelemetryStreamResponse", true), TriggerGameAction: def("TriggerGameAction", "TriggerGameActionRequest", "TriggerGameActionResponse", false),
  ListTriggerableActions: def("ListTriggerableActions", "ListTriggerableActionsRequest", "ListTriggerableActionsResponse", false) }, {
  TelemetryStream(call) { if (!auth(call)) { call.emit("error", { code: grpc.status.UNAUTHENTICATED, details: "nope", metadata: new grpc.Metadata() }); return; } const t = setInterval(() => call.write(frame()), 120); call.on("cancelled", () => clearInterval(t)); call.on("close", () => clearInterval(t)); },
  ListTriggerableActions(call, cb) { if (!auth(call)) return cb({ code: grpc.status.UNAUTHENTICATED, details: "nope" }); if (!spiel.aktionenAn) return cb({ code: grpc.status.PERMISSION_DENIED, details: "off" }); cb(null, { actions: spiel.angeboten.map(n => ({ action_name: n, category: "x", holdable: false })) }); },
  TriggerGameAction(call, cb) { if (!auth(call)) return cb({ code: grpc.status.UNAUTHENTICATED, details: "nope" }); const n = call.request.action_name, st = spiel.antwort(n); spiel.aufrufe.push({ name: n, hold: call.request.hold_ms, t: Date.now() }); if (st === "OK") wirke(n); cb(null, { status: "TRIGGER_GAME_ACTION_STATUS_" + st, message: "" }); },
});
await new Promise((res, rej) => gs.bindAsync("127.0.0.1:" + SPIELPORT, grpc.ServerCredentials.createInsecure(), e => e ? rej(e) : res()));

/* ── Twitch-Attrappe (HTTP + minimaler WebSocket-Server) ── */
const tw = { devicePolls: 0, deviceAnfragen: [], tokenAnfragen: [], validateTokens: [], abos: [], sockets: [], welcomeSek: 10, tokenGueltig: true, refreshZaehler: 0 };
const body = rq => new Promise(r => { let s = ""; rq.on("data", d => s += d); rq.on("end", () => r(Object.fromEntries(new URLSearchParams(s)))); });
const jsonAntw = (rs, code, o) => { rs.writeHead(code, { "Content-Type": "application/json" }); rs.end(JSON.stringify(o)); };
const twServer = http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, "http://x");
  if (u.pathname === "/oauth2/device") { const b = await body(rq); tw.deviceAnfragen.push(b); if (b.client_id !== "testclientid12345") return jsonAntw(rs, 400, { status: 400, message: "invalid client" });
    return jsonAntw(rs, 200, { device_code: "dev-123", user_code: "ABCDEFGH", verification_uri: "https://www.twitch.tv/activate?device-code=ABCDEFGH", expires_in: 300, interval: 2 }); }
  if (u.pathname === "/oauth2/token") { const b = await body(rq); tw.tokenAnfragen.push(b);
    if (b.grant_type === "refresh_token") { tw.refreshZaehler++; if (b.refresh_token !== TOKEN_R) return jsonAntw(rs, 400, { message: "Invalid refresh token" }); tw.tokenGueltig = true; return jsonAntw(rs, 200, { access_token: TOKEN_A, refresh_token: TOKEN_R, scope: ["bits:read"] }); }
    if (++tw.devicePolls < 2) return jsonAntw(rs, 400, { status: 400, message: "authorization_pending" });
    return jsonAntw(rs, 200, { access_token: TOKEN_A, refresh_token: TOKEN_R, scope: ["bits:read"], token_type: "bearer" }); }
  if (u.pathname === "/oauth2/validate") { tw.validateTokens.push(rq.headers.authorization); if (!tw.tokenGueltig || rq.headers.authorization !== "OAuth " + TOKEN_A) return jsonAntw(rs, 401, { status: 401, message: "invalid access token" });
    return jsonAntw(rs, 200, { client_id: "testclientid12345", login: "fremderstreamer", scopes: ["bits:read"], user_id: "424242", expires_in: 14000 }); }
  if (u.pathname === "/helix/eventsub/subscriptions" && rq.method === "POST") { let s = ""; for await (const d of rq) s += d; tw.abos.push({ ...JSON.parse(s), auth: rq.headers.authorization, cid: rq.headers["client-id"] }); return jsonAntw(rs, 202, { data: [{ id: "abo1" }] }); }
  rs.writeHead(404); rs.end();
});
function wsSenden(sock, obj) { const p = Buffer.from(JSON.stringify(obj)); let h; if (p.length < 126) h = Buffer.from([0x81, p.length]); else { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(p.length, 2); } sock.write(Buffer.concat([h, p])); }
twServer.on("upgrade", (rq, sock) => {
  const key = rq.headers["sec-websocket-key"];
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64") + "\r\n\r\n");
  const eintrag = { sock, pfad: rq.url, id: "sess-" + (tw.sockets.length + 1) }; tw.sockets.push(eintrag);
  sock.on("data", () => {}); sock.on("error", () => {}); sock.on("close", () => { eintrag.zu = true; });
  const msg = (typ, payload, extra = {}) => ({ metadata: { message_id: "m" + Math.random().toString(36).slice(2), message_type: typ, message_timestamp: new Date().toISOString(), ...extra }, payload });
  eintrag.msg = msg;
  wsSenden(sock, msg("session_welcome", { session: { id: eintrag.id, status: "connected", keepalive_timeout_seconds: tw.welcomeSek, reconnect_url: null } }));
});
await new Promise(r => twServer.listen(TWPORT, "127.0.0.1", r));
const aktiverSocket = () => [...tw.sockets].reverse().find(s => !s.zu);
const cheerSenden = (bits, { name = "Fan1", anonym = false, id } = {}) => { const s = aktiverSocket(); wsSenden(s.sock, s.msg("notification", { subscription: { type: "channel.cheer" }, event: { is_anonymous: anonym, user_name: anonym ? null : name, user_login: name.toLowerCase(), bits, message: "cheer" + bits, broadcaster_user_id: "424242" } }, { subscription_type: "channel.cheer", ...(id ? { message_id: id } : {}) })); };

/* ── App starten ── */
const daten = mkdtempSync(path.join(tmpdir(), "bits-app-"));
let proz = null, konsole = "";
const startApp = () => { proz = spawn(path.join(APP, "runtime", "node.exe"), [path.join(APP, "app", "app.js"), "--port", String(PORT)], {
  env: { ...process.env, BITS_DATA: daten, BITS_TWITCH_ID: `http://127.0.0.1:${TWPORT}`, BITS_TWITCH_API: `http://127.0.0.1:${TWPORT}`, BITS_TWITCH_WS: `ws://127.0.0.1:${TWPORT}/ws`, NODE_TLS_REJECT_UNAUTHORIZED: "1" }, windowsHide: true }); proz.stdout.on("data", d => konsole += d); proz.stderr.on("data", d => konsole += d); return proz; };
const stoppApp = async () => { const p = proz; if (!p || p.exitCode !== null) return; p.kill(); await bis(() => p.exitCode !== null, 5000); };
const U = "http://127.0.0.1:" + PORT;
const get = async p => (await fetch(U + p, { cache: "no-store" })).json();
const post = async (p, o) => { const r = await fetch(U + p, { method: "POST", headers: { "Content-Type": "application/json", "X-Bits-App": "1" }, body: JSON.stringify(o || {}) }); return { status: r.status, d: await r.json().catch(() => ({})) }; };
const st = async () => { for (let i = 0; i < 50; i++) { try { return await get("/api/status"); } catch { await warte(100); } } return get("/api/status"); };
const cheer = async (key, extra) => { await warte(400); return post("/api/test", { key, ...extra }); };   // 400 ms: die Attrappe sendet alle 120 ms einen neuen Zustand
const nach = n => spiel.aufrufe.length >= n;
const namen = () => spiel.aufrufe.map(a => a.name);
const ruhe = () => bis(async () => { const m = (await st()).motor; return m.wartend === 0 && !m.laeuft && m.abklingNochMs === 0; }, 40000);
const reset = () => { spiel.aufrufe.length = 0; spiel.schiff = frisch(); spiel.antwort = () => "OK"; spiel.aktionenAn = true; };

try {
  console.log("Start + Sicherheit");
  startApp();
  pruefe("App antwortet", await bis(async () => { try { await st(); return true; } catch { return false; } }, 8000), konsole);
  let s = await st();
  pruefe("Standardpreise 33/69/111/169/222/269/333", JSON.stringify(s.aktionenListe.map(a => s.einst.aktionen[a.key].preis)) === "[33,69,111,169,222,269,333]");
  pruefe("Standard Abklingzeit 15, Schlange 5, AN", s.einst.abklingSek === 15 && s.einst.queueMax === 5 && s.motor.aktiv === true);
  pruefe("Ohne Passphrase: Spiel nicht bereit", s.motor.spielBereit === false);
  let r = { status: await new Promise(ok => { const q = http.request({ host: "127.0.0.1", port: PORT, path: "/api/status", headers: { Host: "evil.example.com" } }, x => { x.resume(); ok(x.statusCode); }); q.on("error", () => ok(0)); q.end(); }) };
  pruefe("Fremder Host-Header abgelehnt (DNS-Rebinding)", r.status === 403, r.status);
  r = await fetch(U + "/api/aktiv", { method: "POST", body: JSON.stringify({ an: false }) });
  pruefe("POST ohne Schutzkopf abgelehnt", r.status === 403);
  r = await fetch(U + "/api/aktiv", { method: "POST", headers: { "X-Bits-App": "1", Origin: "http://evil.example.com" }, body: "{}" });
  pruefe("POST mit fremder Herkunft abgelehnt", r.status === 403);
  pruefe("Noch aktiv nach den Angriffsversuchen", (await st()).motor.aktiv === true);
  const html = await (await fetch(U + "/")).text(), ov = await (await fetch(U + "/overlay")).text();
  pruefe("Seiten ausgeliefert (Einstellungen + Overlay)", html.includes("Bits-Schiffsaktionen") && ov.includes("Bordsysteme offline"));

  console.log("Overlay-Strom + offline");
  const ovEv = []; const ctl = new AbortController();
  (async () => { try { const res = await fetch(U + "/api/overlay", { signal: ctl.signal }); const rd = res.body.getReader(), dc = new TextDecoder(); let puf = ""; for (;;) { const { value, done } = await rd.read(); if (done) break; puf += dc.decode(value); let i; while ((i = puf.indexOf("\n\n")) >= 0) { const z = puf.slice(0, i); puf = puf.slice(i + 2); const m = z.match(/^data: (.*)$/m); if (m) ovEv.push(JSON.parse(m[1])); } } } catch {} })();
  pruefe("Overlay bekommt Startzustand offline (Spiel fehlt)", await bis(() => ovEv.some(e => e.typ === "zustand" && e.offline === true), 4000));
  r = await cheer("licht");
  pruefe("Cheer ohne Spiel: ignoriert, nichts eingereiht", r.d.ergebnis === "ignoriert" && r.d.grund === "offline" && (await st()).motor.wartend === 0);

  console.log("Spiel verbinden");
  r = await post("/api/passphrase", { passphrase: "falsch" });
  pruefe("Falsche Passphrase: Spiel nicht bereit, Meldung vorhanden", await bis(async () => { const x = (await st()).motor; return !x.spielBereit && x.spielGrund.length > 5; }, 6000), JSON.stringify((await st()).motor.spielGrund));
  r = await post("/api/einstellungen", { spielPort: SPIELPORT }); pruefe("Spiel-Port gespeichert", r.d.ok === true);
  await post("/api/passphrase", { passphrase: PASS });
  pruefe("Richtige Passphrase: bereit", await bis(async () => (await st()).motor.spielBereit, 8000), JSON.stringify((await st()).motor));
  pruefe("Overlay: offline wieder weg", await bis(() => ovEv.at(-1)?.typ === "zustand" && ovEv.at(-1).offline === false, 4000));
  await post("/api/einstellungen", { abklingSek: 2 });

  console.log("Jeder Preis → richtige Spielaktion + Einblendung");
  const faelle = [["licht", 33, "v_lights_on"], ["fahrwerk", 69, "v_deploy_landing_system"], ["decoupled", 111, "v_ifcs_vector_decoupling_toggle"], ["quantum", 169, "v_toggle_qdrive_engagement"],
    ["schilde", 222, "v_power_set_shields_off"], ["triebwerke", 269, "v_power_set_thrusters_off"], ["power", 333, "v_power_set_off"]];
  for (const [key, bits, aktion] of faelle) {
    reset(); ovEv.length = 0;
    r = await post("/api/test", { key, betrag: bits, name: "Fan_" + key });
    const sehen = await bis(() => nach(1), 5000);
    pruefe(`${bits} Bits (${key}) → ${aktion}`, r.d.ergebnis === "eingereiht" && sehen && namen()[0] === aktion && !spiel.aufrufe[0].hold, JSON.stringify(namen()));
    pruefe(`   Einblendung mit Name und Aktion (${key})`, await bis(() => ovEv.some(e => e.typ === "aktion" && e.key === key && e.name === "Fan_" + key && e.label), 3000));
    await warte(2200);   // Abklingzeit abwarten
  }

  console.log("Falscher Betrag / Anonym / doppelt");
  reset(); ovEv.length = 0;
  for (const b of [1, 32, 34, 68, 70, 100, 332, 334, 1000, 0, -33, 33.5]) { r = await post("/api/test", { key: "licht", betrag: b }); if (r.d.ergebnis !== "ignoriert") pruefe("Betrag " + b + " ignoriert", false, JSON.stringify(r.d)); }
  await warte(600); pruefe("Falsche Beträge (1,32,34,68,70,100,332,334,1000,0,-33,33.5): nichts passiert", spiel.aufrufe.length === 0 && (await st()).motor.wartend === 0);
  r = await post("/api/test", { key: "licht", anonym: true, name: "Geheim" });
  await bis(() => ovEv.some(e => e.typ === "aktion"), 3000);
  pruefe("Anonym: Einblendung zeigt „Anonym“", ovEv.find(e => e.typ === "aktion")?.name === "Anonym");
  await warte(2200);

  console.log("Abklingzeit + Warteschlange mit Grenze");
  await post("/api/einstellungen", { abklingSek: 3, queueMax: 2 }); await ruhe(); reset();
  const t0 = Date.now();
  const erg = []; for (let i = 0; i < 5; i++) erg.push((await post("/api/test", { key: "decoupled" })).d.grund);
  pruefe("1 läuft sofort, 2 warten, Rest verworfen („voll“)", erg.filter(x => x === "voll").length === 2 && erg.filter(x => x === "decoupled").length === 3, JSON.stringify(erg));
  pruefe("Schlange zeigt 2 wartend", (await st()).motor.wartend === 2 || (await st()).motor.wartend === 1);
  pruefe("Alle 3 laufen nacheinander ab", await bis(() => nach(3), 12000));
  const ab = spiel.aufrufe.map(a => a.t); const l1 = ab[1] - ab[0], l2 = ab[2] - ab[1];
  pruefe(`Abstand zwischen den Aktionen ≥ Abklingzeit 3 s (${l1} / ${l2} ms)`, l1 >= 2950 && l2 >= 2950);
  await warte(500); pruefe("Danach genau 3 Aufrufe, Schlange leer", spiel.aufrufe.length === 3 && (await st()).motor.wartend === 0);
  await post("/api/einstellungen", { abklingSek: 2, queueMax: 5 });

  console.log("Umschalter-Falle / nur im Schiff / Spielfehler");
  await ruhe(); reset(); spiel.schiff.power.shield_generators = spiel.schiff.power.shield_emitters = false;
  await cheer("schilde"); await warte(900); pruefe("Schilde schon aus → keine Spielaktion", spiel.aufrufe.length === 0);
  await ruhe(); reset(); spiel.schiff.lights = true; await cheer("licht"); await bis(() => nach(1)); pruefe("Licht schon an → v_lights_off (richtige Richtung)", namen()[0] === "v_lights_off"); await warte(2200);
  await ruhe(); reset(); spiel.schiff.gear = "DEPLOYED"; await cheer("fahrwerk"); await bis(() => nach(1)); pruefe("Fahrwerk draußen → einfahren", namen()[0] === "v_retract_landing_system"); await warte(2200);
  await ruhe(); reset(); spiel.schiff.gear = "DEPLOYING"; await cheer("fahrwerk"); await warte(900); pruefe("Fahrwerk in Bewegung → nichts", spiel.aufrufe.length === 0);
  await ruhe(); reset(); spiel.schiff.qt = "ALIGNING"; spiel.schiff.spool = 0.4; await cheer("quantum"); await warte(900); pruefe("Quantum spoolt schon → nichts (kein Abbruch)", spiel.aufrufe.length === 0);
  await ruhe(); reset(); spiel.schiff.power.engines = false; await cheer("triebwerke"); await warte(900); pruefe("Triebwerke schon aus → nichts", spiel.aufrufe.length === 0);
  await ruhe(); reset(); for (const k of Object.keys(spiel.schiff.power)) spiel.schiff.power[k] = false; await cheer("power"); await warte(900); pruefe("Power schon aus → nichts", spiel.aufrufe.length === 0);
  await ruhe(); reset(); spiel.schiff.loco = "ON_FOOT"; await cheer("licht"); await warte(900); pruefe("Zu Fuß → nichts", spiel.aufrufe.length === 0);
  await ruhe(); reset(); spiel.antwort = () => "RATE_LIMITED"; ovEv.length = 0; await cheer("licht"); await warte(1200);
  pruefe("Spiel meldet RATE_LIMITED: keine Einblendung, kein Wiederholen", spiel.aufrufe.length === 1 && !ovEv.some(e => e.typ === "aktion"));
  await warte(2000); pruefe("   … und auch später kein zweiter Versuch", spiel.aufrufe.length === 1); await warte(9000);   // Spielpause 10 s abwarten
  await ruhe(); reset(); spiel.schiff.lights = false; await cheer("licht"); await bis(() => nach(1)); await warte(2300);
  pruefe("Keine verbotene Aktion je gesendet (self_destruct u. a.)", !spiel.aufrufe.some(a => /destruct|eject|emergency/.test(a.name)));

  console.log("Aktionen einzeln aus / Preise frei / doppelte Preise");
  await ruhe(); reset(); r = await post("/api/einstellungen", { aktionen: { licht: { an: false } } }); pruefe("Licht ausgeschaltet gespeichert", r.d.ok);
  r = await cheer("licht"); await warte(700); pruefe("Ausgeschaltete Aktion löst nicht aus", r.d.grund === "kein_preis" && spiel.aufrufe.length === 0);
  await post("/api/einstellungen", { aktionen: { licht: { an: true } } });
  const vorher = JSON.stringify((await st()).einst.aktionen);
  r = await post("/api/einstellungen", { aktionen: { licht: { preis: 69 } } });
  pruefe("Doppelter Preis (Licht=69 wie Fahrwerk) abgelehnt, mit Meldung", r.status === 400 && /doppelt/.test((r.d.fehler || []).join(" ")));
  pruefe("   … und nichts übernommen", JSON.stringify((await st()).einst.aktionen) === vorher);
  for (const [name, bad] of [["Preis 0", 0], ["Preis -5", -5], ["Preis 100001", 100001], ["Preis 12.5", 12.5], ["Preis abc", "abc"], ["Preis leer (NaN)", null]]) { r = await post("/api/einstellungen", { aktionen: { licht: { preis: bad } } }); if (r.status !== 400) pruefe(name + " abgelehnt", false); }
  pruefe("Ungültige Preise abgelehnt", (await st()).einst.aktionen.licht.preis === 33);
  r = await post("/api/einstellungen", { abklingSek: 1 }); pruefe("Abklingzeit unter 2 s abgelehnt", r.status === 400);
  r = await post("/api/einstellungen", { queueMax: -1 }); pruefe("Negative Schlange abgelehnt", r.status === 400);
  r = await post("/api/einstellungen", { aktionen: { licht: { preis: 77 } } }); pruefe("Freier Preis 77 für Licht gespeichert", r.d.ok);
  await ruhe(); reset(); r = await post("/api/test", { key: "licht", betrag: 33 }); pruefe("   alter Preis 33 löst nicht mehr aus", r.d.grund === "kein_preis");
  r = await post("/api/test", { key: "licht" }); await bis(() => nach(1)); pruefe("   neuer Preis 77 löst aus", r.d.ergebnis === "eingereiht" && namen()[0] === "v_lights_on"); await warte(2300);

  console.log("Spiel-Aktionen im Spiel aus (Bordsysteme offline) + Not-Aus");
  await ruhe(); reset(); ovEv.length = 0; spiel.aktionenAn = false;
  pruefe("Status wird offline (Aktionen im Spiel aus)", await bis(async () => { const x = (await st()).motor; return x.spielBereit === false && x.offline === true; }, 20000));
  pruefe("Overlay zeigt offline", await bis(() => ovEv.some(e => e.typ === "zustand" && e.offline === true), 3000));
  r = await post("/api/test", { key: "licht", betrag: 77 }); pruefe("Cheer im offline-Zustand ignoriert", r.d.grund === "offline" && spiel.aufrufe.length === 0);
  spiel.aktionenAn = true;
  pruefe("Wieder bereit, sobald Aktionen im Spiel an", await bis(async () => (await st()).motor.spielBereit, 20000));
  await post("/api/einstellungen", { abklingSek: 30, queueMax: 5 }); await ruhe(); reset();
  await cheer("decoupled", { name: "A" }); await bis(() => nach(1)); for (let i = 0; i < 3; i++) await post("/api/test", { key: "power", betrag: 333 });
  pruefe("3 warten wegen Abklingzeit", (await st()).motor.wartend === 3);
  r = await post("/api/aktiv", { an: false }); const s2 = await st();
  pruefe("NOT-AUS: Schlange geleert, App aus", s2.motor.aktiv === false && s2.motor.wartend === 0);
  pruefe("   Overlay zeigt offline", await bis(() => ovEv.at(-1)?.typ === "zustand" && ovEv.at(-1).offline === true, 3000));
  r = await cheer("licht", { betrag: 77 }); pruefe("   Cheers danach ignoriert (aus)", r.d.grund === "aus");
  await warte(800); pruefe("   es lief nur die erste Aktion", spiel.aufrufe.length === 1);
  await post("/api/aktiv", { an: true });
  await post("/api/einstellungen", { abklingSek: 2 });
  pruefe("Wieder einschalten klappt", (await st()).motor.aktiv === true);

  console.log("Twitch: Device-Code, Token, EventSub");
  r = await post("/api/twitch/login"); pruefe("Ohne Client-ID: klare Meldung statt Fehler", r.status === 400 && /Client-ID/.test(r.d.fehler || ""));
  r = await post("/api/einstellungen", { twitchClientId: "falsch!!" }); pruefe("Ungültige Client-ID abgelehnt", r.status === 400);
  await post("/api/einstellungen", { twitchClientId: "nichtregistriert" });
  r = await post("/api/twitch/login"); pruefe("Unbekannte Client-ID: verständliche Meldung (Twitch lehnt ab)", r.status === 400 && /Client-ID|App/.test(r.d.fehler || ""), JSON.stringify(r.d));
  await post("/api/einstellungen", { twitchClientId: "testclientid12345" });
  r = await post("/api/twitch/login");
  pruefe("Device-Code erhalten (Code + Adresse)", r.d.ok && r.d.code === "ABCDEFGH" && /twitch\.tv\/activate/.test(r.d.url), JSON.stringify(r.d));
  pruefe("   Scope bits:read, nur Client-ID gesendet (kein Secret)", tw.deviceAnfragen.at(-1)?.scopes === "bits:read" && !("client_secret" in tw.deviceAnfragen.at(-1)) && tw.tokenAnfragen.every(b => !("client_secret" in b)));
  pruefe("Status zeigt den Code", (await st()).twitch.zustand === "code" && (await st()).twitch.code === "ABCDEFGH");
  pruefe("Nach „Freigabe“: verbunden (Token geholt, validiert, WebSocket)", await bis(async () => (await st()).twitch.zustand === "verbunden", 15000), JSON.stringify((await st()).twitch));
  pruefe("   Abo: nur channel.cheer, eigener Kanal (424242), WebSocket-Sitzung", tw.abos.length === 1 && tw.abos[0].type === "channel.cheer" && tw.abos[0].condition.broadcaster_user_id === "424242" && tw.abos[0].transport.method === "websocket" && tw.abos[0].transport.session_id.startsWith("sess-"));
  pruefe("   Abo mit Token des Nutzers und seiner Client-ID", tw.abos[0].auth === "Bearer " + TOKEN_A && tw.abos[0].cid === "testclientid12345");
  await ruhe(); reset(); ovEv.length = 0;
  cheerSenden(69, { name: "ZuschauerEins", id: "msg-1" });
  pruefe("Echter Cheer 69 Bits über EventSub → Fahrwerk im Spiel", await bis(() => nach(1), 5000) && namen()[0] === "v_deploy_landing_system");
  pruefe("   Einblendung mit dem Twitch-Namen", await bis(() => ovEv.some(e => e.typ === "aktion" && e.name === "ZuschauerEins" && e.key === "fahrwerk"), 3000));
  await warte(2300); cheerSenden(111, { id: "msg-1" }); await warte(900);
  pruefe("Dieselbe Ereignis-ID kommt nie zweimal", spiel.aufrufe.length === 1);
  cheerSenden(111, { anonym: true, id: "msg-2" });
  pruefe("Anonymer Cheer 111 → Decoupled, Name „Anonym“", await bis(() => nach(2), 5000) && ovEv.some(e => e.typ === "aktion" && e.name === "Anonym" && e.key === "decoupled"));
  await warte(2300); cheerSenden(70, { id: "msg-3" }); cheerSenden(1, { id: "msg-4" }); await warte(900);
  pruefe("Falsche Beträge über Twitch (70, 1) lösen nichts aus", spiel.aufrufe.length === 2);
  // Twitch-Umzug (session_reconnect)
  const alt = aktiverSocket(); wsSenden(alt.sock, alt.msg("session_reconnect", { session: { id: alt.id, reconnect_url: `ws://127.0.0.1:${TWPORT}/ws2`, status: "reconnecting" } }));
  pruefe("Twitch-Umzug (session_reconnect): neue Verbindung", await bis(() => tw.sockets.length >= 2 && tw.sockets.at(-1).pfad === "/ws2", 5000));
  await warte(600); pruefe("   Abo wurde nicht doppelt angelegt", tw.abos.length === 1);
  await warte(2000); cheerSenden(222, { name: "NachUmzug", id: "msg-5" }); pruefe("   Cheer nach Umzug kommt an", await bis(() => nach(3), 5000) && namen()[2] === "v_power_set_shields_off");
  pruefe("Kein Abo auf channel.bits.use (Power-ups lösen nie aus)", tw.abos.every(a => a.type !== "channel.bits.use"));
  const g = readFileSync(path.join(daten, "geheim.json"), "utf8");
  pruefe("geheim.json enthält weder Token noch Passphrase im Klartext", !g.includes(TOKEN_A) && !g.includes(TOKEN_R) && !g.includes(PASS) && g.length > 20);
  pruefe("Konsole gibt keine Zugangsdaten aus", !konsole.includes(TOKEN_A) && !konsole.includes(PASS) && !konsole.includes(TOKEN_R));
  const e1 = readFileSync(path.join(daten, "einstellungen.json"), "utf8");
  pruefe("einstellungen.json ohne Zugangsdaten", !e1.includes(TOKEN_A) && !e1.includes(PASS));

  console.log("Neustart: alles bleibt erhalten");
  await post("/api/einstellungen", { aktionen: { quantum: { preis: 1234 } }, abklingSek: 9, queueMax: 4 });
  await post("/api/aktiv", { an: false });
  ctl.abort(); await stoppApp(); konsole = ""; tw.sockets.forEach(x => x.sock.destroy()); tw.abos.length = 0; reset();
  startApp();
  pruefe("App startet wieder", await bis(async () => { try { await st(); return true; } catch { return false; } }, 8000), konsole);
  s = await st();
  pruefe("Preise, Abklingzeit, Schlange, AUS-Zustand gespeichert", s.einst.aktionen.quantum.preis === 1234 && s.einst.aktionen.licht.preis === 77 && s.einst.abklingSek === 9 && s.einst.queueMax === 4 && s.motor.aktiv === false);
  pruefe("Passphrase gespeichert: Spiel verbindet sich selbst", s.passphraseGesetzt && await bis(async () => (await st()).motor.spielBereit, 10000));
  pruefe("Twitch ohne neuen Login wieder verbunden (Token gespeichert, validiert)", await bis(async () => (await st()).twitch.zustand === "verbunden", 15000) && tw.abos.length === 1 && tw.abos[0].type === "channel.cheer");
  pruefe("   nutzt den gespeicherten Token", tw.validateTokens.at(-1) === "OAuth " + TOKEN_A);
  cheerSenden(1234, { id: "msg-9" }); await warte(900); pruefe("Nach Neustart im AUS-Zustand: Cheer ignoriert", spiel.aufrufe.length === 0);
  await post("/api/aktiv", { an: true }); await post("/api/einstellungen", { abklingSek: 2 });
  cheerSenden(1234, { id: "msg-10" }); pruefe("Eingeschaltet + neuer Preis 1234 → Quantum", await bis(() => nach(1), 5000) && namen()[0] === "v_toggle_qdrive_engagement");
  await warte(2300);
  // abgelaufener Token → Auffrischen
  tw.tokenGueltig = false; tw.refreshZaehler = 0; ctl.abort(); await stoppApp(); startApp(); tw.sockets.forEach(x => x.sock.destroy());
  pruefe("Abgelaufener Token: wird mit Refresh-Token erneuert, verbindet wieder", await bis(async () => (await st()).twitch.zustand === "verbunden" && tw.refreshZaehler >= 1, 15000), JSON.stringify((await st()).twitch));
  r = await post("/api/twitch/logout"); const gl = readFileSync(path.join(daten, "geheim.json"), "utf8");
  pruefe("Trennen löscht die Zugangsdaten", (await st()).twitch.verbundenMitKonto === false && JSON.parse(gl).twitch.access === "");
} catch (e) { fehl++; console.log("  ✘ Testabbruch:", e.stack, String(e.cause?.message || e.cause), "| App exit:", proz?.exitCode, proz?.signalCode, "| Konsole:", JSON.stringify(konsole.slice(-600))); console.log(konsole.slice(-1500)); }
finally { await stoppApp(); gs.forceShutdown(); twServer.closeAllConnections?.(); twServer.close(); }
console.log(`\n${ok} bestanden, ${fehl} fehlgeschlagen`);
process.exit(fehl ? 1 : 0);
