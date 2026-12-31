import http from "node:http";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIST = path.join(ROOT_DIR, "dist-web");
const SUBPATH = "/rootloom";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

async function isFile(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

// Mirrors the observed CloudBase subpath semantics from Phase 0:
// /rootloom -> 308 /rootloom/, /rootloom/ -> index.html,
// known assets -> 200, unknown deep paths -> 404, root / -> 404.
export function createWebServer({ distDir = DEFAULT_DIST } = {}) {
  const indexFile = path.join(distDir, "index.html");
  if (!existsSync(indexFile)) {
    throw new Error(
      `Rootloom web demo requires dist-web/index.html (missing: ${indexFile}); run \`pnpm build:web\` first.`
    );
  }
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === SUBPATH) {
        res.writeHead(308, { Location: `${SUBPATH}/${url.search}` });
        res.end();
        return;
      }
      if (!url.pathname.startsWith(`${SUBPATH}/`)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      const relative = decodeURIComponent(url.pathname.slice(SUBPATH.length + 1));
      let filePath;
      if (relative === "") {
        filePath = indexFile;
      } else {
        const candidate = path.resolve(distDir, relative);
        if (!candidate.startsWith(`${distDir}${path.sep}`)) {
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("forbidden");
          return;
        }
        if (!(await isFile(candidate))) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("not found");
          return;
        }
        filePath = candidate;
      }
      const body = await readFile(filePath);
      const type = MIME[path.extname(filePath)] ?? "application/octet-stream";
      res.writeHead(200, { "Content-Type": type });
      res.end(body);
    } catch {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("internal error");
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  let server;
  try {
    server = createWebServer();
  } catch (error) {
    console.error(
      `Rootloom web demo failed to start: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    process.exit(1);
  }
  server.listen(port, "127.0.0.1", () => {
    console.log(`Rootloom web demo: http://127.0.0.1:${port}/rootloom/`);
  });
}
