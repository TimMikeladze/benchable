import { deepStrictEqual } from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { mean } from "benchable/statistics";

function countInOnePass(requests) {
  const counts = new Map();
  for (const route of requests) {
    counts.set(route, (counts.get(route) ?? 0) + 1);
  }
  return counts;
}

function countWithRepeatedScans(requests) {
  const counts = new Map();
  for (const route of new Set(requests)) {
    let count = 0;
    for (const request of requests) {
      if (request === route) count += 1;
    }
    counts.set(route, count);
  }
  return counts;
}

const variant = process.argv[2];
if (variant !== "baseline" && variant !== "candidate") {
  console.error("Usage: node benchmark.mjs baseline|candidate");
  process.exit(2);
}

const requests = Array.from({ length: 8192 }, (_, index) => `/api/route/${index % 128}`);
deepStrictEqual(countInOnePass(requests), countWithRepeatedScans(requests));

const countByRoute = variant === "baseline" ? countInOnePass : countWithRepeatedScans;
const iterationsPerSample = 8;
const values = Array.from({ length: 15 }, () => {
  const start = performance.now();
  for (let iteration = 0; iteration < iterationsPerSample; iteration += 1) {
    countByRoute(requests);
  }
  return (performance.now() - start) / iterationsPerSample;
});

console.log(JSON.stringify({
  label: variant,
  branch: "route-summary",
  environment: `node-${process.versions.node}-${process.platform}-${process.arch}`,
  metrics: {
    "routes.summary_ms": { value: mean(values), unit: "ms", direction: "lower", values },
  },
}));
