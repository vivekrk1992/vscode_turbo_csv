"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { stripBom, detectDelimiter, parseCsv } = require("../src/csvParser");
const {
  escapeHtml,
  safeJsonForScript,
  getWebviewHtml,
} = require("../src/webviewContent");

describe("csvParser", () => {
  it("parses basic CSV rows", () => {
    const result = parseCsv("Name,Age,City\nArun,28,Chennai\nPriya,25,Madurai");
    assert.equal(result.delimiter, ",");
    assert.deepEqual(result.rows, [
      ["Name", "Age", "City"],
      ["Arun", "28", "Chennai"],
      ["Priya", "25", "Madurai"],
    ]);
  });

  it("handles quoted commas and escaped double quotes", () => {
    const input = 'Name,Location,Note\nArun,"Chennai, IN","Uses ""VS Code"""';
    const result = parseCsv(input);
    assert.deepEqual(result.rows, [
      ["Name", "Location", "Note"],
      ["Arun", "Chennai, IN", 'Uses "VS Code"'],
    ]);
  });

  it("handles multiline quoted fields", () => {
    const input = 'ID,Note\n1,"Line 1\nLine 2"\n2,Simple';
    const result = parseCsv(input);
    assert.deepEqual(result.rows, [
      ["ID", "Note"],
      ["1", "Line 1\nLine 2"],
      ["2", "Simple"],
    ]);
  });

  it("handles CRLF line endings and trailing newlines", () => {
    const input = "A,B\r\n1,2\r\n3,4\r\n\r\n";
    const result = parseCsv(input);
    assert.deepEqual(result.rows, [
      ["A", "B"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("strips UTF-8 BOM and preserves Unicode/Tamil text", () => {
    const input = "\uFEFFபெயர்,நகரம்\nகார்த்திக்,மதுரை";
    assert.equal(stripBom(input), "பெயர்,நகரம்\nகார்த்திக்,மதுரை");
    const result = parseCsv(input);
    assert.deepEqual(result.rows, [
      ["பெயர்", "நகரம்"],
      ["கார்த்திக்", "மதுரை"],
    ]);
  });

  it("pads uneven rows to equal column count", () => {
    const input = "A,B,C\n1,2\n3,4,5";
    const result = parseCsv(input);
    assert.deepEqual(result.rows, [
      ["A", "B", "C"],
      ["1", "2", ""],
      ["3", "4", "5"],
    ]);
  });

  it("returns empty array for empty or blank input", () => {
    assert.deepEqual(parseCsv("").rows, []);
    assert.deepEqual(parseCsv("\n\r\n").rows, []);
  });

  it("auto-detects comma, semicolon, and tab delimiters", () => {
    assert.equal(detectDelimiter("a,b,c\n1,2,3"), ",");
    assert.equal(detectDelimiter("a;b;c\n1;2;3"), ";");
    assert.equal(detectDelimiter("a\tb\tc\n1\t2\t3"), "\t");
    assert.equal(detectDelimiter('a;b\n"1,2,3,4";5'), ";");
  });

  it("respects explicit delimiter override", () => {
    const result = parseCsv("a;b,c\n1;2,3", { delimiter: ";" });
    assert.equal(result.delimiter, ";");
    assert.deepEqual(result.rows, [
      ["a", "b,c"],
      ["1", "2,3"],
    ]);
  });
});

describe("webviewContent", () => {
  it("escapes HTML special characters", () => {
    assert.equal(
      escapeHtml(`<script>alert("x" & 'y')</script>`),
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
    );
  });

  it("safely escapes script-breaking characters in embedded JSON", () => {
    const json = safeJsonForScript({ cell: "</script><script>alert(1)</script>" });
    assert.equal(json.includes("</script>"), false);
    assert.deepEqual(JSON.parse(json), {
      cell: "</script><script>alert(1)</script>",
    });
  });

  it("renders valid CSP nonce and escapes filename in 3-tab shell", () => {
    const html = getWebviewHtml({ fileName: `<evil>.csv` });

    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /style-src 'nonce-[a-f0-9]+'/);
    assert.match(html, /script-src 'nonce-[a-f0-9]+'/);
    assert.match(html, /img-src data:/);
    assert.equal(html.includes("<evil>.csv"), false);
    assert.equal(html.includes("&lt;evil&gt;.csv"), true);
    assert.match(html, /id="tabData"/);
    assert.match(html, /id="tabProfile"/);
    assert.match(html, /id="tabCharts"/);
    assert.match(html, /id="mainChartCanvas"/);
    assert.match(html, /id="dateAmbiguityBanner"/);
    assert.match(html, /id="filterPopover"/);
    assert.match(html, /id="resetFiltersBtn"/);
    assert.match(html, /\.filter-btn\.active/);
  });
});
