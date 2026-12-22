"use strict";

const CANDIDATE_DELIMITERS = [",", ";", "\t"];

/**
 * Remove a leading UTF-8 BOM if present.
 * @param {string} text
 * @returns {string}
 */
function stripBom(text) {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Detect the most likely delimiter (",", ";", or "\t") from the first logical lines.
 * Ignores delimiters appearing inside double-quoted fields.
 * @param {string} rawText
 * @returns {string}
 */
function detectDelimiter(rawText) {
  const text = stripBom(rawText);
  if (!text) {
    return ",";
  }

  const maxLines = 10;
  const lineCounts = new Map(CANDIDATE_DELIMITERS.map((d) => [d, []]));
  let currentCounts = new Map(CANDIDATE_DELIMITERS.map((d) => [d, 0]));
  let inQuotes = false;
  let lineHasContent = false;
  let capturedLines = 0;

  const commitLine = () => {
    if (!lineHasContent) {
      return;
    }
    for (const d of CANDIDATE_DELIMITERS) {
      lineCounts.get(d).push(currentCounts.get(d));
    }
    currentCounts = new Map(CANDIDATE_DELIMITERS.map((d) => [d, 0]));
    lineHasContent = false;
    capturedLines += 1;
  };

  for (let i = 0; i < text.length && capturedLines < maxLines; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      lineHasContent = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      commitLine();
      continue;
    }

    if (ch.trim() !== "") {
      lineHasContent = true;
    }

    if (currentCounts.has(ch)) {
      lineHasContent = true;
      currentCounts.set(ch, currentCounts.get(ch) + 1);
    }
  }

  if (capturedLines < maxLines) {
    commitLine();
  }

  let bestDelimiter = ",";
  let bestScore = -1;

  for (const d of CANDIDATE_DELIMITERS) {
    const counts = lineCounts.get(d);
    const total = counts.reduce((sum, count) => sum + count, 0);
    if (total === 0) {
      continue;
    }

    const nonZeroLines = counts.filter((c) => c > 0).length;
    const minCount = Math.min(...counts);
    const maxCount = Math.max(...counts);
    const consistencyBonus = minCount > 0 && minCount === maxCount ? 1000 : 0;
    const score = consistencyBonus + nonZeroLines * 100 + total;

    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = d;
    }
  }

  return bestDelimiter;
}

/**
 * Normalize delimiter selection input.
 * @param {string | undefined} option
 * @returns {string}
 */
function normalizeDelimiterOption(option) {
  if (option === "," || option === ";" || option === "\t" || option === "auto") {
    return option;
  }
  return "auto";
}

/**
 * Parse RFC 4180-style CSV text into normalized rows.
 * @param {string} rawText
 * @param {{ delimiter?: string }} [options]
 * @returns {{ delimiter: string, rows: string[][] }}
 */
function parseCsv(rawText, options = {}) {
  const text = stripBom(rawText);
  const option = normalizeDelimiterOption(options.delimiter);
  const delimiter = option === "auto" ? detectDelimiter(text) : option;

  if (!text) {
    return { delimiter, rows: [] };
  }

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldWasQuoted = false;
  let maxCols = 0;

  const pushField = () => {
    row.push(field);
    field = "";
    fieldWasQuoted = false;
  };

  const pushRow = () => {
    const hasContent =
      row.length > 1 ||
      (row.length === 1 && (row[0] !== "" || fieldWasQuoted));
    if (hasContent) {
      if (row.length > maxCols) {
        maxCols = row.length;
      }
      rows.push(row);
    }
    row = [];
    field = "";
    fieldWasQuoted = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      inQuotes = true;
      fieldWasQuoted = true;
      continue;
    }

    if (ch === delimiter) {
      pushField();
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      const rowHasData = row.length > 0 || field !== "" || fieldWasQuoted;
      if (rowHasData) {
        row.push(field);
        if (row.length > maxCols) {
          maxCols = row.length;
        }
        rows.push(row);
      }
      row = [];
      field = "";
      fieldWasQuoted = false;
      continue;
    }

    field += ch;
  }

  if (row.length > 0 || field !== "" || fieldWasQuoted) {
    row.push(field);
    if (row.length > maxCols) {
      maxCols = row.length;
    }
    rows.push(row);
  } else {
    pushRow();
  }

  for (const r of rows) {
    while (r.length < maxCols) {
      r.push("");
    }
  }

  return { delimiter, rows };
}

module.exports = {
  CANDIDATE_DELIMITERS,
  stripBom,
  detectDelimiter,
  normalizeDelimiterOption,
  parseCsv,
};
