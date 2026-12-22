"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");
const { normalizeDelimiterOption } = require("./src/csvParser");
const { createSessionRunner } = require("./src/rustEngine");
const { getWebviewHtml } = require("./src/webviewContent");

const COMMAND_ID = "simpleCsvPreview.openPreview";
const VIEW_TYPE = "simpleCsvPreview.tableEditor";
const UPDATE_DEBOUNCE_MS = 200;
const LIVE_EDIT_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Normalize date order preference ("dmy" | "mdy").
 * @param {string | undefined} value
 * @returns {"dmy" | "mdy"}
 */
function normalizeDateOrder(value) {
  return value === "mdy" ? "mdy" : "dmy";
}

/**
 * Find an already-open TextDocument for a URI without ever forcing VS Code
 * to load a large file from disk into memory.
 * @param {vscode.Uri} uri
 * @returns {vscode.TextDocument | undefined}
 */
function findOpenDocument(uri) {
  const key = uri.toString();
  return vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === key);
}

/**
 * Resolve file path for the Rust engine directly from a Uri.
 * Only writes a temp file for small (< 2 MB) already-open dirty/untitled buffers.
 * Never calls vscode.workspace.openTextDocument() so multi-GB files use 0 bytes in VS Code RAM.
 * @param {vscode.Uri} targetUri
 */
function createFileResolver(targetUri) {
  let tempFilePath = null;

  const getFileSize = () => {
    try {
      if (targetUri.scheme === "file" && fs.existsSync(targetUri.fsPath)) {
        return fs.statSync(targetUri.fsPath).size;
      }
    } catch {
      // Fallback below
    }
    const openDoc = findOpenDocument(targetUri);
    return openDoc ? Buffer.byteLength(openDoc.getText(), "utf8") : 0;
  };

  const isDirty = () => Boolean(findOpenDocument(targetUri)?.isDirty);

  return {
    getFileSize,
    isDirty,
    async resolve(forceFromBuffer = false) {
      const onDisk = targetUri.scheme === "file" && fs.existsSync(targetUri.fsPath);
      const openDoc = findOpenDocument(targetUri);

      if (onDisk && (!openDoc || !openDoc.isDirty) && !forceFromBuffer) {
        return targetUri.fsPath;
      }

      const size = onDisk ? getFileSize() : 0;
      if (onDisk && size >= LIVE_EDIT_MAX_BYTES) {
        return targetUri.fsPath;
      }

      if (openDoc && (openDoc.isDirty || !onDisk || forceFromBuffer)) {
        if (!tempFilePath) {
          const id = crypto.randomBytes(6).toString("hex");
          tempFilePath = path.join(os.tmpdir(), `simple-csv-preview-${id}.csv`);
        }
        await fs.promises.writeFile(tempFilePath, openDoc.getText(), "utf8");
        return tempFilePath;
      }

      return targetUri.fsPath;
    },
    dispose() {
      if (tempFilePath) {
        fs.unlink(tempFilePath, () => {});
        tempFilePath = null;
      }
    },
  };
}

/**
 * Wire Rust engine IPC, zero-RAM Uri streaming, smart refresh, PNG export, and cleanup.
 * @param {vscode.WebviewPanel} panel
 * @param {vscode.Uri} targetUri
 * @param {() => void} [onDisposeCallback]
 */
