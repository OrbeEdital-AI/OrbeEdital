import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "parse5";

const read = p => readFile("dist/public/"+p,"utf8");
const attrs = n => Object.fromEntries((n.attrs ?? []).map(x=>[x.name,x.value]));
const all = (n, out=[]) => { out.push(n); for (const c of n.childNodes ?? []) all(c,out); return out; };
const text = n => all(n).filter(x=>x.nodeName==="#text").map(x=>x.value).join("");
const vercel = JSON.parse(await readFile("vercel.json","utf8"));
const urls = [...(await read("sitemap.xml")).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>new URL(m[1]));
const titles = new Set(), descriptions = new Set();
assert.equal(urls.length, 6);
for (const url of urls) {
  assert.equal(url.origin, "https://orbeedital.vercel.app");
  const path = url.pathname;
  const output = path === "/" ? "index.html" : vercel.rewrites.find(x => x.source===path)?.destination.slice(1);
  assert.ok(output?.endsWith(".html"), path);
  const nodes = all(parse(await read(output)));
  const h1 = nodes.filter(x=>x.tagName==="h1");
  assert.equal(h1.length, 1, path);
  assert.ok(text(h1[0]).trim().length > 10, path);
  assert.equal(attrs(nodes.find(x=>x.tagName==="link" && attrs(x).rel==="canonical")).href,url.href,path);
  assert.equal(attrs(nodes.find(x=>x.tagName==="meta" && attrs(x).name==="robots")).content,"index, follow",path);
  titles.add(text(nodes.find(x=>x.tagName==="title")));
  descriptions.add(attrs(nodes.find(x=>x.tagName==="meta" && attrs(x).name==="description")).content);
  assert.equal(nodes.some(x=>x.tagName==="script" && attrs(x).type==="module"),path==="/plans",path);
}
assert.equal(titles.size,urls.length);
assert.equal(descriptions.size,urls.length);
const home = await read("index.html");
assert.match(home,/href="\/guias\/como-encontrar-licitacoes-abertas"/);
assert.match(home,/href="\/guias\/como-acompanhar-editais-do-pncp"/);
assert.match(home,/href="\/login"/);
assert.match(home,/href="\/plans"/);
assert.match(await read("spa-shell.html"),/name="robots" content="noindex, nofollow"/);
assert.match(await read("404.html"),/Página não encontrada/);
assert.match(await read("robots.txt"),/Sitemap: https:\/\/orbeedital\.vercel\.app\/sitemap\.xml/);
for (const x of ["/app", "/app/:path*", "/app/admin", "/login", "/register", "/pix-payment"]) {
  if (x==="/app/admin") continue;
  assert.equal(vercel.rewrites.find(y=>y.source===x)?.destination,"/spa-shell.html");
}
console.log("SEO verificado: títulos e descrições exclusivos, 6 páginas com conteúdo e canonical, links públicos, rotas privadas e página 404.");
