import express, { type Express } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer } from "vite";
import viteConfig from "../../vite.config";
import { publicMetadata } from "../../client/src/seo/publicPages";

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  app.use(express.static(distPath));

  const privatePages = new Set(["/login", "/register", "/verify-email", "/forgot-password", "/reset-password", "/pix-payment"]);
  app.get("*", (req, res) => {
    const route = req.path.replace(/\/$/, "") || "/";
    const page = publicMetadata(route);
    if (page) return res.sendFile(path.resolve(distPath, page.output));
    if (privatePages.has(route) || /^\/(?:app|admin)(?:\/|$)/.test(route)) {
      return res.set("X-Robots-Tag", "noindex, nofollow").sendFile(path.resolve(distPath, "spa-shell.html"));
    }
    return res.status(404).set("X-Robots-Tag", "noindex, nofollow").sendFile(path.resolve(distPath, "404.html"));
  });
}
