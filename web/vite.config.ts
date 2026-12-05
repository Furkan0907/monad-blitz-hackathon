import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";

// Dev only: serve /api/demo with the same handler Vercel runs, using the local test accounts.
function apiDev(): Plugin {
  return {
    name: "api-dev",
    configureServer(server) {
      const accFile = "../.accounts.local.json";
      if (existsSync(accFile)) {
        const k = JSON.parse(readFileSync(accFile, "utf8"));
        process.env.BOT_KEY ??= k.bot;
        process.env.VICTIM_KEY ??= k.victim;
        process.env.MAKER_KEY ??= k.maker;
      }
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/demo")) return next();
        const mod = await server.ssrLoadModule("/api/demo.ts");
        const r: Response = await mod.GET(new Request(`http://localhost${req.url}`));
        res.statusCode = r.status;
        res.setHeader("content-type", "application/json");
        res.end(await r.text());
      });
    },
  };
}

export default defineConfig({ plugins: [react(), apiDev()] });
