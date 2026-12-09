# Route summary benchmark

Count 8,192 synthetic requests by route. The baseline counts in one pass. The candidate scans
the requests once per route. Both return the same counts, and the candidate intentionally does
more work so you can see Benchable report a regression.

## Record and compare locally

From this directory with Node 18 or later, install the published package and create a directory
for this example's run history.

```sh
npm install
mkdir -p .benchable
```

Record the baseline, then compare the candidate against it.

```sh
node benchmark.mjs baseline | npx benchable record --local --file - --branch route-summary
node benchmark.mjs candidate | npx benchable record --local --file - --branch route-summary --baseline baseline
```

The CLI writes both runs to `.benchable/runs/`. When the candidate is slower, its row shows
`regressed` and `mann-whitney` and the CLI exits `1`. Both runs include 15 timing samples in
`metrics["routes.summary_ms"].values`. Each sample is the average duration of eight executions.
To compare against a newer baseline, pass the run name printed by the CLI to `--baseline`.

## Send the same runs with the SDK

Set `BENCHABLE_KEY` to a project API key from **Settings → API Keys**. Set `BENCHABLE_URL`
if you use a self-hosted server.

```sh
node benchmark.mjs baseline | node submit.mjs
node benchmark.mjs candidate | node submit.mjs
```

`submit.mjs` prints the stored run ID, regression count, and budget failure count. It exits `1`
when the server reports a regression or budget failure and `2` on a submission error. Both runs
use the `route-summary` branch, so you can find them together in your project.
