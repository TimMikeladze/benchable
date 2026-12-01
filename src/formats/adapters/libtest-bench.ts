import { FormatParseError, type FormatAdapter, type MetricValue } from "../types";
import { compactMetric, isRecord, metricKey, precise } from "../util";

/**
 * Rust's built-in `#[bench]` harness (nightly `cargo bench`), in either of its outputs:
 *
 * ```
 * test tests::bench_fib_25 ... bench:     100,835.99 ns/iter (+/- 3,972.37)
 * test tests::bench_bytes  ... bench:          49.97 ns/iter (+/- 9.56) = 83591 MB/s
 * ```
 *
 * or `cargo bench -- -Z unstable-options --format json`:
 *
 * ```
 * { "type": "bench", "name": "tests::bench_bytes", "median": 49.88, "deviation": 9.35, "mib_per_second": 83591 }
 * ```
 *
 * The value is the median ns/iter. libtest's `+/-` is max − min of its winsorized samples, not
 * a standard deviation, so it is kept as metadata and never fed to a t-test.
 */
const TEXT_LINE =
  /^test\s+(\S+)\s+\.\.\.\s+bench:\s+([\d,]+(?:\.\d+)?)\s+ns\/iter\s+\(\+\/-\s+([\d,]+(?:\.\d+)?)\)(?:\s+=\s+([\d,]+(?:\.\d+)?)\s+MB\/s)?/;

interface Bench {
  name: string;
  medianNs: number;
  rangeNs?: number;
  mbPerSecond?: number;
}

function num(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const value = Number(text.replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function benches(raw: string): Bench[] {
  const out: Bench[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("{")) {
      if (!line.includes('"bench"')) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!isRecord(parsed) || parsed.type !== "bench" || typeof parsed.name !== "string") continue;
        const medianNs = finite(parsed.median);
        if (medianNs === undefined) continue;
        out.push({
          name: parsed.name,
          medianNs,
          rangeNs: finite(parsed.deviation),
          mbPerSecond: finite(parsed.mib_per_second),
        });
      } catch {
        continue;
      }
      continue;
    }
    const match = TEXT_LINE.exec(line);
    if (!match) continue;
    const medianNs = num(match[2]);
    if (medianNs === undefined) continue;
    out.push({ name: match[1], medianNs, rangeNs: num(match[3]), mbPerSecond: num(match[4]) });
  }
  return out;
}

export const libtestBench: FormatAdapter = {
  id: "libtest-bench",
  label: "Rust #[bench]",
  description: "Rust's built-in nightly #[bench] harness, as text or libtest JSON; median ns/iter and MB/s.",
  produce: "cargo +nightly bench | tee bench.txt",

  detect(input) {
    if (!input.raw.includes("bench")) return false;
    return benches(input.raw).length > 0;
  },

  parse(input) {
    const found = benches(input.raw);
    if (found.length === 0) throw new FormatParseError("No `bench:` results found", "libtest-bench");

    const metrics: Record<string, MetricValue> = {};
    const ranges: Record<string, number> = {};
    for (const bench of found) {
      const key = metricKey("libtest", bench.name, "ms");
      metrics[key] = compactMetric({
        value: precise(bench.medianNs / 1e6),
        unit: "ms",
        direction: "lower",
        name: bench.name,
        p50: precise(bench.medianNs / 1e6),
      });
      if (bench.rangeNs !== undefined) ranges[key] = precise(bench.rangeNs / 1e6);
      // libtest computes bytes / ns × 1000: decimal MB/s, whatever the JSON field is called.
      if (bench.mbPerSecond !== undefined) {
        metrics[metricKey("libtest", bench.name, "MB_per_second")] = compactMetric({
          value: precise(bench.mbPerSecond),
          unit: "MB/s",
          direction: "higher",
          name: `${bench.name} MB/s`,
        });
      }
    }

    const metadata = Object.keys(ranges).length > 0 ? { rangeMs: ranges } : undefined;
    return { format: "libtest-bench", metrics, metadata };
  },
};
