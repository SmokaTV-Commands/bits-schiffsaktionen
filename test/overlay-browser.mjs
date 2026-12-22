// Overlay im ECHTEN Browser (Chrome headless, stumm): Seite verbinden, Test-Cheer (nur Einblendung) senden, DOM per DevTools-Protokoll lesen.
// Startet App (Port 47393) und Chrome (Debug-Port 9333) selbst und beendet genau diese beiden Prozesse.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const HIER = path.resolve(import.meta.dirname, "..");
const daten = mkdtempSync(path.join(tmpdir(), "bits-ovb-"));
const warte = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, fehl = 0; const pruefe = (n, b, i = "") => { b ? (ok++, console.log("  ✔", n)) : (fehl++, console.log("  ✘", n, i)); };
const app = spawn(path.join(HIER, "dist/Bits-Schiffsaktionen/runtime/node.exe"), [path.join(HIER, "dist/Bits-Schiffsaktionen/app/app.js"), "--port", "47393", "nova-hex-test"], { env: { ...process.env, BITS_DATA: daten, BITS_OHNE_DPAPI: "1" }, windowsHide: true });
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--mute-audio", "--remote-debugging-port=9333", `--user-data-dir=${path.join(daten, "prof")}`, "--window-size=1920,1080", "about:blank"], { windowsHide: true });
const post = (p, o) => fetch("http://127.0.0.1:47393" + p, { method: "POST", headers: { "Content-Type": "application/json", "X-Bits-App": "1" }, body: JSON.stringify(o) }).then(r => r.json());
try {
  await warte(2500);
  const tab = await (await fetch("http://127.0.0.1:9333/json/new?" + encodeURIComponent("http://127.0.0.1:47393/overlay"), { method: "PUT" })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let n = 0; const wartend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wartend.has(m.id)) wartend.get(m.id)(m); };
  const eval_ = expr => new Promise(r => { const id = ++n; wartend.set(id, m => r(m.result?.result?.value)); ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: expr, returnByValue: true } })); });
  await post("/api/einstellungen", { abklingSek: 2 });
  await warte(1500);
  pruefe("Overlay verbunden: ‚offline‘ sichtbar (Spiel fehlt)", await eval_('document.getElementById("offline").classList.contains("an")') === true);
  const r = await post("/api/test", { key: "fahrwerk", name: "BrowserTest", ohneSpiel: true });
  pruefe("Test-Cheer angenommen", r.ergebnis === "eingereiht");
  await warte(1200);
  pruefe("Karte sichtbar mit Name", await eval_('document.getElementById("karte").classList.contains("an") && document.getElementById("name").textContent') === "BrowserTest");
  pruefe("Aktionstext", await eval_('document.getElementById("aktion").textContent') === "Fahrwerk ein/aus");
  pruefe("Effekt-Klasse gesetzt", await eval_('document.getElementById("effekt").className') === "fahrwerk");
  const xss = await post("/api/test", { key: "licht", name: "<img src=x onerror=alert(1)>Evil", ohneSpiel: true });
  await warte(6500);
  pruefe("Zweiter Cheer (Name mit HTML) wird als reiner Text gezeigt", await eval_('document.getElementById("name").textContent') === "img src=x onerror=alert(1" && await eval_('document.querySelectorAll("#karte img").length') === 0, await eval_('document.getElementById("name").textContent'));
  await warte(5800);
  pruefe("Karte blendet sich wieder aus", await eval_('document.getElementById("karte").classList.contains("an")') === false);
  ws.close();
} catch (e) { fehl++; console.log("  ✘ Abbruch:", e.message); }
finally { chrome.kill(); app.kill(); await warte(800); try { rmSync(daten, { recursive: true, force: true }); } catch {} }
console.log(`${ok} bestanden, ${fehl} fehlgeschlagen`); process.exit(fehl ? 1 : 0);