function attachPreviewLifecycle(panel, targetUri, onDisposeCallback) {
  const runner = createSessionRunner();
  const fileResolver = createFileResolver(targetUri);
  const fileName = path.basename(targetUri.fsPath || targetUri.path || "untitled.csv");

  const state = {
    delimiterOption: "auto",
    hasHeader: true,
    dateOrder: "dmy",
    treatNullTokens: true,
    page: 1,
    pageSize: 200,
    search: "",
    filters: {},
    sortCol: -1,
    sortDir: "asc",
    lastChartRequest: null,
  };

  const post = (msg) => {
    try {
      panel.webview.postMessage(msg);
    } catch {
      // Panel may have been disposed
    }
  };

  const handleError = (channel, err) => {
    if (err && err.aborted) {
      return;
    }
    post({
      type: "error",
      channel,
      message: err?.message || String(err),
    });
  };

  const runAnalyzeAndPage = async (options = {}) => {
    const {
      resetPage = false,
      refreshChart = true,
      forceFromBuffer = false,
    } = options;
    if (resetPage) {
      state.page = 1;
    }
    try {
      const filePath = await fileResolver.resolve(forceFromBuffer);
      const isLarge = fileResolver.getFileSize() >= LIVE_EDIT_MAX_BYTES;
      post({ type: "busy", busy: true, isLarge });

      const [analysis, pageData] = await Promise.all([
        runner.run("analyze", {
          cmd: "analyze",
          file: filePath,
          delimiter: state.delimiterOption,
          hasHeader: state.hasHeader,
          dateOrder: state.dateOrder,
          treatNullTokens: state.treatNullTokens,
        }),
        runner.run("page", {
          cmd: "page",
          file: filePath,
          delimiter: state.delimiterOption,
          hasHeader: state.hasHeader,
          page: state.page,
          pageSize: state.pageSize,
          search: state.search,
          filters: state.filters,
          sortCol: state.sortCol,
          sortDir: state.sortDir,
        }),
      ]);

      state.page = pageData.page;
      post({
        type: "analysisResult",
        data: analysis,
        fileName,
        isDirty: fileResolver.isDirty(),
        isLarge,
        prefs: {
          delimiterOption: state.delimiterOption,
          hasHeader: state.hasHeader,
          dateOrder: state.dateOrder,
          treatNullTokens: state.treatNullTokens,
        },
      });
      post({ type: "pageResult", data: pageData });

      if (refreshChart && state.lastChartRequest) {
        runChart(state.lastChartRequest);
      }
    } catch (err) {
      handleError("analyze", err);
    } finally {
      post({ type: "busy", busy: false });
    }
  };

  const runPage = async (reqOverrides = {}) => {
    if (typeof reqOverrides.page === "number") state.page = reqOverrides.page;
    if (typeof reqOverrides.pageSize === "number") state.pageSize = reqOverrides.pageSize;
    if (typeof reqOverrides.search === "string") state.search = reqOverrides.search;
    if (reqOverrides.filters && typeof reqOverrides.filters === "object") {
      state.filters = reqOverrides.filters;
    }
    if (typeof reqOverrides.sortCol === "number") state.sortCol = reqOverrides.sortCol;
    if (reqOverrides.sortDir === "asc" || reqOverrides.sortDir === "desc") {
      state.sortDir = reqOverrides.sortDir;
    }

    try {
      const filePath = await fileResolver.resolve(false);
      const data = await runner.run("page", {
        cmd: "page",
        file: filePath,
        delimiter: state.delimiterOption,
        hasHeader: state.hasHeader,
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        filters: state.filters,
        sortCol: state.sortCol,
        sortDir: state.sortDir,
      });
      state.page = data.page;
      post({ type: "pageResult", data });
    } catch (err) {
      handleError("page", err);
    }
  };

  const runDistinct = async (msg) => {
    try {
      const filePath = await fileResolver.resolve(false);
      const data = await runner.run("distinct", {
        cmd: "distinct",
        file: filePath,
        delimiter: state.delimiterOption,
        hasHeader: state.hasHeader,
        col: msg.col,
        search: msg.search || "",
        limit: 500,
      });
      post({
        type: "distinctResult",
        requestId: msg.requestId,
        data,
      });
    } catch (err) {
      handleError("distinct", err);
    }
  };

  const runChart = async (msg) => {
    state.lastChartRequest = {
      chartType: msg.chartType || "histogram",
      xCol: Number.isInteger(msg.xCol) ? msg.xCol : 0,
      yCol: Number.isInteger(msg.yCol) ? msg.yCol : 0,
      agg: msg.agg || "sum",
      timeBucket: msg.timeBucket || "auto",
      bins: msg.bins || 20,
    };

    try {
      const filePath = await fileResolver.resolve(false);
      const data = await runner.run("chart", {
        cmd: "chart",
        file: filePath,
        delimiter: state.delimiterOption,
        hasHeader: state.hasHeader,
        dateOrder: state.dateOrder,
        treatNullTokens: state.treatNullTokens,
        search: state.search,
        filters: state.filters,
        ...state.lastChartRequest,
      });
      post({ type: "chartResult", data });
    } catch (err) {
      handleError("chart", err);
    }
  };

  const saveChartPng = async (dataUrl, suggestedName) => {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/png;base64,")) {
      return;
    }
    const baseName = (suggestedName || "csv-chart.png").replace(/[^a-zA-Z0-9._-]/g, "_");
    const defaultDir =
      targetUri.scheme === "file" ? path.dirname(targetUri.fsPath) : os.homedir();
    const targetSaveUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(defaultDir, baseName)),
      filters: { "PNG Image": ["png"] },
    });
    if (!targetSaveUri) {
      return;
    }
    const base64 = dataUrl.slice("data:image/png;base64,".length);
    await fs.promises.writeFile(targetSaveUri.fsPath, Buffer.from(base64, "base64"));
    vscode.window.showInformationMessage(`Chart saved to ${path.basename(targetSaveUri.fsPath)}`);
  };

  // Set static Webview shell once (zero CSV payload embedded in HTML!)
  panel.webview.html = getWebviewHtml({ fileName });

  // Live refresh only for already-open small (< 2 MB) documents; save-only for large files
  let editTimer;
  const changeSub = vscode.workspace.onDidChangeTextDocument((event) => {
    if (event.document.uri.toString() !== targetUri.toString()) {
      return;
    }
    if (fileResolver.getFileSize() >= LIVE_EDIT_MAX_BYTES) {
      post({ type: "dirtyNotice", isDirty: true, isLarge: true });
      return;
    }
    clearTimeout(editTimer);
    editTimer = setTimeout(() => {
      runAnalyzeAndPage({ resetPage: false, refreshChart: true, forceFromBuffer: true });
    }, UPDATE_DEBOUNCE_MS);
  });

  const saveSub = vscode.workspace.onDidSaveTextDocument((savedDoc) => {
    if (savedDoc.uri.toString() === targetUri.toString()) {
      clearTimeout(editTimer);
      runAnalyzeAndPage({ resetPage: false, refreshChart: true, forceFromBuffer: false });
    }
  });

  const msgSub = panel.webview.onDidReceiveMessage((msg) => {
    if (!msg || typeof msg !== "object") {
      return;
    }
    switch (msg.type) {
      case "ready":
      case "refresh":
        runAnalyzeAndPage({ resetPage: false, refreshChart: true });
        break;
      case "changeOptions":
        if (msg.delimiter !== undefined) {
          state.delimiterOption = normalizeDelimiterOption(msg.delimiter);
          state.filters = {};
          state.sortCol = -1;
        }
        if (typeof msg.hasHeader === "boolean") {
          state.hasHeader = msg.hasHeader;
          state.filters = {};
          state.sortCol = -1;
        }
        if (msg.dateOrder !== undefined) {
          state.dateOrder = normalizeDateOrder(msg.dateOrder);
        }
        if (typeof msg.treatNullTokens === "boolean") {
          state.treatNullTokens = msg.treatNullTokens;
        }
        runAnalyzeAndPage({ resetPage: true, refreshChart: true });
        break;
      case "requestPage":
        runPage(msg);
        break;
      case "requestDistinct":
        runDistinct(msg);
        break;
      case "requestChart":
        runChart(msg);
        break;
      case "saveChartPng":
        saveChartPng(msg.dataUrl, msg.fileName).catch((err) => {
          vscode.window.showErrorMessage(`Failed to save chart: ${err.message}`);
        });
        break;
      default:
        break;
    }
  });

  panel.onDidDispose(() => {
    clearTimeout(editTimer);
    changeSub.dispose();
    saveSub.dispose();
    msgSub.dispose();
    runner.cancelAll();
    fileResolver.dispose();
    if (typeof onDisposeCallback === "function") {
      onDisposeCallback();
    }
  });
}

