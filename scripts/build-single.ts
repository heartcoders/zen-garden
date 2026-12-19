/**
 * Baut das Spiel als eine einzige HTML-Datei (dist-single/index.html),
 * z. B. zum Teilen oder Hochladen ohne Server-Konfiguration. Die Musik liegt als eigene Datei daneben.
 */
process.env.NODE_ENV = "production";
import { rm, mkdir } from "node:fs/promises";

const out = await Bun.build({
  entrypoints: ["./src/main.ts"],
  minify: true,
  target: "browser",
  conditions: ["production"],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!out.success) {
  for (const log of out.logs) console.error(log);
  process.exit(1);
}
const entry = out.outputs.find((o) => o.kind === "entry-point")!;
const js = (await entry.text()).replace(/<\/script/gi, "<\\/script");

let html = await Bun.file("./index.html").text();
html = html.replace(
  /<script type="module" src="\.\/src\/main\.ts"><\/script>/,
  () => `<script type="module">${js}</script>`,
);

await rm("./dist-single", { recursive: true, force: true });
await mkdir("./dist-single", { recursive: true });
await Bun.write("./dist-single/index.html", html);
// Assets (z. B. die Musik) liegen als eigene Dateien neben der HTML-Datei
for (const o of out.outputs) {
  if (o.kind === "asset") await Bun.write(`./dist-single/${o.path.replace(/^\.\//, "")}`, o);
}
console.log(`dist-single/index.html  ${(html.length / 1024).toFixed(0)} KB`);
