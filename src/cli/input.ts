/**
 * `--file` for `record` and `import`: a file, stdin, or a results directory. A directory is
 * only meaningful for Criterion.rs, whose `cargo bench` output is a folder rather than a file;
 * it becomes the NDJSON the `criterion` adapter reads (see src/formats/criterion-directory.ts).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { criterionBenchmarkDirectory, criterionDirectoryToNdjson, type CriterionFile } from "../formats";

/** Folders that never hold the `new/` results: dependencies, VCS, Criterion's HTML and baselines. */
const SKIP_DIRECTORIES = new Set(["node_modules", ".git", "report", "base", "change"]);

/** A runaway walk (pointed at `/` by mistake) stops here rather than reading the disk. */
const MAX_ENTRIES = 50_000;

export function readCriterionDirectory(input: string): { ndjson: string; benchmarks: number } {
  // A Cargo target directory (it carries CACHEDIR.TAG) or a crate root narrows to its Criterion
  // folder, so the walk does not wade through build output. Anything else is walked as given —
  // `target/criterion` itself may hold a benchmark group named `criterion`.
  const directory =
    existsSync(join(input, "CACHEDIR.TAG")) && isDirectory(join(input, "criterion"))
      ? join(input, "criterion")
      : existsSync(join(input, "Cargo.toml")) && isDirectory(join(input, "target", "criterion"))
        ? join(input, "target", "criterion")
        : input;
  const files: CriterionFile[] = [];
  let seen = 0;
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const path = relative(directory, full) || entry.name;
        if (criterionBenchmarkDirectory(path) !== null) files.push({ path, text: readFileSync(full, "utf8") });
      }
    }
  };
  walk(directory);
  const ndjson = criterionDirectoryToNdjson(files);
  return { ndjson, benchmarks: ndjson === "" ? 0 : ndjson.trimEnd().split("\n").length };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export type InputSource = { kind: "stdin" } | { kind: "file"; path: string } | { kind: "directory"; path: string };

export function inputSource(path: string | undefined): InputSource {
  if (path === undefined || path === "-") return { kind: "stdin" };
  return statSync(path).isDirectory() ? { kind: "directory", path } : { kind: "file", path };
}