/**
 * CustomReadonlyEditorProvider never forces VS Code to load the CSV into a TextDocument.
 * Multi-GB CSV files open instantaneously with zero bytes in VS Code RAM.
 */
class CsvReadonlyEditorProvider {
  /**
   * @param {vscode.Uri} uri
   * @returns {vscode.CustomDocument}
   */
  openCustomDocument(uri) {
    return {
      uri,
      dispose() {},
    };
  }

  /**
   * @param {vscode.CustomDocument} customDocument
   * @param {vscode.WebviewPanel} webviewPanel
   */
  resolveCustomEditor(customDocument, webviewPanel) {
    webviewPanel.webview.options = {
      enableScripts: true,
    };
    attachPreviewLifecycle(webviewPanel, customDocument.uri);
  }
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  /** @type {Map<string, vscode.WebviewPanel>} */
  const openPanels = new Map();

  const openPreviewCommand = vscode.commands.registerCommand(
    COMMAND_ID,
    (resourceUri) => {
      const targetUri =
        resourceUri instanceof vscode.Uri
          ? resourceUri
          : vscode.window.activeTextEditor?.document.uri;

      if (!targetUri) {
        vscode.window.showWarningMessage("Select or open a CSV file first to preview it.");
        return;
      }

      const key = targetUri.toString();
      const existingPanel = openPanels.get(key);
      if (existingPanel) {
        existingPanel.reveal(vscode.ViewColumn.Beside);
        return;
      }

      const fileName = path.basename(targetUri.fsPath || targetUri.path || "untitled.csv");
      const panel = vscode.window.createWebviewPanel(
        "simpleCsvPreview.panel",
        `Preview: ${fileName}`,
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
        }
      );

      openPanels.set(key, panel);
      attachPreviewLifecycle(panel, targetUri, () => {
        openPanels.delete(key);
      });
    }
  );

  const customEditorRegistration = vscode.window.registerCustomEditorProvider(
    VIEW_TYPE,
    new CsvReadonlyEditorProvider(),
    {
      supportsMultipleEditorsPerDocument: false,
      webviewOptions: {
        retainContextWhenHidden: true,
      },
    }
  );

  context.subscriptions.push(openPreviewCommand, customEditorRegistration);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
