// Constroi duas vezes e compara o SHA-256 de cada arquivo de dist/.
import { execSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const hashDir = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort()
  .map((f) => `${crypto.createHash("sha256").update(fs.readFileSync(path.join(d, f))).digest("hex")}  ${f}`).join("\n");
execSync("npm run build", { stdio: "inherit" }); const a = hashDir("dist");
execSync("npm run build", { stdio: "inherit" }); const b = hashDir("dist");
if (a !== b) { console.error("BUILD NAO REPRODUTIVEL"); process.exit(1); }
fs.writeFileSync("dist/SHA256SUMS", a + "\n"); console.log("[REPRO OK]\n" + a);
