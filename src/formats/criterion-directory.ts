import { isRecord, toNumber } from "./util";

/**
 * Plain `cargo bench` with Criterion.rs writes no single results file. Each benchmark gets
 * `target/criterion/<directory_name>/new/{benchmark,estimates,sample}.json`, and none of the
 * three is usable alone (only `benchmark.json` knows the name). This turns that folder into the
 * NDJSON `cargo criterion --message-format=json` would have printed, so one adapter (`criterion`)
 * parses both and the server never needs to see a directory.
 *
 * Pure: callers read the files (Node `fs` in the CLI, the File System Access API in the browser)
 * and pass `{ path, text }`. `base/` and `change/` are Criterion's own baselines and are ignored.
 */

export interface CriterionFile {
  /** Any path ending in `<directory_name>/new/<file>.json`. Separators may be `/` or `\`. */
  path: string;
  text: string;
}

export interface CriterionBenchmark {
  /** Criterion's `full_id`, e.g. `fib_group/10`. */
  id: string;
  /** The benchmark's folder, e.g. `target/criterion/fib_group/10`. */
  directory: string;
  /** The Criterion root the benchmark lives under, e.g. `target/criterion`. */
  root: string;
  /** The `benchmark-complete` message for this benchmark. */
  message: Record<string, unknown>;
}

const PARTS = ["benchmark", "estimates", "sample"] as const;
type Part = (typeof PARTS)[number];

const NEW_FILE = /^(.*)\/new\/(benchmark|estimates|sample)\.json$/;

function normalize(path: string): string {
  return path.replace(/\\/g, "/");
}

/** True for any file Criterion writes into a benchmark's `new/`, `base/` or `change/` folder. */
export function isCriterionInternalPath(path: string): boolean {
  return /(?:^|\/)(?:new|base|change)\/(?:benchmark|estimates|sample|tukey)\.json$/.test(normalize(path));
}

/** The benchmark folder a `new/` file belongs to, or null when it is not one of the three inputs. */
export function criterionBenchmarkDirectory(path: string): string | null {
  const match = NEW_FILE.exec(normalize(path));
  return match ? match[1] : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function estimate(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const point = toNumber(value.point_estimate);
  if (point === undefined) return null;
  const interval = isRecord(value.confidence_interval) ? value.confidence_interval : {};
  return {
    estimate: point,
    lower_bound: toNumber(interval.lower_bound) ?? point,
    upper_bound: toNumber(interval.upper_bound) ?? point,
    unit: "ns",
  };
}

/** `{"Bytes": 4096}` / `{"Elements": 10}` / `{"BytesDecimal": 4096}` → cargo-criterion's shape. */
function throughput(value: unknown): Array<{ per_iteration: number; unit: string }> {
  if (!isRecord(value)) return [];
  const out: Array<{ per_iteration: number; unit: string }> = [];
  for (const [kind, amount] of Object.entries(value)) {
    const perIteration = toNumber(amount);
    if (perIteration === undefined) continue;
    const unit = kind === "Elements" ? "elements" : kind.startsWith("Bytes") ? "bytes" : kind.toLowerCase();
    out.push({ per_iteration: perIteration, unit });
  }
  return out;
}

function benchmarkFrom(directory: string, parts: Record<Part, unknown>): CriterionBenchmark | null {
  const meta = parts.benchmark;
  const estimates = parts.estimates;
  const sample = parts.sample;
  if (!isRecord(meta) || !isRecord(estimates)) return null;
  if (!isRecord(sample) || !Array.isArray(sample.iters) || !Array.isArray(sample.times)) return null;

  const id =
    typeof meta.full_id === "string" && meta.full_id !== ""
      ? meta.full_id
      : typeof meta.title === "string"
        ? meta.title
        : null;
  if (!id) return null;

  const slope = estimate(estimates.slope);
  const mean = estimate(estimates.mean);
  const typical = slope ?? mean;
  if (!typical) return null;

  // The folder under the root is `directory_name`; whatever precedes it is the root.
  const directoryName = typeof meta.directory_name === "string" ? meta.directory_name : null;
  const root =
    directoryName && directory.endsWith(`/${directoryName}`)
      ? directory.slice(0, -directoryName.length - 1)
      : directoryName === directory
        ? "."
        : directory.split("/").slice(0, -1).join("/") || ".";

  const labels: Record<string, string> = {};
  if (typeof meta.group_id === "string" && meta.group_id !== "" && meta.group_id !== id) labels.group = meta.group_id;
  if (typeof meta.function_id === "string" && meta.function_id !== "") labels.function = meta.function_id;
  if (typeof meta.value_str === "string" && meta.value_str !== "") labels.parameter = meta.value_str;

  const message: Record<string, unknown> = {
    reason: "benchmark-complete",
    id,
    report_directory: directory,
    iteration_count: sample.iters.map((value) => toNumber(value) ?? null),
    measured_values: sample.times.map((value) => toNumber(value) ?? null),
    unit: "ns",
    throughput: throughput(meta.throughput),
    typical,
    mean,
    median: estimate(estimates.median),
    median_abs_dev: estimate(estimates.median_abs_dev),
    slope,
  };
  if (Object.keys(labels).length > 0) message.labels = labels;
  return { id, directory, root, message };
}

/**
 * Every complete benchmark among `files`, sorted by id. All three files must be present
 * and parseable. Invalid sample entries keep their positions until the adapter reads the pairs.
 */
export function criterionBenchmarks(files: readonly CriterionFile[]): CriterionBenchmark[] {
  const byDirectory = new Map<string, Partial<Record<Part, unknown>>>();
  for (const file of files) {
    const match = NEW_FILE.exec(normalize(file.path));
    if (!match) continue;
    const [, directory, part] = match;
    const entry = byDirectory.get(directory) ?? {};
    entry[part as Part] = parseJson(file.text);
    byDirectory.set(directory, entry);
  }

  const out: CriterionBenchmark[] = [];
  for (const [directory, parts] of byDirectory) {
    const benchmark = benchmarkFrom(directory, {
      benchmark: parts.benchmark,
      estimates: parts.estimates,
      sample: parts.sample,
    });
    if (benchmark) out.push(benchmark);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** NDJSON of `benchmark-complete` lines, or an empty string when no benchmark is complete. */
export function criterionNdjson(benchmarks: readonly CriterionBenchmark[]): string {
  return benchmarks.map((benchmark) => `${JSON.stringify(benchmark.message)}\n`).join("");
}

/** `criterionNdjson(criterionBenchmarks(files))`: a results folder as `criterion`-format input. */
export function criterionDirectoryToNdjson(files: readonly CriterionFile[]): string {
  return criterionNdjson(criterionBenchmarks(files));
}
