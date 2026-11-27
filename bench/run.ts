import { runBatching } from "./batching.ts";
import { runCaching } from "./caching.ts";
import { ALL_VARIANTS, runRouting } from "./routing.ts";
import { CHEAP_MODEL, GEMINI_MODELS } from "./runtime.ts";
import { runTrimming } from "./trimming.ts";

const [technique, ...rest] = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

async function main(): Promise<void> {
  if (technique === "caching") {
    const models = (flag("--models") ?? GEMINI_MODELS.join(",")).split(",");
    const opts = { models, pairs: Number(flag("--pairs") ?? 8), lines: Number(flag("--lines") ?? 36), tag: flag("--tag") ?? "run" };
    console.log(`wrote ${await runCaching(opts)}`);
  } else if (technique === "trimming") {
    console.log(`wrote ${await runTrimming(flag("--model") ?? CHEAP_MODEL, (flag("--seeds") ?? "1").split(",").map(Number))}`);
  } else if (technique === "routing") {
    console.log(`wrote ${await runRouting({ variants: (flag("--variants") ?? ALL_VARIANTS.join(",")).split(","), tag: flag("--tag") ?? "run" })}`);
  } else if (technique === "batching") {
    console.log(`wrote ${await runBatching(flag("--model") ?? CHEAP_MODEL, flag("--tag") ?? "run")}`);
  } else {
    console.error("usage: node bench/run.ts caching [--models a,b] [--pairs 8] [--lines 36] [--tag name] | trimming [--model m] [--seeds 1,2] | routing [--variants a,b] [--tag name] | batching [--model m] [--tag name]  (GEMINI_API_KEY for caching, GROQ_API_KEY for the others)");
    process.exitCode = 64;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
