"use strict";

const crypto = require("node:crypto");
const { getChartRendererScript } = require("./chartRenderer");

/**
 * Escape HTML special characters to prevent XSS.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely serialize JSON for embedding inside a <script> tag.
 * @param {unknown} data
 * @returns {string}
 */
function safeJsonForScript(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Generate a cryptographic nonce for Content Security Policy headers.
 * @returns {string}
 */
function createNonce() {
  return crypto.randomBytes(16).toString("hex");
}

/**
 * Render the 3-tab (Data | Profile | Charts) CSV Preview & Analytics Webview shell.
 * Zero CSV rows are embedded in the HTML — all data streams on demand from the Rust engine.
 * @param {{ fileName: string }} options
 * @returns {string}
 */
function getWebviewHtml(options) {
  const safeTitle = escapeHtml(options?.fileName || "CSV Preview");
  const nonce = createNonce();
  const chartScript = getChartRendererScript();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:;" />
  <title>CSV Preview — ${safeTitle}</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light dark;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      padding: 0;
      font-family: var(--vscode-font-family, system-ui, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      color: var(--vscode-editor-foreground, #1f2328);
      background-color: var(--vscode-editor-background, #ffffff);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Top Header & Tabs */
    .app-header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 6px 12px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-editorGroupHeader-tabsBackground, var(--vscode-editorWidget-background));
      flex-shrink: 0;
    }

    .file-title {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 220px;
    }

    .tabs {
      display: inline-flex;
      gap: 4px;
    }

    .tab-btn {
      background: transparent;
      color: var(--vscode-descriptionForeground, #656d76);
      border: none;
      border-bottom: 2px solid transparent;
      padding: 5px 12px;
      font-family: inherit;
      font-size: inherit;
      font-weight: 500;
      cursor: pointer;
    }

    .tab-btn:hover {
      color: var(--vscode-editor-foreground);
    }

    .tab-btn.active {
      color: var(--vscode-editor-foreground);
      border-bottom-color: var(--vscode-focusBorder, #007fd4);
      font-weight: 600;
    }

    .header-right {
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .engine-badge {
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 10px;
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      color: var(--vscode-descriptionForeground, #656d76);
      white-space: nowrap;
    }

    .status-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 12px;
      font-size: 12px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-inputValidation-warningBackground, rgba(217, 119, 6, 0.14));
      color: var(--vscode-editor-foreground);
      flex-shrink: 0;
    }

    .status-banner.error {
      background-color: var(--vscode-inputValidation-errorBackground, rgba(207, 34, 46, 0.14));
    }

    .status-banner[hidden] {
      display: none;
    }

    /* KPI Strip */
    .kpi-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-editorWidget-background, var(--vscode-editor-background));
      flex-shrink: 0;
    }

    .kpi-card {
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 4px;
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-editor-background);
      font-size: 12px;
    }

    .kpi-label {
      color: var(--vscode-descriptionForeground, #656d76);
    }

    .kpi-value {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    /* Controls & Buttons */
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-editorWidget-background, var(--vscode-editor-background));
      flex-shrink: 0;
    }

    .search-input,
    .select-input {
      background-color: var(--vscode-input-background, #ffffff);
      color: var(--vscode-input-foreground, #1f2328);
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #d0d7de));
      border-radius: 3px;
      padding: 4px 8px;
      font-family: inherit;
      font-size: 12px;
    }

    .search-input {
      min-width: 160px;
      flex: 1 1 180px;
      max-width: 300px;
    }

    .search-input:focus,
    .select-input:focus {
      outline: 1px solid var(--vscode-focusBorder, #007fd4);
      outline-offset: -1px;
    }

    .control-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
      font-size: 12px;
    }

    .control-label[hidden] {
      display: none;
    }

    .btn {
      background-color: var(--vscode-button-secondaryBackground, rgba(128, 128, 128, 0.16));
      color: var(--vscode-button-secondaryForeground, var(--vscode-editor-foreground));
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      border-radius: 3px;
      padding: 4px 10px;
      font-family: inherit;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }

    .btn:hover:not(:disabled) {
      background-color: var(--vscode-button-secondaryHoverBackground, rgba(128, 128, 128, 0.28));
    }

    .btn.primary {
      background-color: var(--vscode-button-background, #0078d4);
      color: var(--vscode-button-foreground, #ffffff);
      border-color: var(--vscode-button-background, #0078d4);
    }

    .btn.primary:hover:not(:disabled) {
      background-color: var(--vscode-button-hoverBackground, #026ec1);
    }

    .btn:disabled {
      opacity: 0.45;
      cursor: default;
    }

    .btn[hidden] {
      display: none;
    }

    /* Tab Panels */
    .tab-panel {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
    }

    .tab-panel[hidden] {
      display: none;
    }

    /* Data Grid */
    .table-container {
      flex: 1;
      overflow: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: auto;
    }

    th,
    td {
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      padding: 5px 9px;
      text-align: left;
      vertical-align: top;
      white-space: pre-wrap;
      word-break: break-word;
    }

    thead th {
      position: sticky;
      top: 0;
      z-index: 10;
      background-color: var(--vscode-editorGroupHeader-tabsBackground, var(--vscode-editorWidget-background, #f6f8fa));
      font-weight: 600;
      user-select: none;
    }

    thead th.sortable {
      cursor: pointer;
    }

    thead th.sortable:hover {
      background-color: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.14));
    }

    thead th.filter-active {
      box-shadow: inset 0 -2px 0 var(--vscode-focusBorder, #007fd4);
    }

    .th-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
    }

    .th-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .type-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 3px;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      white-space: nowrap;
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      color: var(--vscode-descriptionForeground, #656d76);
      background-color: var(--vscode-editor-background);
    }

    .type-badge.number { color: #0969da; border-color: rgba(9, 105, 218, 0.4); }
    .type-badge.date { color: #8250df; border-color: rgba(130, 80, 223, 0.4); }
    .type-badge.boolean { color: #1a7f37; border-color: rgba(26, 127, 55, 0.4); }
    .type-badge.mixed { color: #9a6700; border-color: rgba(154, 103, 0, 0.4); }
    .type-badge.empty { color: #cf222e; border-color: rgba(207, 34, 46, 0.4); }

    .filter-btn {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      padding: 0;
      border: 1px solid transparent;
      border-radius: 3px;
      background: transparent;
      color: var(--vscode-descriptionForeground, #656d76);
      opacity: 0.65;
      cursor: pointer;
    }

    .filter-btn:hover {
      opacity: 1;
      background-color: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
      color: var(--vscode-editor-foreground);
    }

    .filter-btn.active {
      opacity: 1;
      background-color: var(--vscode-button-background, #0078d4);
      color: var(--vscode-button-foreground, #ffffff);
      border-color: var(--vscode-focusBorder, #007fd4);
    }

    th.row-num,
    td.row-num {
      width: 1%;
      white-space: nowrap;
      text-align: right;
      color: var(--vscode-editorLineNumber-foreground, #8c959f);
      background-color: var(--vscode-editorGutter-background, var(--vscode-editorWidget-background, #f6f8fa));
      font-variant-numeric: tabular-nums;
      user-select: none;
    }

    tbody tr:nth-child(even) td:not(.row-num) {
      background-color: var(--vscode-list-inactiveSelectionBackground, rgba(128, 128, 128, 0.04));
    }

    tbody tr:hover td:not(.row-num) {
      background-color: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.12));
    }

    .sort-indicator {
      font-size: 10px;
      opacity: 0.75;
    }

    .pagination-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-top: 1px solid var(--vscode-panel-border, #d0d7de);
      background-color: var(--vscode-editorWidget-background, var(--vscode-editor-background));
      font-size: 12px;
      flex-shrink: 0;
    }

    .pagination-spacer {
      margin-left: auto;
    }

    .empty-state {
      padding: 36px 16px;
      text-align: center;
      color: var(--vscode-descriptionForeground, #656d76);
    }

    /* Profile Tab */
    .profile-container {
      flex: 1;
      overflow: auto;
      padding: 12px;
    }

    .profile-table td {
      vertical-align: middle;
    }

    .null-bar-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 130px;
    }

    .null-bar {
      flex: 1;
      height: 6px;
      border-radius: 3px;
      background-color: var(--vscode-panel-border, rgba(128, 128, 128, 0.2));
      overflow: hidden;
    }

    .null-bar-fill {
      height: 100%;
      background-color: #d97706;
    }

    .stats-cell {
      font-size: 12px;
      line-height: 1.45;
    }

    .stats-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }

    .stat-chip {
      display: inline-flex;
      gap: 4px;
      font-variant-numeric: tabular-nums;
    }

    .stat-chip strong {
      font-weight: 600;
    }

    .ambiguity-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 1px 6px;
      border-radius: 3px;
      font-size: 11px;
      background-color: var(--vscode-inputValidation-warningBackground, rgba(217, 119, 6, 0.16));
      border: 1px solid rgba(217, 119, 6, 0.45);
    }

    .mini-hist {
      display: block;
      margin-top: 4px;
    }

    /* Charts Tab */
    .chart-scroll {
      flex: 1;
      overflow: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .chart-card {
      position: relative;
      border: 1px solid var(--vscode-panel-border, #d0d7de);
      border-radius: 4px;
      padding: 12px;
      background-color: var(--vscode-editor-background);
    }

    .chart-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--vscode-descriptionForeground, #656d76);
      margin-top: 6px;
    }

    .chart-tooltip {
      position: fixed;
      z-index: 1200;
      pointer-events: none;
      padding: 6px 10px;
      border-radius: 4px;
      border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, #d0d7de));
      background-color: var(--vscode-menu-background, var(--vscode-editorWidget-background, #ffffff));
      color: var(--vscode-menu-foreground, var(--vscode-editor-foreground));
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
      font-size: 12px;
      line-height: 1.4;
      white-space: nowrap;
    }

    .chart-tooltip[hidden] {
      display: none;
    }

    /* Filter Popover */
    .filter-popover {
      position: fixed;
      z-index: 1000;
      width: 260px;
      max-width: calc(100vw - 16px);
      background-color: var(--vscode-menu-background, var(--vscode-editorWidget-background, #ffffff));
      color: var(--vscode-menu-foreground, var(--vscode-editor-foreground));
      border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border, #d0d7de));
      border-radius: 4px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .filter-popover[hidden] {
      display: none;
    }

    .filter-popover-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
      font-weight: 600;
      font-size: 12px;
    }

    .filter-popover-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .filter-popover-close {
      background: transparent;
      border: none;
      color: inherit;
      cursor: pointer;
      font-size: 15px;
      line-height: 1;
      padding: 2px 5px;
      border-radius: 3px;
    }

    .filter-popover-search-wrap {
      padding: 8px 10px 6px;
    }

    .filter-popover-search {
      width: 100%;
    }

    .filter-popover-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px 8px;
      border-bottom: 1px solid var(--vscode-panel-border, #d0d7de);
    }

    .filter-action-btn {
      background: transparent;
      border: none;
      color: var(--vscode-textLink-foreground, #0969da);
      font-family: inherit;
      font-size: 12px;
      cursor: pointer;
      padding: 2px 4px;
    }

    .filter-action-btn.reset-btn {
      margin-left: auto;
      color: var(--vscode-errorForeground, #cf222e);
    }

    .filter-action-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }

    .filter-popover-list {
      max-height: 220px;
      overflow-y: auto;
      padding: 4px 0;
    }

    .filter-option {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 10px;
      cursor: pointer;
      font-size: 12px;
      user-select: none;
    }

    .filter-option:hover {
      background-color: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.14));
    }

    .filter-option-label {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .filter-option-label.empty-value {
      font-style: italic;
      color: var(--vscode-descriptionForeground, #656d76);
    }

    .filter-option-count {
      color: var(--vscode-descriptionForeground, #656d76);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }

    .filter-popover-note,
    .filter-popover-empty {
      padding: 8px 10px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground, #656d76);
      text-align: center;
    }
  </style>
</head>
<body>
  <header class="app-header">
    <span class="file-title" title="${safeTitle}">${safeTitle}</span>
    <nav class="tabs" role="tablist">
      <button class="tab-btn active" data-tab="data" role="tab" aria-selected="true">Data</button>
      <button class="tab-btn" data-tab="profile" role="tab" aria-selected="false">Profile</button>
      <button class="tab-btn" data-tab="charts" role="tab" aria-selected="false">Charts</button>
    </nav>
    <div class="header-right">
      <span id="engineBadge" class="engine-badge">Rust Engine</span>
      <button id="refreshBtn" class="btn" type="button">Refresh</button>
    </div>
  </header>

  <div id="errorBanner" class="status-banner error" hidden></div>
  <div id="dirtyBanner" class="status-banner" hidden>
    <span>File has unsaved changes (large file mode). Save the file or click Refresh to update analytics.</span>
  </div>
  <div id="dateAmbiguityBanner" class="status-banner" hidden>
    <span id="dateAmbiguityText"></span>
    <select id="bannerDateOrderSelect" class="select-input" aria-label="Select ambiguous date format">
      <option value="dmy">DD/MM/YYYY (Date first)</option>
      <option value="mdy">MM/DD/YYYY (Month first)</option>
    </select>
  </div>

  <section id="kpiStrip" class="kpi-strip">
    <div class="kpi-card"><span class="kpi-label">Rows</span><span id="kpiRows" class="kpi-value">—</span></div>
    <div class="kpi-card"><span class="kpi-label">Columns</span><span id="kpiCols" class="kpi-value">—</span></div>
    <div class="kpi-card"><span class="kpi-label">Size</span><span id="kpiSize" class="kpi-value">—</span></div>
    <div class="kpi-card"><span class="kpi-label">Null / Empty</span><span id="kpiMissing" class="kpi-value">—</span></div>
    <div class="kpi-card"><span class="kpi-label">Analyze Time</span><span id="kpiTime" class="kpi-value">—</span></div>
  </section>

  <!-- DATA TAB -->
  <section id="tabData" class="tab-panel">
    <div class="toolbar">
      <input id="searchInput" class="search-input" type="search" placeholder="Search all columns..." aria-label="Search rows" />
      <label class="control-label">
        <input id="headerToggle" type="checkbox" checked />
        Header row
      </label>
      <label class="control-label" title="Treat null, NA, N/A, NaN, None, nil, - as null">
        <input id="nullTokensToggle" type="checkbox" checked />
        All null tokens
      </label>
      <label class="control-label">
        Dates
        <select id="dateOrderSelect" class="select-input" aria-label="Date format preference">
          <option value="dmy" selected>DD/MM/YYYY</option>
          <option value="mdy">MM/DD/YYYY</option>
        </select>
      </label>
      <label class="control-label">
        Delim
        <select id="delimiterSelect" class="select-input" aria-label="Delimiter">
          <option value="auto" selected>Auto</option>
          <option value=",">Comma (,)</option>
          <option value=";">Semicolon (;)</option>
          <option value="&#9;">Tab (\\t)</option>
        </select>
      </label>
      <button id="resetFiltersBtn" class="btn" type="button" hidden>Reset filters</button>
    </div>

    <div id="tableContainer" class="table-container">
      <div class="empty-state">Analyzing CSV with Rust engine...</div>
    </div>

    <footer class="pagination-bar">
      <span id="pageSummary">—</span>
      <span id="queryTimeBadge" class="kpi-label"></span>
      <span class="pagination-spacer"></span>
      <label class="control-label">
        Rows/page
        <select id="pageSizeSelect" class="select-input" aria-label="Rows per page">
          <option value="100">100</option>
          <option value="200" selected>200</option>
          <option value="500">500</option>
        </select>
      </label>
      <button id="firstPageBtn" class="btn" type="button">«</button>
      <button id="prevPageBtn" class="btn" type="button">‹ Prev</button>
      <span id="pageIndicator">Page 1 / 1</span>
      <button id="nextPageBtn" class="btn" type="button">Next ›</button>
      <button id="lastPageBtn" class="btn" type="button">»</button>
    </footer>
  </section>

  <!-- PROFILE TAB -->
  <section id="tabProfile" class="tab-panel" hidden>
    <div id="profileContainer" class="profile-container">
      <div class="empty-state">Loading column profile...</div>
    </div>
  </section>

  <!-- CHARTS TAB -->
  <section id="tabCharts" class="tab-panel" hidden>
    <div class="toolbar">
      <label class="control-label">
        Type
        <select id="chartTypeSelect" class="select-input">
          <option value="line">Line</option>
          <option value="bar">Bar</option>
          <option value="histogram">Histogram</option>
          <option value="scatter">Scatter</option>
        </select>
      </label>
      <label class="control-label">
        X
        <select id="chartXSelect" class="select-input"></select>
      </label>
      <label id="chartYWrap" class="control-label">
        Y
        <select id="chartYSelect" class="select-input"></select>
      </label>
      <label id="chartAggWrap" class="control-label">
        Agg
        <select id="chartAggSelect" class="select-input">
          <option value="sum">Sum</option>
          <option value="mean">Mean</option>
          <option value="count">Count</option>
          <option value="min">Min</option>
          <option value="max">Max</option>
        </select>
      </label>
      <label id="chartBucketWrap" class="control-label" hidden>
        Bucket
        <select id="chartBucketSelect" class="select-input">
          <option value="auto">Auto</option>
          <option value="day">Day</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
          <option value="year">Year</option>
        </select>
      </label>
      <label id="chartBinsWrap" class="control-label" hidden>
        Bins
        <select id="chartBinsSelect" class="select-input">
          <option value="10">10</option>
          <option value="20" selected>20</option>
          <option value="30">30</option>
          <option value="40">40</option>
        </select>
      </label>
      <button id="saveChartBtn" class="btn primary" type="button">Save PNG</button>
    </div>

    <div class="chart-scroll">
      <div class="chart-card">
        <canvas id="mainChartCanvas"></canvas>
        <div class="chart-meta">
          <span id="chartNote">Choose columns above to plot.</span>
          <span id="chartQueryTime"></span>
        </div>
      </div>
    </div>
  </section>

  <!-- FILTER POPOVER -->
  <div id="filterPopover" class="filter-popover" role="dialog" aria-label="Column filter" hidden>
    <div class="filter-popover-header">
      <span id="filterPopoverTitle" class="filter-popover-title"></span>
      <button id="filterPopoverClose" class="filter-popover-close" type="button" aria-label="Close filter">×</button>
    </div>
    <div class="filter-popover-search-wrap">
      <input id="filterPopoverSearch" class="search-input filter-popover-search" type="search" placeholder="Search values..." aria-label="Search distinct values" />
    </div>
    <div class="filter-popover-actions">
      <button id="filterSelectAllBtn" class="filter-action-btn" type="button">Select all</button>
      <button id="filterClearBtn" class="filter-action-btn" type="button">Clear</button>
      <button id="filterResetBtn" class="filter-action-btn reset-btn" type="button">Reset</button>
    </div>
    <div id="filterPopoverList" class="filter-popover-list"></div>
    <div id="filterPopoverNote" class="filter-popover-note" hidden></div>
  </div>

  <div id="chartTooltip" class="chart-tooltip" hidden></div>

  <script nonce="${nonce}">
    ${chartScript}

    (function () {
      const vscode = acquireVsCodeApi();

      const appState = {
        activeTab: "data",
        analysis: null,
        pageData: null,
        chartData: null,
        page: 1,
        pageSize: 200,
        search: "",
        sortCol: -1,
        sortDir: "asc",
        /** @type {Map<number, Set<string>>} */
        columnFilters: new Map(),
        openFilterCol: -1,
        openFilterAnchor: null,
        popoverSearch: "",
        distinctReqCounter: 0,
        distinctData: null,
        chartInitialized: false,
      };

      const el = (id) => document.getElementById(id);
      const errorBanner = el("errorBanner");
      const dirtyBanner = el("dirtyBanner");
      const dateAmbiguityBanner = el("dateAmbiguityBanner");
      const dateAmbiguityText = el("dateAmbiguityText");
      const bannerDateOrderSelect = el("bannerDateOrderSelect");
      const engineBadge = el("engineBadge");
      const refreshBtn = el("refreshBtn");

      const kpiRows = el("kpiRows");
      const kpiCols = el("kpiCols");
      const kpiSize = el("kpiSize");
      const kpiMissing = el("kpiMissing");
      const kpiTime = el("kpiTime");

      const searchInput = el("searchInput");
      const headerToggle = el("headerToggle");
      const nullTokensToggle = el("nullTokensToggle");
      const dateOrderSelect = el("dateOrderSelect");
      const delimiterSelect = el("delimiterSelect");
      const resetFiltersBtn = el("resetFiltersBtn");
      const tableContainer = el("tableContainer");
      const pageSummary = el("pageSummary");
      const queryTimeBadge = el("queryTimeBadge");
      const pageSizeSelect = el("pageSizeSelect");
      const firstPageBtn = el("firstPageBtn");
      const prevPageBtn = el("prevPageBtn");
      const nextPageBtn = el("nextPageBtn");
      const lastPageBtn = el("lastPageBtn");
      const pageIndicator = el("pageIndicator");

      const profileContainer = el("profileContainer");

      const chartTypeSelect = el("chartTypeSelect");
      const chartXSelect = el("chartXSelect");
      const chartYSelect = el("chartYSelect");
      const chartYWrap = el("chartYWrap");
      const chartAggSelect = el("chartAggSelect");
      const chartAggWrap = el("chartAggWrap");
      const chartBucketSelect = el("chartBucketSelect");
      const chartBucketWrap = el("chartBucketWrap");
      const chartBinsSelect = el("chartBinsSelect");
      const chartBinsWrap = el("chartBinsWrap");
      const saveChartBtn = el("saveChartBtn");
      const mainChartCanvas = el("mainChartCanvas");
      const chartNote = el("chartNote");
      const chartQueryTime = el("chartQueryTime");
      const chartTooltip = el("chartTooltip");

      const filterPopover = el("filterPopover");
      const filterPopoverTitle = el("filterPopoverTitle");
      const filterPopoverClose = el("filterPopoverClose");
      const filterPopoverSearch = el("filterPopoverSearch");
      const filterSelectAllBtn = el("filterSelectAllBtn");
      const filterClearBtn = el("filterClearBtn");
      const filterResetBtn = el("filterResetBtn");
      const filterPopoverList = el("filterPopoverList");
      const filterPopoverNote = el("filterPopoverNote");

      function formatBytes(bytes) {
        if (!Number.isFinite(bytes)) return "—";
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
        if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
        return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
      }

      function typeShortLabel(t) {
        if (t === "number") return "#";
        if (t === "date") return "Date";
        if (t === "boolean") return "Bool";
        if (t === "mixed") return "Mix";
        if (t === "empty") return "Empty";
        return "Str";
      }

      function serializeFilters() {
        const obj = {};
        appState.columnFilters.forEach((set, colIdx) => {
          obj[String(colIdx)] = Array.from(set);
        });
        return obj;
      }

      function createFilterIconSvg(isActive) {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("width", "13");
        svg.setAttribute("height", "13");
        svg.setAttribute("viewBox", "0 0 16 16");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M1.5 2.5h13L9.5 8.2v4.3l-3 1.5V8.2L1.5 2.5z");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.3");
        path.setAttribute("stroke-linejoin", "round");
        path.setAttribute("fill", isActive ? "currentColor" : "none");
        svg.appendChild(path);
        return svg;
      }

      function switchTab(tab) {
        appState.activeTab = tab;
        document.querySelectorAll(".tab-btn").forEach((btn) => {
          const active = btn.dataset.tab === tab;
          btn.classList.toggle("active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        });
        el("tabData").hidden = tab !== "data";
        el("tabProfile").hidden = tab !== "profile";
        el("tabCharts").hidden = tab !== "charts";
        closeFilterPopover();
        if (tab === "charts") {
          if (!appState.chartInitialized) {
            initChartDefaults();
          }
          requestChartData();
        }
      }

      document.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
      });

      function requestPage(pageOverride) {
        if (typeof pageOverride === "number") {
          appState.page = pageOverride;
        }
        vscode.postMessage({
          type: "requestPage",
          page: appState.page,
          pageSize: appState.pageSize,
          search: appState.search,
          filters: serializeFilters(),
          sortCol: appState.sortCol,
          sortDir: appState.sortDir,
        });
        if (appState.activeTab === "charts") {
          requestChartData();
        }
      }

      function requestDistinct(colIdx) {
        appState.distinctReqCounter += 1;
        filterPopoverList.textContent = "";
        const loading = document.createElement("div");
        loading.className = "filter-popover-empty";
        loading.textContent = "Loading distinct values...";
        filterPopoverList.appendChild(loading);
        filterPopoverNote.hidden = true;

        vscode.postMessage({
          type: "requestDistinct",
          requestId: appState.distinctReqCounter,
          col: colIdx,
          search: appState.popoverSearch,
        });
      }

      function updateChartControlVisibility() {
        const type = chartTypeSelect.value;
        const isHist = type === "histogram";
        const isScatter = type === "scatter";
        chartYWrap.hidden = isHist;
        chartAggWrap.hidden = isHist || isScatter;
        chartBinsWrap.hidden = !isHist;

        const profiles = appState.analysis?.profiles || [];
        const xIdx = Number(chartXSelect.value);
        const xProf = profiles[xIdx];
        chartBucketWrap.hidden = !(xProf && xProf.type === "date" && (type === "line" || type === "bar"));
      }

      function populateChartSelects() {
        const profiles = appState.analysis?.profiles || [];
        const prevX = chartXSelect.value;
        const prevY = chartYSelect.value;
        chartXSelect.textContent = "";
        chartYSelect.textContent = "";

        profiles.forEach((p, idx) => {
          const optX = document.createElement("option");
          optX.value = String(idx);
          optX.textContent = (p.name || "Column " + (idx + 1)) + " (" + typeShortLabel(p.type) + ")";
          chartXSelect.appendChild(optX);

          const optY = document.createElement("option");
          optY.value = String(idx);
          optY.textContent = (p.name || "Column " + (idx + 1)) + " (" + typeShortLabel(p.type) + ")";
          chartYSelect.appendChild(optY);
        });

        if (prevX && Number(prevX) < profiles.length) chartXSelect.value = prevX;
        if (prevY && Number(prevY) < profiles.length) chartYSelect.value = prevY;
      }

      function initChartDefaults() {
        const profiles = appState.analysis?.profiles || [];
        if (profiles.length === 0) return;
        populateChartSelects();

        const dateIdx = profiles.findIndex((p) => p.type === "date");
        const numIndices = profiles
          .map((p, i) => (p.type === "number" ? i : -1))
          .filter((i) => i >= 0);
        const catIdx = profiles.findIndex((p) => p.type === "string" && p.uniqueCount <= 40);

        if (dateIdx >= 0 && numIndices.length > 0) {
          chartTypeSelect.value = "line";
          chartXSelect.value = String(dateIdx);
          chartYSelect.value = String(numIndices[0]);
          chartAggSelect.value = "sum";
        } else if (catIdx >= 0 && numIndices.length > 0) {
          chartTypeSelect.value = "bar";
          chartXSelect.value = String(catIdx);
          chartYSelect.value = String(numIndices[0]);
          chartAggSelect.value = "sum";
        } else if (numIndices.length > 0) {
          chartTypeSelect.value = "histogram";
          chartXSelect.value = String(numIndices[0]);
        }

        updateChartControlVisibility();
        appState.chartInitialized = true;
      }

      function requestChartData() {
        if (!appState.analysis || appState.analysis.colCount === 0) return;
        updateChartControlVisibility();
        vscode.postMessage({
          type: "requestChart",
          chartType: chartTypeSelect.value,
          xCol: Number(chartXSelect.value) || 0,
          yCol: Number(chartYSelect.value) || 0,
          agg: chartAggSelect.value,
          timeBucket: chartBucketSelect.value,
          bins: Number(chartBinsSelect.value) || 20,
        });
      }

      function updateResetFiltersBtn() {
        const count = appState.columnFilters.size;
        resetFiltersBtn.hidden = count === 0;
        if (count > 0) {
          resetFiltersBtn.textContent = count === 1 ? "Reset filter (1)" : "Reset filters (" + count + ")";
        }
      }

      function renderAnalysis(data) {
        appState.analysis = data;
        errorBanner.hidden = true;
        kpiRows.textContent = data.totalRows.toLocaleString();
        kpiCols.textContent = String(data.colCount);
        kpiSize.textContent = formatBytes(data.fileSizeBytes);
        const missPct = data.totalCells > 0 ? ((data.totalNullCells / data.totalCells) * 100).toFixed(2) : "0.00";
        kpiMissing.textContent = data.totalNullCells.toLocaleString() + " (" + missPct + "%)";
        kpiTime.textContent = data.parseMs.toFixed(1) + " ms";

        // Ambiguous date intimation banner
        const ambCols = data.ambiguousDateColumns || [];
        if (ambCols.length > 0) {
          const names = ambCols
            .map((idx) => data.profiles[idx]?.name || "Column " + (idx + 1))
            .join(", ");
          const curLabel = data.dateOrder === "mdy" ? "MM/DD/YYYY" : "DD/MM/YYYY";
          const altLabel = data.dateOrder === "mdy" ? "DD/MM/YYYY" : "MM/DD/YYYY";
          dateAmbiguityText.textContent =
            "Date format could be both " + curLabel + " and " + altLabel + " in [" + names + "]. Currently using " + curLabel + ":";
          bannerDateOrderSelect.value = data.dateOrder;
          dateAmbiguityBanner.hidden = false;
        } else {
          dateAmbiguityBanner.hidden = true;
        }

        renderProfile();
        populateChartSelects();
        if (!appState.chartInitialized) {
          initChartDefaults();
        }
      }

      function renderProfile() {
        const data = appState.analysis;
        profileContainer.textContent = "";
        if (!data || !data.profiles || data.profiles.length === 0) {
          const empty = document.createElement("div");
          empty.className = "empty-state";
          empty.textContent = "No columns to profile.";
          profileContainer.appendChild(empty);
          return;
        }

        const table = document.createElement("table");
        table.className = "profile-table";
        const thead = document.createElement("thead");
        const hr = document.createElement("tr");
        ["#", "Column", "Type", "Null / Empty", "Summary & Statistics", "Action"].forEach((lbl) => {
          const th = document.createElement("th");
          if (lbl === "#") th.className = "row-num";
          th.textContent = lbl;
          hr.appendChild(th);
        });
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        data.profiles.forEach((p, idx) => {
          const tr = document.createElement("tr");

          const numTd = document.createElement("td");
          numTd.className = "row-num";
          numTd.textContent = String(idx + 1);
          tr.appendChild(numTd);

          const nameTd = document.createElement("td");
          const strong = document.createElement("strong");
          strong.textContent = p.name || "Column " + (idx + 1);
          nameTd.appendChild(strong);
          tr.appendChild(nameTd);

          const typeTd = document.createElement("td");
          const badge = document.createElement("span");
          badge.className = "type-badge " + p.type;
          badge.textContent = p.type;
          typeTd.appendChild(badge);
          if (p.confidence < 100 && p.type !== "empty" && p.type !== "string") {
            const conf = document.createElement("span");
            conf.className = "kpi-label";
            conf.textContent = " " + p.confidence + "%";
            typeTd.appendChild(conf);
          }
          tr.appendChild(typeTd);

          const nullTd = document.createElement("td");
          const wrap = document.createElement("div");
          wrap.className = "null-bar-wrap";
          const txt = document.createElement("span");
          txt.textContent = p.nullCount.toLocaleString() + " (" + p.nullPercent + "%)";
          const bar = document.createElement("div");
          bar.className = "null-bar";
          const fill = document.createElement("div");
          fill.className = "null-bar-fill";
          fill.style.width = Math.min(100, Math.max(0, p.nullPercent)) + "%";
          bar.appendChild(fill);
          wrap.appendChild(txt);
          wrap.appendChild(bar);
          nullTd.appendChild(wrap);
          tr.appendChild(nullTd);

          const statsTd = document.createElement("td");
          statsTd.className = "stats-cell";
          const row1 = document.createElement("div");
          row1.className = "stats-row";

          const addChip = (label, val) => {
            const chip = document.createElement("span");
            chip.className = "stat-chip";
            const k = document.createElement("span");
            k.className = "kpi-label";
            k.textContent = label + ":";
            const v = document.createElement("strong");
            v.textContent = val;
            chip.appendChild(k);
            chip.appendChild(v);
            row1.appendChild(chip);
          };

          if (p.type === "number" || (p.type === "mixed" && p.min !== undefined)) {
            addChip("Min", ChartRenderer.formatCompact(p.min));
            addChip("Max", ChartRenderer.formatCompact(p.max));
            addChip("Mean", ChartRenderer.formatCompact(p.mean));
            if (p.stdDev !== undefined) addChip("StdDev", ChartRenderer.formatCompact(p.stdDev));
            addChip("Unique", p.uniqueCount.toLocaleString() + (p.isUniqueApprox ? "~" : ""));
          }

          if (p.type === "date" || (p.type === "mixed" && p.dateFormat)) {
            addChip("Format", p.dateFormat);
            if (p.dateAmbiguous && p.dateAltFormat) {
              const amb = document.createElement("span");
              amb.className = "ambiguity-tag";
              amb.textContent = "Could also be " + p.dateAltFormat;
              row1.appendChild(amb);
            }
            if (p.dateMin && p.dateMax) {
              addChip("Range", p.dateMin + " → " + p.dateMax);
            }
            addChip("Unique", p.uniqueCount.toLocaleString() + (p.isUniqueApprox ? "~" : ""));
          }

          if (p.type === "string") {
            addChip("Unique", p.uniqueCount.toLocaleString() + (p.isUniqueApprox ? " (est.)" : ""));
            if (p.topValues && p.topValues.length > 0) {
              const topStr = p.topValues
                .map((tv) => (tv.value.length > 18 ? tv.value.slice(0, 17) + "…" : tv.value) + " (" + tv.count + ")")
                .join(", ");
              addChip("Top", topStr);
            }
          }

          if (p.type === "boolean") {
            addChip("True", String(p.trueCount || 0));
            addChip("False", String(p.falseCount || 0));
          }

          if (p.type === "empty") {
            const msg = document.createElement("span");
            msg.className = "kpi-label";
            msg.textContent = "All values are null or empty.";
            row1.appendChild(msg);
          }

          statsTd.appendChild(row1);

          if (Array.isArray(p.miniHist) && p.miniHist.length > 0) {
            const c = document.createElement("canvas");
            c.className = "mini-hist";
            statsTd.appendChild(c);
            requestAnimationFrame(() => ChartRenderer.drawMiniHistogram(c, p.miniHist));
          }

          tr.appendChild(statsTd);

          const actionTd = document.createElement("td");
          if (p.type === "number" || p.type === "date" || p.type === "string") {
            const chartBtn = document.createElement("button");
            chartBtn.type = "button";
            chartBtn.className = "btn";
            chartBtn.textContent = "Chart →";
            chartBtn.addEventListener("click", () => {
              populateChartSelects();
              if (p.type === "number") {
                const dateIdx = data.profiles.findIndex((x) => x.type === "date");
                if (dateIdx >= 0) {
                  chartTypeSelect.value = "line";
                  chartXSelect.value = String(dateIdx);
                  chartYSelect.value = String(idx);
                } else {
                  chartTypeSelect.value = "histogram";
                  chartXSelect.value = String(idx);
                }
              } else if (p.type === "date") {
                const numIdx = data.profiles.findIndex((x) => x.type === "number");
                chartTypeSelect.value = "line";
                chartXSelect.value = String(idx);
                if (numIdx >= 0) chartYSelect.value = String(numIdx);
              } else {
                const numIdx = data.profiles.findIndex((x) => x.type === "number");
                chartTypeSelect.value = "bar";
                chartXSelect.value = String(idx);
                if (numIdx >= 0) chartYSelect.value = String(numIdx);
              }
              appState.chartInitialized = true;
              switchTab("charts");
            });
            actionTd.appendChild(chartBtn);
          }
          tr.appendChild(actionTd);

          tbody.appendChild(tr);
        });

        table.appendChild(tbody);
        profileContainer.appendChild(table);
      }

      function renderPage(data) {
        appState.pageData = data;
        appState.page = data.page;
        updateResetFiltersBtn();
        tableContainer.textContent = "";

        const headers = data.headers || [];
        const rows = data.rows || [];
        const profiles = appState.analysis?.profiles || [];

        const startRow = data.totalFiltered === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
        const endRow = Math.min(data.totalFiltered, data.page * data.pageSize);
        pageSummary.textContent =
          data.totalFiltered !== data.totalRows
            ? "Showing " + startRow.toLocaleString() + "–" + endRow.toLocaleString() + " of " + data.totalFiltered.toLocaleString() + " filtered (" + data.totalRows.toLocaleString() + " total)"
            : "Showing " + startRow.toLocaleString() + "–" + endRow.toLocaleString() + " of " + data.totalRows.toLocaleString() + " rows";
        queryTimeBadge.textContent = "(" + data.queryMs.toFixed(1) + " ms)";
        pageIndicator.textContent = "Page " + data.page + " / " + data.totalPages;
        firstPageBtn.disabled = data.page <= 1;
        prevPageBtn.disabled = data.page <= 1;
        nextPageBtn.disabled = data.page >= data.totalPages;
        lastPageBtn.disabled = data.page >= data.totalPages;

        if (data.colCount === 0) {
          const empty = document.createElement("div");
          empty.className = "empty-state";
          empty.textContent = "This CSV file is empty.";
          tableContainer.appendChild(empty);
          return;
        }

        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");

        const idxTh = document.createElement("th");
        idxTh.className = "row-num";
        idxTh.textContent = "#";
        headerRow.appendChild(idxTh);

        headers.forEach((h, colIdx) => {
          const th = document.createElement("th");
          const isFilterActive = appState.columnFilters.has(colIdx);
          th.className = isFilterActive ? "sortable filter-active" : "sortable";

          const inner = document.createElement("div");
          inner.className = "th-inner";

          const labelSpan = document.createElement("span");
          labelSpan.className = "th-label";

          const nameSpan = document.createElement("span");
          const colDisplayName = h === "" ? "Column " + (colIdx + 1) : h;
          nameSpan.textContent = colDisplayName;
          labelSpan.appendChild(nameSpan);

          const prof = profiles[colIdx];
          if (prof) {
            const tb = document.createElement("span");
            tb.className = "type-badge " + prof.type;
            tb.textContent = typeShortLabel(prof.type);
            tb.title = prof.type + (prof.dateFormat ? " (" + prof.dateFormat + ")" : "");
            labelSpan.appendChild(tb);
          }

          if (appState.sortCol === colIdx) {
            const ind = document.createElement("span");
            ind.className = "sort-indicator";
            ind.textContent = appState.sortDir === "asc" ? "▲" : "▼";
            labelSpan.appendChild(ind);
          }

          const filterBtn = document.createElement("button");
          filterBtn.type = "button";
          filterBtn.className = isFilterActive ? "filter-btn active" : "filter-btn";
          filterBtn.dataset.colIdx = String(colIdx);
          filterBtn.title = isFilterActive
            ? "Filter active (" + appState.columnFilters.get(colIdx).size + " selected)"
            : "Filter " + colDisplayName;
          filterBtn.appendChild(createFilterIconSvg(isFilterActive));
          filterBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openColumnFilter(colIdx, filterBtn, colDisplayName);
          });
          if (appState.openFilterCol === colIdx) {
            appState.openFilterAnchor = filterBtn;
          }

          inner.appendChild(labelSpan);
          inner.appendChild(filterBtn);
          th.appendChild(inner);

          th.addEventListener("click", () => {
            if (appState.sortCol === colIdx) {
              appState.sortDir = appState.sortDir === "asc" ? "desc" : "asc";
            } else {
              appState.sortCol = colIdx;
              appState.sortDir = "asc";
            }
            requestPage(1);
          });

          headerRow.appendChild(th);
        });

        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        if (rows.length === 0) {
          const tr = document.createElement("tr");
          const td = document.createElement("td");
          td.colSpan = data.colCount + 1;
          td.className = "empty-state";
          td.textContent = "No matching rows found.";
          tr.appendChild(td);
          tbody.appendChild(tr);
        } else {
          rows.forEach((row, rIdx) => {
            const tr = document.createElement("tr");
            const numTd = document.createElement("td");
            numTd.className = "row-num";
            numTd.textContent = String(startRow + rIdx);
            tr.appendChild(numTd);

            for (let c = 0; c < data.colCount; c += 1) {
              const td = document.createElement("td");
              td.textContent = row[c] ?? "";
              tr.appendChild(td);
            }
            tbody.appendChild(tr);
          });
        }

        table.appendChild(tbody);
        tableContainer.appendChild(table);
      }

      function closeFilterPopover() {
        appState.openFilterCol = -1;
        appState.openFilterAnchor = null;
        appState.popoverSearch = "";
        filterPopoverSearch.value = "";
        filterPopover.hidden = true;
      }

      function positionPopover(anchorEl) {
        if (!anchorEl) return;
        const rect = anchorEl.getBoundingClientRect();
        const w = filterPopover.offsetWidth || 260;
        const h = filterPopover.offsetHeight || 280;
        const margin = 8;
        let left = rect.right - w;
        if (left < margin) left = margin;
        if (left + w > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - w - margin);
        let top = rect.bottom + 4;
        if (top + h > window.innerHeight - margin) {
          const above = rect.top - h - 4;
          top = above >= margin ? above : Math.max(margin, window.innerHeight - h - margin);
        }
        filterPopover.style.left = left + "px";
        filterPopover.style.top = top + "px";
      }

      function openColumnFilter(colIdx, btn, colName) {
        if (appState.openFilterCol === colIdx && !filterPopover.hidden) {
          closeFilterPopover();
          return;
        }
        appState.openFilterCol = colIdx;
        appState.openFilterAnchor = btn;
        appState.popoverSearch = "";
        filterPopoverSearch.value = "";
        filterPopoverTitle.textContent = "Filter: " + colName;
        filterResetBtn.disabled = !appState.columnFilters.has(colIdx);
        filterPopover.hidden = false;
        positionPopover(btn);
        requestDistinct(colIdx);
        filterPopoverSearch.focus();
      }

      function renderDistinctList(data) {
        appState.distinctData = data;
        const colIdx = appState.openFilterCol;
        if (colIdx < 0 || data.col !== colIdx) return;

        const items = data.values || [];
        const activeSet = appState.columnFilters.get(colIdx);
        const hasFilter = Boolean(activeSet);
        filterResetBtn.disabled = !hasFilter;

        filterPopoverList.textContent = "";
        if (items.length === 0) {
          const empty = document.createElement("div");
          empty.className = "filter-popover-empty";
          empty.textContent = "No matching values.";
          filterPopoverList.appendChild(empty);
        } else {
          items.forEach((item) => {
            const label = document.createElement("label");
            label.className = "filter-option";

            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = hasFilter ? activeSet.has(item.value) : true;
            cb.addEventListener("change", () => {
              let nextSet = appState.columnFilters.get(colIdx);
              if (!nextSet) {
                nextSet = new Set(items.map((x) => x.value));
                appState.columnFilters.set(colIdx, nextSet);
              }
              if (cb.checked) {
                nextSet.add(item.value);
              } else {
                nextSet.delete(item.value);
              }
              if (!data.truncated && appState.popoverSearch === "" && nextSet.size === items.length) {
                appState.columnFilters.delete(colIdx);
              }
              filterResetBtn.disabled = !appState.columnFilters.has(colIdx);
              requestPage(1);
            });

            const span = document.createElement("span");
            span.className = "filter-option-label";
            if (item.value === "") {
              span.textContent = "(Empty)";
              span.classList.add("empty-value");
            } else {
              span.textContent = item.value;
              span.title = item.value;
            }

            const cnt = document.createElement("span");
            cnt.className = "filter-option-count";
            cnt.textContent = item.count.toLocaleString();

            label.appendChild(cb);
            label.appendChild(span);
            label.appendChild(cnt);
            filterPopoverList.appendChild(label);
          });
        }

        if (data.truncated) {
          filterPopoverNote.hidden = false;
          filterPopoverNote.textContent = "Showing top " + items.length + " of " + data.totalUnique.toLocaleString() + "+ unique values. Use search to narrow down.";
        } else {
          filterPopoverNote.hidden = true;
        }
        positionPopover(appState.openFilterAnchor);
      }

      function renderChart(hoverPos) {
        const result = ChartRenderer.drawMainChart(mainChartCanvas, appState.chartData, hoverPos);
        if (result && result.hovered && hoverPos) {
          chartTooltip.textContent = result.hovered.title + "\\n" + result.hovered.detail;
          chartTooltip.style.whiteSpace = "pre";
          chartTooltip.hidden = false;
          let lx = hoverPos.clientX + 12;
          let ly = hoverPos.clientY - 40;
          if (lx + 200 > window.innerWidth) lx = hoverPos.clientX - 180;
          if (ly < 8) ly = hoverPos.clientY + 14;
          chartTooltip.style.left = lx + "px";
          chartTooltip.style.top = ly + "px";
        } else {
          chartTooltip.hidden = true;
        }
      }

      // Wire events
      let searchTimer;
      searchInput.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          appState.search = searchInput.value || "";
          requestPage(1);
        }, 180);
      });

      const sendOptions = (opts) => {
        vscode.postMessage({ type: "changeOptions", ...opts });
      };

      headerToggle.addEventListener("change", () => {
        appState.columnFilters.clear();
        appState.sortCol = -1;
        closeFilterPopover();
        sendOptions({ hasHeader: headerToggle.checked });
      });

      nullTokensToggle.addEventListener("change", () => {
        sendOptions({ treatNullTokens: nullTokensToggle.checked });
      });

      dateOrderSelect.addEventListener("change", () => {
        bannerDateOrderSelect.value = dateOrderSelect.value;
        sendOptions({ dateOrder: dateOrderSelect.value });
      });

      bannerDateOrderSelect.addEventListener("change", () => {
        dateOrderSelect.value = bannerDateOrderSelect.value;
        sendOptions({ dateOrder: bannerDateOrderSelect.value });
      });

      delimiterSelect.addEventListener("change", () => {
        appState.columnFilters.clear();
        appState.sortCol = -1;
        closeFilterPopover();
        sendOptions({ delimiter: delimiterSelect.value });
      });

      resetFiltersBtn.addEventListener("click", () => {
        appState.columnFilters.clear();
        closeFilterPopover();
        requestPage(1);
      });

      refreshBtn.addEventListener("click", () => {
        dirtyBanner.hidden = true;
        vscode.postMessage({ type: "refresh" });
      });

      pageSizeSelect.addEventListener("change", () => {
        appState.pageSize = Number(pageSizeSelect.value) || 200;
        requestPage(1);
      });

      firstPageBtn.addEventListener("click", () => requestPage(1));
      prevPageBtn.addEventListener("click", () => requestPage(Math.max(1, appState.page - 1)));
      nextPageBtn.addEventListener("click", () => requestPage(appState.page + 1));
      lastPageBtn.addEventListener("click", () => {
        if (appState.pageData) requestPage(appState.pageData.totalPages);
      });

      // Popover events
      filterPopover.addEventListener("click", (e) => e.stopPropagation());
      filterPopoverClose.addEventListener("click", closeFilterPopover);

      let popSearchTimer;
      filterPopoverSearch.addEventListener("input", () => {
        clearTimeout(popSearchTimer);
        popSearchTimer = setTimeout(() => {
          appState.popoverSearch = filterPopoverSearch.value || "";
          if (appState.openFilterCol >= 0) requestDistinct(appState.openFilterCol);
        }, 160);
      });

      filterSelectAllBtn.addEventListener("click", () => {
        const colIdx = appState.openFilterCol;
        if (colIdx < 0) return;
        if (!appState.popoverSearch) {
          appState.columnFilters.delete(colIdx);
        } else if (appState.distinctData) {
          let nextSet = appState.columnFilters.get(colIdx) || new Set();
          (appState.distinctData.values || []).forEach((x) => nextSet.add(x.value));
          appState.columnFilters.set(colIdx, nextSet);
        }
        renderDistinctList(appState.distinctData || { col: colIdx, values: [], totalUnique: 0, truncated: false });
        requestPage(1);
      });

      filterClearBtn.addEventListener("click", () => {
        const colIdx = appState.openFilterCol;
        if (colIdx < 0) return;
        if (!appState.popoverSearch) {
          appState.columnFilters.set(colIdx, new Set());
        } else if (appState.distinctData) {
          let nextSet = appState.columnFilters.get(colIdx) || new Set((appState.distinctData.values || []).map((x) => x.value));
          (appState.distinctData.values || []).forEach((x) => nextSet.delete(x.value));
          appState.columnFilters.set(colIdx, nextSet);
        }
        renderDistinctList(appState.distinctData || { col: colIdx, values: [], totalUnique: 0, truncated: false });
        requestPage(1);
      });

      filterResetBtn.addEventListener("click", () => {
        const colIdx = appState.openFilterCol;
        if (colIdx < 0) return;
        appState.columnFilters.delete(colIdx);
        closeFilterPopover();
        requestPage(1);
      });

      document.addEventListener("click", (e) => {
        if (filterPopover.hidden) return;
        if (filterPopover.contains(e.target) || (appState.openFilterAnchor && appState.openFilterAnchor.contains(e.target))) {
          return;
        }
        closeFilterPopover();
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !filterPopover.hidden) closeFilterPopover();
      });

      // Chart events
      [chartTypeSelect, chartXSelect, chartYSelect, chartAggSelect, chartBucketSelect, chartBinsSelect].forEach((sel) => {
        sel.addEventListener("change", () => requestChartData());
      });

      mainChartCanvas.addEventListener("mousemove", (e) => {
        const rect = mainChartCanvas.getBoundingClientRect();
        renderChart({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          clientX: e.clientX,
          clientY: e.clientY,
        });
      });

      mainChartCanvas.addEventListener("mouseleave", () => {
        chartTooltip.hidden = true;
        renderChart(null);
      });

      saveChartBtn.addEventListener("click", () => {
        const dataUrl = mainChartCanvas.toDataURL("image/png");
        vscode.postMessage({
          type: "saveChartPng",
          dataUrl,
          fileName: "csv-chart.png",
        });
      });

      window.addEventListener("resize", () => {
        if (appState.activeTab === "charts" && appState.chartData) {
          renderChart(null);
        }
        if (!filterPopover.hidden) {
          positionPopover(appState.openFilterAnchor);
        }
      });

      // Host IPC listener
      window.addEventListener("message", (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object") return;

        switch (msg.type) {
          case "busy":
            engineBadge.textContent = msg.busy ? "Analyzing..." : "Rust Engine";
            break;
          case "dirtyNotice":
            dirtyBanner.hidden = !msg.isDirty;
            break;
          case "error":
            errorBanner.textContent = "Error (" + msg.channel + "): " + msg.message;
            errorBanner.hidden = false;
            engineBadge.textContent = "Rust Engine";
            break;
          case "analysisResult":
            if (msg.prefs) {
              headerToggle.checked = msg.prefs.hasHeader;
              nullTokensToggle.checked = msg.prefs.treatNullTokens;
              dateOrderSelect.value = msg.prefs.dateOrder;
              delimiterSelect.value = msg.prefs.delimiterOption;
            }
            dirtyBanner.hidden = !(msg.isLarge && msg.isDirty);
            renderAnalysis(msg.data);
            break;
          case "pageResult":
            renderPage(msg.data);
            break;
          case "distinctResult":
            if (msg.requestId === appState.distinctReqCounter) {
              renderDistinctList(msg.data);
            }
            break;
          case "chartResult":
            appState.chartData = msg.data;
            chartQueryTime.textContent = "Computed in " + msg.data.queryMs.toFixed(1) + " ms by Rust";
            if (msg.data.chartType === "histogram") {
              chartNote.textContent = msg.data.totalValues.toLocaleString() + " numeric values binned into " + (msg.data.bins?.length || 0) + " intervals.";
            } else if (msg.data.chartType === "scatter") {
              chartNote.textContent = msg.data.sampled
                ? "Showing 1,000 sampled points out of " + msg.data.totalPairs.toLocaleString() + " pairs."
                : "Showing all " + msg.data.totalPairs.toLocaleString() + " numeric pairs.";
            } else {
              const bucketInfo = msg.data.xIsDate ? " · Bucket: " + msg.data.timeBucket : "";
              const truncInfo = msg.data.truncated ? " (downsampled)" : "";
              chartNote.textContent = (msg.data.points?.length || 0) + " data points" + bucketInfo + truncInfo;
            }
            renderChart(null);
            break;
          default:
            break;
        }
      });

      vscode.postMessage({ type: "ready" });
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  escapeHtml,
  safeJsonForScript,
  createNonce,
  getWebviewHtml,
};
