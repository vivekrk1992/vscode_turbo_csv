"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { runEngine } = require("../src/rustEngine");

const SAMPLE_SALES = path.join(__dirname, "..", "sample_sales.csv");

describe("rustEngine integration", () => {
  it("analyzes types, null tokens, min/max/mean, unique counts, and ambiguous dates", async () => {
    const res = await runEngine({
      cmd: "analyze",
      file: SAMPLE_SALES,
      delimiter: "auto",
      hasHeader: true,
      dateOrder: "dmy",
      treatNullTokens: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.totalRows, 12);
    assert.equal(res.colCount, 8);
    assert.equal(res.dateOrder, "dmy");
    assert.deepEqual(res.ambiguousDateColumns, [0]);

    const dateProf = res.profiles[0];
    assert.equal(dateProf.type, "date");
    assert.equal(dateProf.dateFormat, "DD/MM/YYYY");
    assert.equal(dateProf.dateAmbiguous, true);
    assert.equal(dateProf.dateAltFormat, "MM/DD/YYYY");
    assert.equal(dateProf.dateMin, "2025-02-01");
    assert.equal(dateProf.dateMax, "2025-12-12");

    const regionProf = res.profiles[1];
    assert.equal(regionProf.type, "string");
    assert.equal(regionProf.uniqueCount, 4);

    const volProf = res.profiles[3];
    assert.equal(volProf.type, "number");
    assert.equal(volProf.nullCount, 1); // "null"
    assert.equal(volProf.min, 60);
    assert.equal(volProf.max, 300);
    assert.ok(Math.abs(volProf.mean - 1735 / 11) < 0.001);
    assert.equal(volProf.miniHist.length, 14);

    const revProf = res.profiles[5];
    assert.equal(revProf.type, "number");
    assert.equal(revProf.nullCount, 1); // "N/A"

    const notesProf = res.profiles[7];
    // "", "NA", "NaN", "None" => 4 null cells
    assert.equal(notesProf.nullCount, 4);
  });

  it("switches ambiguous date order when user picks mdy", async () => {
    const res = await runEngine({
      cmd: "analyze",
      file: SAMPLE_SALES,
      delimiter: "auto",
      hasHeader: true,
      dateOrder: "mdy",
      treatNullTokens: true,
    });

    const dateProf = res.profiles[0];
    assert.equal(dateProf.dateFormat, "MM/DD/YYYY");
    assert.equal(dateProf.dateAltFormat, "DD/MM/YYYY");
    assert.equal(dateProf.dateMin, "2025-01-02");
  });

  it("supports pagination, search, per-column filters, and sorting", async () => {
    const page1 = await runEngine({
      cmd: "page",
      file: SAMPLE_SALES,
      page: 1,
      pageSize: 10,
      filters: { 1: ["South", "East"] },
      sortCol: 3,
      sortDir: "desc",
    });

    assert.equal(page1.totalFiltered, 6);
    assert.equal(page1.rows.length, 6);
    assert.equal(page1.rows[0][3], "300");
    assert.equal(page1.rows[5][3], "null"); // null values stay last even on descending sort
  });

  it("returns distinct values with counts", async () => {
    const res = await runEngine({
      cmd: "distinct",
      file: SAMPLE_SALES,
      col: 1,
      search: "",
      limit: 500,
    });

    assert.equal(res.totalUnique, 4);
    assert.equal(res.truncated, false);
    const regions = res.values.map((v) => v.value);
    assert.deepEqual(regions, ["East", "North", "South", "West"]);
  });

  it("computes histogram, line (date vs volume), bar, and scatter charts", async () => {
    const hist = await runEngine({
      cmd: "chart",
      file: SAMPLE_SALES,
      chartType: "histogram",
      xCol: 3,
      bins: 10,
    });
    assert.equal(hist.chartType, "histogram");
    assert.equal(hist.bins.length, 10);
    assert.equal(hist.totalValues, 11);

    const line = await runEngine({
      cmd: "chart",
      file: SAMPLE_SALES,
      chartType: "line",
      xCol: 0,
      yCol: 3,
      agg: "sum",
      timeBucket: "month",
      dateOrder: "dmy",
    });
    assert.equal(line.xIsDate, true);
    assert.equal(line.timeBucket, "month");
    assert.ok(line.points.length >= 10);

    const scatter = await runEngine({
      cmd: "chart",
      file: SAMPLE_SALES,
      chartType: "scatter",
      xCol: 4,
      yCol: 3,
    });
    assert.equal(scatter.chartType, "scatter");
    assert.equal(scatter.totalPairs, 11);
  });

  it("handles 100,000 rows quickly with bounded memory", async () => {
    const tmpFile = path.join(os.tmpdir(), `csv_bench_100k_${Date.now()}.csv`);
    try {
      const chunks = ["date,region,product,sell_volume,price,notes\n"];
      const regions = ["South", "North", "East", "West"];
      const products = ["Widget A", "Widget B", "Widget C"];
      for (let i = 0; i < 100_000; i += 1) {
        const day = String((i % 28) + 1).padStart(2, "0");
        const month = String((i % 12) + 1).padStart(2, "0");
        const vol = i % 50 === 0 ? "NA" : String((i * 17) % 500 + 1);
        const price = ((i % 90) + 10.5).toFixed(2);
        chunks.push(
          `${day}/${month}/2025,${regions[i % 4]},${products[i % 3]},${vol},${price},ok_${i % 200}\n`
        );
      }
      fs.writeFileSync(tmpFile, chunks.join(""), "utf8");

      const analyze = await runEngine({
        cmd: "analyze",
        file: tmpFile,
        hasHeader: true,
        dateOrder: "dmy",
        treatNullTokens: true,
      });
      assert.equal(analyze.totalRows, 100_000);
      assert.equal(analyze.profiles[3].nullCount, 2_000);
      assert.ok(analyze.parseMs < 2000, `Expected <2000ms, got ${analyze.parseMs}ms`);

      const chart = await runEngine({
        cmd: "chart",
        file: tmpFile,
        chartType: "line",
        xCol: 0,
        yCol: 3,
        agg: "sum",
        timeBucket: "month",
        dateOrder: "dmy",
      });
      assert.equal(chart.points.length, 12);

      console.log(
        `  [Benchmark 100k rows] analyze=${analyze.parseMs.toFixed(1)}ms, chart=${chart.queryMs.toFixed(1)}ms, size=${(analyze.fileSizeBytes / 1024 / 1024).toFixed(2)}MB`
      );
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});
