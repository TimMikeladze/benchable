import { FormatParseError, type FormatAdapter, type MetricValue } from "../types";
import { compactMetric, isRecord, metricKey, precise, toMilliseconds, toNumber } from "../util";

/**
 * Criterion.rs machine-readable output — NDJSON, one object per line, as written by
 * `cargo criterion --message-format=json` and by `criterionDirectoryToNdjson` for a plain
 * `cargo bench` results folder. Only `benchmark-complete` messages carry measurements; the
 * rest are progress chatter.
 */
function completeMessages(raw: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed) && parsed.reason === "benchmark-complete") out.push(parsed);
    } catch {
      // A truncated or interleaved line is not fatal — skip it and keep the rest.
    }
  }
  return out;
}

function estimateMs(value: unknown, fallbackUnit: string): number | undefined {
  if (!isRecord(value)) return undefined;
  const estimate = toNumber(value.estimate);
  if (estimate === undefined) return undefined;
  const unit = typeof value.unit === "string" ? value.unit : fallbackUnit;
  return toMilliseconds(estimate, unit);
}

/**
 * Criterion times batches: `measured_values[i]` is the total for `iteration_count[i]`
 * iterations. Dividing gives one per-iteration time per batch, which is the sample a
 * rank test needs.
 */
function perIterationMs(message: Record<string, unknown>, unit: string): number[] {
  const measured = Array.isArray(message.measured_values) ? message.measured_values : [];
  const iterations = Array.isArray(message.iteration_count) ? message.iteration_count : [];
  const out: number[] = [];
  for (let i = 0; i < measured.length; i++) {
    const total = toNumber(measured[i]);
    const count = toNumber(iterations[i]);
    if (total === undefined || count === undefined || count <= 0) continue;
    const ms = toMilliseconds(total / count, unit);
    if (ms !== undefined) out.push(precise(ms));
  }
  return out;
}

function sampleStddev(values: number[]): number | undefined {
  if (values.length < 2) return undefined;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function stringLabels(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, label] of Object.entries(value)) {
    if (typeof label === "string" && label !== "") out[key] = label;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export const criterion: FormatAdapter = {
  id: "criterion",
  label: "Criterion.rs",
  description:
    "Rust microbenchmarks from Criterion: a `cargo bench` target/criterion folder or `cargo criterion` NDJSON.",
  produce: "cargo bench, then send target/criterion (or cargo criterion --message-format=json > bench.ndjson)",

  detect(input) {
    if (!input.raw.includes("benchmark-complete")) return false;
    return completeMessages(input.raw).length > 0;
  },

  parse(input) {
    const messages = completeMessages(input.raw);
    if (messages.length === 0) {
      throw new FormatParseError("No `benchmark-complete` messages found", "criterion");
    }

    const metrics: Record<string, MetricValue> = {};
    for (const message of messages) {
      const id = typeof message.id === "string" ? message.id : "benchmark";
      const unit = typeof message.unit === "string" ? message.unit : "ns";

      // `typical` is the slope under linear sampling and the mean under flat sampling —
      // Criterion's own headline number.
      const typical = estimateMs(message.typical, unit);
      const mean = estimateMs(message.mean, unit);
      const median = estimateMs(message.median, unit);
      const value = typical ?? mean ?? median;
      if (value === undefined) continue;

      const values = perIterationMs(message, unit);
      const stddev = sampleStddev(values);

      metrics[metricKey("criterion", id, "ms")] = compactMetric({
        value: precise(value),
        unit: "ms",
        direction: "lower",
        name: id,
        mean: mean === undefined ? undefined : precise(mean),
        p50: median === undefined ? undefined : precise(median),
        stddev: stddev === undefined ? undefined : precise(stddev),
        min: values.length > 0 ? Math.min(...values) : undefined,
        max: values.length > 0 ? Math.max(...values) : undefined,
        samples: values.length || undefined,
        values: values.length > 0 ? values : undefined,
        labels: stringLabels(message.labels),
      });

      if (Array.isArray(message.throughput)) {
        for (const throughput of message.throughput) {
          if (!isRecord(throughput)) continue;
          const perIteration = toNumber(throughput.per_iteration);
          const throughputUnit = typeof throughput.unit === "string" ? throughput.unit : "items";
          if (perIteration === undefined || value === 0) continue;
          // The rate per sample, so throughput gets the same rank test as the time it derives
          // from, rather than a bare percent threshold that would disagree with it.
          const rates = values.filter((v) => v > 0).map((v) => precise((perIteration / v) * 1000));
          metrics[metricKey("criterion", id, `${throughputUnit}_per_second`)] = compactMetric({
            value: precise((perIteration / value) * 1000),
            unit: `${throughputUnit}/s`,
            direction: "higher",
            name: `${id} ${throughputUnit}/s`,
            samples: rates.length || undefined,
            values: rates.length > 0 ? rates : undefined,
            labels: stringLabels(message.labels),
          });
        }
      }
    }

    return { format: "criterion", metrics };
  },
};
