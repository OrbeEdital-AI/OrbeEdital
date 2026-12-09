import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createServer } from "vite";

const dir = "dist/public";
const template = await readFile(join(dir, "index.html"), "utf8");
const root = '<div id="root"></div>';
if (!template.includes(root)) throw new Error("Elemento de montagem do portal não encontrado.");

const escape = value => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const title = value => `<title>${escape(value)}</title>`;
const headTag = (key, value, by = "name") => `<meta ${by}="${key}" content="${escape(value)}">`;
const renderHtml = ({ pageTitle, head, markup, needsApp = true }) => (needsApp ? template : template
  .replace(/<script type="module"[^>]*><\/script>\s*/g, "")
  .replace(/<script src="\/api\/platform\/config\.js"><\/script>\s*/g, ""))
  .replace(/<title>[\s\S]*?<\/title>/, () => title(pageTitle))
  .replace(/<meta name="description"[^>]*>\s*/i, "")
  .replace("</head>", () => `  ${head.join("\n    ")}\n  </head>`)
  .replace(root, () => `<div id="root">${markup}</div>`);

const factory = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" });
try {
  const { PUBLIC_PAGES, SITE, renderPublicPage } = await factory.ssrLoadModule("/src/seo/renderPublicPage.tsx");
  const privateHead = [headTag("robots", "noindex, nofollow")];
  await writeFile(join(dir, "spa-shell.html"), renderHtml({pageTitle:"OrbeEdital",head:privateHead,markup:""}));
  await writeFile(join(dir, "404.html"), renderHtml({pageTitle:"Página não encontrada | OrbeEdital",head:privateHead,markup:renderPublicPage("/404"),needsApp:false}));
  for (const [path, info] of Object.entries(PUBLIC_PAGES)) {
    const url = SITE + path;
    const markup = renderPublicPage(path);
    if (!/<h1(?:\s|>)/i.test(markup)) throw new Error(`Conteúdo estático ausente em ${path}.`);
    const head = [
      headTag("description", info.description),
      `<link rel="canonical" href="${escape(url)}">`,
      headTag("robots", "index, follow"),
      headTag("og:type", path.startsWith("/guias/") ? "article" : "website", "property"),
      headTag("og:locale", "pt_BR", "property"),
      headTag("og:site_name", "OrbeEdital", "property"),
      headTag("og:title", info.title, "property"),
      headTag("og:description", info.description, "property"),
      headTag("og:url", url, "property"),
    ];
    if (path === "/") {
      const graph = {
        "@context": "https://schema.org", "@graph": [
          { "@type":"WebSite", "@id":SITE+"/#website", name:"OrbeEdital", url:SITE+"/", inLanguage:"pt-BR", publisher:{"@id":SITE+"/#organization"} },
          { "@type":"Organization", "@id":SITE+"/#organization", name:"OrbeEdital", url:SITE+"/", logo:SITE+"/brand-mark.svg" },
        ],
      };
      head.push(`<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, "\\u003c")}</script>`);
    }
    const dest = join(dir, info.output);
    await mkdir(dirname(dest), { recursive:true });
    await writeFile(dest, renderHtml({ pageTitle:info.title, head, markup, needsApp:path === "/plans" }));
  }
  const urls = Object.keys(PUBLIC_PAGES).map(path => `  <url><loc>${escape(SITE+path)}</loc></url>`);
  await writeFile(join(dir,"sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  console.log(`SEO: ${urls.length} páginas públicas pré-renderizadas e sitemap gerado.`);
} finally { await factory.close(); }
