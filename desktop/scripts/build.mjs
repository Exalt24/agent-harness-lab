// LIFESPAN: permanent
// Bundles the session (and the harness loop and zod it imports from ../src) into one CommonJS file the
// Electron main process can require. Electron's own Node does not strip types, so this is the only step.
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

await build({
  entryPoints: [join(root, "src", "session.ts")],
  outfile: join(root, "dist", "session.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  // zod lives in the harness package one level up
  nodePaths: [join(root, "..", "node_modules")],
  logLevel: "info",
});
