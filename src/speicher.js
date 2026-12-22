/* Einstellungen + Geheimnisse (Spiel-Passphrase, Twitch-Token) NUR lokal im Benutzerprofil: %APPDATA%\Bits-Schiffsaktionen\
 * Geheimnisse werden mit Windows-DPAPI (nur dieses Benutzerkonto kann sie lesen) verschlüsselt; fehlt PowerShell, liegen sie unverschlüsselt im Profil.
 * Nichts davon liegt je im Programmordner oder im ZIP. */
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");

const ordner = () => process.env.BITS_DATA || path.join(process.env.APPDATA || process.env.HOME || ".", "Bits-Schiffsaktionen");
const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"];

function schuetze(text) {
  if (process.platform !== "win32" || process.env.BITS_OHNE_DPAPI) return "klar:" + Buffer.from(text, "utf8").toString("base64");
  try {
    const b64 = execFileSync("powershell.exe", [...PS, "Add-Type -AssemblyName System.Security; $i=[Console]::In.ReadToEnd(); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($i),$null,'CurrentUser'))"],
      { input: text, encoding: "utf8", windowsHide: true, timeout: 20000 }).trim();
    if (!b64) throw new Error("leer");
    return "dpapi:" + b64;
  } catch { return "klar:" + Buffer.from(text, "utf8").toString("base64"); }
}
function entschuetze(wert) {
  if (typeof wert !== "string") return "";
  if (wert.startsWith("klar:")) return Buffer.from(wert.slice(5), "base64").toString("utf8");
  if (wert.startsWith("dpapi:")) {
    try {
      return execFileSync("powershell.exe", [...PS, "Add-Type -AssemblyName System.Security; $i=[Console]::In.ReadToEnd().Trim(); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($i),$null,'CurrentUser'))"],
        { input: wert.slice(6), encoding: "utf8", windowsHide: true, timeout: 20000 }).replace(/\r?\n$/, "");
    } catch { return ""; }
  }
  return "";
}

function lade(name, vorgabe) {
  try { return JSON.parse(fs.readFileSync(path.join(ordner(), name), "utf8")); } catch { return vorgabe; }
}
function sichere(name, daten) {
  fs.mkdirSync(ordner(), { recursive: true });
  const ziel = path.join(ordner(), name), tmp = ziel + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(daten, null, 2), "utf8");
  fs.renameSync(tmp, ziel);   // atomar: nie eine halbe Datei
}
/** Geheimnisse als { passphrase, twitch: {access, refresh, userId, login} } laden/sichern (Werte einzeln verschlüsselt). */
function ladeGeheim() {
  const d = lade("geheim.json", {});
  const t = d.twitch || {};
  return { passphrase: entschuetze(d.passphrase), twitch: { access: entschuetze(t.access), refresh: entschuetze(t.refresh), userId: t.userId || "", login: t.login || "" } };
}
function sichereGeheim(g) {
  const t = g.twitch || {};
  sichere("geheim.json", { passphrase: g.passphrase ? schuetze(g.passphrase) : "", twitch: { access: t.access ? schuetze(t.access) : "", refresh: t.refresh ? schuetze(t.refresh) : "", userId: t.userId || "", login: t.login || "" } });
}
module.exports = { ordner, lade, sichere, ladeGeheim, sichereGeheim };
