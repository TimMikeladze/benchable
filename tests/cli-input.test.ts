/** `--file <directory>` for Criterion.rs results (src/cli/input.ts). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readCriterionDirectory } from "../src/cli/input";
import { parseRaw } from "../src/formats";

const FIXTURE = join(import.meta.dir, "fixtures", "criterion-dir");

let crate = "";
beforeEach(() => {
  crate = mkdtempSync(join(tmpdir(), "benchable-crate-"));
  writeFileSync(join(crate, "Cargo.toml"), "[package]\nname = \"x\"\n");
  mkdirSync(join(crate, "target", "release"), { recursive: true });
  writeFileSync(join(crate, "target", "CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n");
  cpSync(FIXTURE, join(crate, "target", "criterion"), { recursive: true });
});
afterEach(() => rmSync(crate, { recursive: true, force: true }));

describe("readCriterionDirectory", () => {
  test("target/criterion, target and the crate root all find the same benchmarks", () => {
    for (const dir of [join(crate, "target", "criterion"), join(crate, "target"), crate]) {
      const { ndjson, benchmarks } = readCriterionDirectory(dir);
      expect(benchmarks).toBe(4);
      expect(parseRaw(ndjson).adapter.id).toBe("criterion");
    }
  });

  test("a benchmark group named `criterion` is not mistaken for the results folder", () => {
    cpSync(join(FIXTURE, "fib 15"), join(crate, "target", "criterion", "criterion"), { recursive: true });
    expect(readCriterionDirectory(join(crate, "target", "criterion")).benchmarks).toBe(5);
  });

  test("a folder without Criterion results yields nothing", () => {
    const empty = mkdtempSync(join(tmpdir(), "benchable-empty-"));
    try {
      writeFileSync(join(empty, "notes.json"), "{}");
      expect(readCriterionDirectory(empty)).toEqual({ ndjson: "", benchmarks: 0 });
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
