// Build: copy the site to dist/ and compress the code in the pages so it is small, fast and hard to read.
// If anything here fails, the page is published as it is, so a build problem can never take the site down.
import { cpSync, rmSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { Script } from "node:vm";

rmSync("dist", { recursive: true, force: true });
cpSync("public", "dist", { recursive: true });
let esbuild = null;
try { esbuild = await import("esbuild") } catch { console.log("build: esbuild not available, publishing as is") }

async function squeeze(file) {
  let html = readFileSync(file, "utf8"), saved = 0;
  if (!esbuild) return;
  const out = [];let last = 0;
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    const attrs = m[1] || "", code = m[2];
    out.push(html.slice(last, m.index)); last = m.index + m[0].length;
    if (/\bsrc=|type="(?!text\/javascript|module)/.test(attrs) || code.trim().length < 200) { out.push(m[0]); continue }
    try {
      const r = await esbuild.transform(code, { loader: "js", minify: true, legalComments: "none", target: "es2020", charset: "utf8" });
      new Script(r.code); // must still be valid
      out.push(`<script${attrs}>${r.code.replace(/<\/script/gi, "<\\/script")}</script>`); saved += code.length - r.code.length;
    } catch (e) { console.log(`build: kept a script in ${file} as is (${e.message.split("\n")[0]})`); out.push(m[0]) }
  }
  out.push(html.slice(last));html = out.join("");
  html = html.replace(/<style>([\s\S]*?)<\/style>/g, (all, css) => all); // CSS is minified below
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  for (const m of styles.reverse()) {
    try { const r = await esbuild.transform(m[1], { loader: "css", minify: true, charset: "utf8" }); html = html.slice(0, m.index) + `<style>${r.code}</style>` + html.slice(m.index + m[0].length); saved += m[1].length - r.code.length } catch {}
  }
  html = html.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");
  writeFileSync(file, html);
  console.log(`build: ${file} ${Math.round(saved / 1024)} KB smaller`);
}
for (const f of readdirSync("dist").filter(f => f.endsWith(".html"))) await squeeze(`dist/${f}`);
if (esbuild) {
  try { const r = await esbuild.transform(readFileSync("dist/sw.js", "utf8"), { loader: "js", minify: true }); new Script(r.code); writeFileSync("dist/sw.js", r.code) } catch {}
}
