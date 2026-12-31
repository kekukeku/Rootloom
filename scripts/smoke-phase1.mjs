import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createWebServer } from "./serve-web.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT_DIR, "dist-web");

await access(path.join(DIST, "index.html")).catch(() => {
  throw new Error("dist-web/index.html missing; run `pnpm build:web` first");
});

assert.throws(
  () => createWebServer({ distDir: path.join(ROOT_DIR, ".missing-dist-web") }),
  /dist-web\/index\.html/
);

const server = createWebServer({ distDir: DIST });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;
try {
  const redirect = await fetch(`${base}/rootloom?fixture=1`, { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/rootloom/?fixture=1");

  const root = await fetch(`${base}/`);
  assert.equal(root.status, 404);

  const shell = await fetch(`${base}/rootloom/`);
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get("content-type") ?? "", /text\/html/);
  const html = await shell.text();
  assert.match(html, /src="\/rootloom\/assets\//);
  assert.doesNotMatch(html, /https?:\/\//);
  const assetPath = html.match(/src="(\/rootloom\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(assetPath, "built index must reference a /rootloom/assets/*.js entry");

  const asset = await fetch(`${base}${assetPath}`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /javascript/);
  const js = await asset.text();
  assert.match(js, /江南林氏|demo-p-17|虚构示范/);

  const deep = await fetch(`${base}/rootloom/nested/deep`);
  assert.equal(deep.status, 404);

  const query = await fetch(`${base}/rootloom/?fixture=1`);
  assert.equal(query.status, 200);
  assert.equal(await query.text(), html);

  console.log("Phase 1 web smoke passed: /rootloom/ single entry, assets, 404 semantics, synthetic fixture bundle");
} finally {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}
