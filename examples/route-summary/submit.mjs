import { readFileSync } from "node:fs";
import { Benchable } from "benchable";

const apiKey = process.env.BENCHABLE_KEY;
if (!apiKey) {
  console.error("Set BENCHABLE_KEY to a project API key before submitting a run.");
  process.exit(2);
}

const benchable = new Benchable({ apiKey, baseUrl: process.env.BENCHABLE_URL || undefined });

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const { runId, regressions, budgetFailures } = await benchable.run(payload);
  console.log(JSON.stringify({ runId, regressions, budgetFailures }, null, 2));
  process.exitCode = regressions > 0 || budgetFailures > 0 ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
