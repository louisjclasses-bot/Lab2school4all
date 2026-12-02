// Assemble le dossier vendorise a partir du build : sh build.sh out ; node assemble.mjs out <destination>
// 1. copie excalidraw.js, excalidraw.css, chunks/, assets/ (fichiers produits par esbuild)
// 2. polices : seulement Assistant et Arimo (voir polices/PROVENANCE.txt)
// 3. retire les modules de langue sauf fr-FR, en et percentages (charges a la demande, la langue de SD est fixee)
// 4. ecrit NOTICES_TIERS.txt (licences des paquets presents dans le bundle) et SHA256SUMS.txt
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const [, , build, dest] = process.argv;
const KEEP = ["fr-FR-", "en-", "percentages-"];
const meta = JSON.parse(fs.readFileSync(path.join(build, "meta.json"), "utf8"));
const cp = (a, b) => fs.cpSync(a, b, { recursive: true });
fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
for (const n of ["excalidraw.js", "excalidraw.css", "chunks", "assets"]) cp(path.join(build, n), path.join(dest, n));
// Polices : on ne garde que Assistant (interface) et le dossier Liberation, dont le fichier est remplace : le Liberation Sans 1.05 d'Excalidraw (GPL v2 avec exceptions)
// cede la place a Arimo 1.341 (OFL 1.1, sans nom reserve), voir polices/PROVENANCE.txt. Les licences sont copiees dans licences/.
cp("node_modules/@excalidraw/excalidraw/dist/prod/fonts", path.join(dest, "fonts"));
for (const d of fs.readdirSync(path.join(dest, "fonts"))) if (!["Assistant", "Liberation"].includes(d)) fs.rmSync(path.join(dest, "fonts", d), { recursive: true, force: true });
// Arimo (OFL, sans nom reserve) est place a l'adresse que demande Excalidraw pour sa police de texte.
fs.copyFileSync("polices/Arimo-Regular-1.341.woff2", path.join(dest, "fonts/Liberation/LiberationSans-Regular.woff2"));
cp("licences", path.join(dest, "licences")); cp("polices/PROVENANCE.txt", path.join(dest, "licences/POLICES_PROVENANCE.txt"));
let removed = 0;
for (const [out, o] of Object.entries(meta.outputs)) {
  const loc = Object.keys(o.inputs).filter(i => i.includes("/dist/prod/locales/"));
  if (!loc.length || !out.includes("/chunks/")) continue;
  const base = path.basename(loc[0]);
  if (KEEP.some(k => base.startsWith(k))) continue;
  fs.rmSync(path.join(dest, "chunks", path.basename(out))); removed++;
}
console.log("modules de langue retires :", removed);
// notices : paquets presents dans le bundle
const pk = new Map();
for (const o of Object.values(meta.outputs)) for (const i of Object.keys(o.inputs)) {
  const m = i.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//); if (m) pk.set(m[1], true);
}
const AMONT = [["radix-ui/primitives", "tiers/RADIX_PRIMITIVES_LICENSE.txt"], ["mattyork/fuzzy", "tiers/FUZZY_LICENSE-MIT.txt"], ["react-remove-scroll-bar", "tiers/REACT_REMOVE_SCROLL_BAR_LICENSE.txt"], ["excalidraw/excalidraw", "EXCALIDRAW_LICENSE.txt"]];
let txt = "NOTICES TIERS : paquets presents dans le bundle (generes d'apres le metafile d'esbuild)\n\n";
for (const dir of [...pk.keys()].sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const lic = fs.readdirSync(dir).find(f => /^licen[cs]e(\.md|\.txt)?$/i.test(f));
  txt += `==== ${j.name}@${j.version} : licence declaree ${typeof j.license === "string" ? j.license : JSON.stringify(j.license)}\n`;
  const rep = typeof j.repository === "string" ? j.repository : (j.repository && j.repository.url) || "";
  const amont = AMONT.find(([k]) => rep.includes(k));
  txt += lic ? fs.readFileSync(path.join(dir, lic), "utf8").trim() + "\n\n" : amont ? "(pas de fichier de licence dans le paquet npm ; texte du depot amont, licences/" + amont[1] + ")\n" + fs.readFileSync(path.join("licences", amont[1]), "utf8").trim() + "\n\n" : "(AUCUN TEXTE DE LICENCE TROUVE)\n\n";
}
txt += "==== Polices : Arimo 1.341 (SIL OFL 1.1 sans nom reserve, licences/ARIMO_OFL.txt) ; Assistant 3.000 (SIL OFL 1.1, licences/ASSISTANT_OFL.txt)\n";
fs.writeFileSync(path.join(dest, "NOTICES_TIERS.txt"), txt);
// empreintes
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); }
const sums = walk(dest).map(f => path.relative(dest, f)).filter(f => f !== "SHA256SUMS.txt").sort()
  .map(f => crypto.createHash("sha256").update(fs.readFileSync(path.join(dest, f))).digest("hex") + "  " + f).join("\n") + "\n";
fs.writeFileSync(path.join(dest, "SHA256SUMS.txt"), sums);
console.log("fichiers :", sums.trim().split("\n").length, ", paquets dans le bundle :", pk.size);
