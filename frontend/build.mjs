// Builds the Cutting Room page into ../src/baitreel/web/static/.
//
// The three files it writes are committed, and CI builds them again and
// compares. So the output must come out the same every time: one bundle,
// not minified, no source maps, no hashes, no dates.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "src", "baitreel", "web", "static");

await mkdir(out, { recursive: true });
await build({
  absWorkingDir: here,
  entryPoints: ["src/main.ts"],
  outfile: join(out, "app.js"),
  bundle: true,
  format: "iife",
  target: "es2022",
  charset: "utf8",
  minify: false,
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
});
await copyFile(join(here, "src", "index.html"), join(out, "index.html"));
await copyFile(join(here, "src", "app.css"), join(out, "app.css"));
