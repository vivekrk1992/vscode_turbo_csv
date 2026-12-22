"use strict";

/**
 * Returns the self-contained zero-dependency HiDPI HTML5 <canvas> chart renderer
 * script to be embedded inside the CSP-nonce <script> tag of the Webview.
 */
function getChartRendererScript() {
  return `
    const ChartRenderer = (function () {
      function readTheme() {
        const cs = getComputedStyle(document.documentElement);
        const pick = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
        return {
          fg: pick("--vscode-editor-foreground", "#1f2328"),
          muted: pick("--vscode-descriptionForeground", "#656d76"),
          grid: pick("--vscode-panel-border", "rgba(128,128,128,0.25)"),
          bg: pick("--vscode-editor-background", "#ffffff"),
          accent: pick("--vscode-charts-blue", pick("--vscode-button-background", "#0078d4")),
          accent2: pick("--vscode-charts-green", "#2da44e"),
          accentAlt: pick("--vscode-charts-orange", "#d97706"),
          font: pick("--vscode-font-family", "system-ui, sans-serif"),
        };
      }

      function formatCompact(n) {
        if (!Number.isFinite(n)) return "";
        const abs = Math.abs(n);
        if (abs >= 1e9) return (n / 1e9).toFixed(2).replace(/\\.00$/, "") + "B";
        if (abs >= 1e6) return (n / 1e6).toFixed(2).replace(/\\.00$/, "") + "M";
        if (abs >= 1e3) return (n / 1e3).toFixed(1).replace(/\\.0$/, "") + "K";
        if (abs === 0) return "0";
        if (abs < 1) return Number(n.toFixed(3)).toString();
        return Number(n.toFixed(2)).toString();
      }

      function setupHiDpiCanvas(canvas, width, height) {
        const dpr = Math.max(window.devicePixelRatio || 1, 1);
        canvas.width = Math.max(1, Math.round(width * dpr));
        canvas.height = Math.max(1, Math.round(height * dpr));
        canvas.style.width = width + "px";
        canvas.style.height = height + "px";
        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return ctx;
      }

      function drawMiniHistogram(canvas, bins) {
        if (!canvas || !Array.isArray(bins) || bins.length === 0) return;
        const w = 110;
        const h = 24;
        const ctx = setupHiDpiCanvas(canvas, w, h);
        const theme = readTheme();
        ctx.clearRect(0, 0, w, h);
        const maxVal = Math.max(...bins, 1);
        const gap = 1;
        const barW = Math.max(1, (w - gap * (bins.length - 1)) / bins.length);
        ctx.fillStyle = theme.accent;
        ctx.globalAlpha = 0.85;
        bins.forEach((v, i) => {
          const barH = Math.max(v > 0 ? 2 : 0, (v / maxVal) * (h - 2));
          ctx.fillRect(i * (barW + gap), h - barH, barW, barH);
        });
        ctx.globalAlpha = 1;
      }

      function drawMainChart(canvas, data, hoverPos) {
        if (!canvas) return { hitTargets: [] };
        const parent = canvas.parentElement;
        const width = Math.max(320, (parent ? parent.clientWidth : 700) - 2);
        const height = Math.max(280, Math.min(440, window.innerHeight - 290));
        const ctx = setupHiDpiCanvas(canvas, width, height);
        const theme = readTheme();

        ctx.fillStyle = theme.bg;
        ctx.fillRect(0, 0, width, height);

        if (!data) {
          ctx.fillStyle = theme.muted;
          ctx.font = "13px " + theme.font;
          ctx.textAlign = "center";
          ctx.fillText("Select columns to render a chart.", width / 2, height / 2);
          return { hitTargets: [] };
        }

        const pad = { top: 28, right: 24, bottom: 60, left: 68 };
        const plotW = Math.max(60, width - pad.left - pad.right);
        const plotH = Math.max(60, height - pad.top - pad.bottom);

        const drawAxes = (yMin, yMax, yLabel, xLabel) => {
          const ticks = 5;
          ctx.font = "11px " + theme.font;
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";

          for (let i = 0; i <= ticks; i += 1) {
            const frac = i / ticks;
            const val = yMin + (yMax - yMin) * frac;
            const y = pad.top + plotH - frac * plotH;

            ctx.strokeStyle = theme.grid;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(pad.left, y);
            ctx.lineTo(pad.left + plotW, y);
            ctx.stroke();

            ctx.fillStyle = theme.muted;
            ctx.fillText(formatCompact(val), pad.left - 8, y);
          }

          ctx.strokeStyle = theme.muted;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pad.left, pad.top);
          ctx.lineTo(pad.left, pad.top + plotH);
          ctx.lineTo(pad.left + plotW, pad.top + plotH);
          ctx.stroke();

          // X axis title
          ctx.fillStyle = theme.fg;
          ctx.font = "600 11px " + theme.font;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(xLabel || "", pad.left + plotW / 2, height - 6);

          // Y axis title
          ctx.save();
          ctx.translate(14, pad.top + plotH / 2);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText(yLabel || "", 0, 0);
          ctx.restore();
        };

        const truncateLabel = (str, maxLen) => {
          const s = String(str ?? "");
          return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
        };

        const hitTargets = [];

        if (data.chartType === "histogram") {
          const bins = data.bins || [];
          if (bins.length === 0) {
            ctx.fillStyle = theme.muted;
            ctx.font = "13px " + theme.font;
            ctx.textAlign = "center";
            ctx.fillText("No numeric values available for histogram.", width / 2, height / 2);
            return { hitTargets };
          }
          const yMax = Math.max(...bins.map((b) => b.count), 1) * 1.1;
          drawAxes(0, yMax, "Count", data.xLabel);

          const step = plotW / bins.length;
          const barW = Math.max(2, step - 3);
          let hoveredIdx = -1;

          if (hoverPos && hoverPos.x >= pad.left && hoverPos.x <= pad.left + plotW && hoverPos.y >= pad.top && hoverPos.y <= pad.top + plotH) {
            hoveredIdx = Math.min(bins.length - 1, Math.max(0, Math.floor((hoverPos.x - pad.left) / step)));
          }

          bins.forEach((b, i) => {
            const barH = (b.count / yMax) * plotH;
            const x = pad.left + i * step + 1.5;
            const y = pad.top + plotH - barH;
            ctx.fillStyle = i === hoveredIdx ? theme.accentAlt : theme.accent;
            ctx.globalAlpha = i === hoveredIdx ? 1 : 0.85;
            ctx.fillRect(x, y, barW, barH);
            ctx.globalAlpha = 1;

            hitTargets.push({
              x: x + barW / 2,
              y,
              title: formatCompact(b.min) + " – " + formatCompact(b.max),
              detail: "Count: " + b.count.toLocaleString(),
            });
          });

          // Sparse X ticks
          ctx.fillStyle = theme.muted;
          ctx.font = "10px " + theme.font;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          const labelStep = Math.max(1, Math.ceil(bins.length / 8));
          for (let i = 0; i < bins.length; i += labelStep) {
            const x = pad.left + i * step + step / 2;
            ctx.fillText(formatCompact(bins[i].min), x, pad.top + plotH + 6);
          }

          return { hitTargets, hovered: hoveredIdx >= 0 ? hitTargets[hoveredIdx] : null };
        }

        if (data.chartType === "scatter") {
          const pts = data.points || [];
          if (pts.length === 0) {
            ctx.fillStyle = theme.muted;
            ctx.font = "13px " + theme.font;
            ctx.textAlign = "center";
            ctx.fillText("No numeric X/Y pairs available for scatter plot.", width / 2, height / 2);
            return { hitTargets };
          }
          let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
          pts.forEach(([x, y]) => {
            if (x < xMin) xMin = x;
            if (x > xMax) xMax = x;
            if (y < yMin) yMin = y;
            if (y > yMax) yMax = y;
          });
          if (xMax === xMin) { xMin -= 1; xMax += 1; }
          if (yMax === yMin) { yMin -= 1; yMax += 1; }
          const yPad = (yMax - yMin) * 0.08;
          const xPad = (xMax - xMin) * 0.05;
          xMin -= xPad; xMax += xPad;
          yMin -= yPad; yMax += yPad;

          drawAxes(yMin, yMax, data.yLabel, data.xLabel);

          // X ticks
          ctx.fillStyle = theme.muted;
          ctx.font = "10px " + theme.font;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          for (let i = 0; i <= 5; i += 1) {
            const val = xMin + (xMax - xMin) * (i / 5);
            const x = pad.left + (i / 5) * plotW;
            ctx.fillText(formatCompact(val), x, pad.top + plotH + 6);
          }

          let nearest = null;
          let nearestDist = 18;
          ctx.fillStyle = theme.accent;
          pts.forEach(([xv, yv]) => {
            const px = pad.left + ((xv - xMin) / (xMax - xMin)) * plotW;
            const py = pad.top + plotH - ((yv - yMin) / (yMax - yMin)) * plotH;
            ctx.globalAlpha = 0.65;
            ctx.beginPath();
            ctx.arc(px, py, 3.2, 0, Math.PI * 2);
            ctx.fill();

            if (hoverPos) {
              const d = Math.hypot(px - hoverPos.x, py - hoverPos.y);
              if (d < nearestDist) {
                nearestDist = d;
                nearest = {
                  x: px,
                  y: py,
                  title: data.xLabel + ": " + formatCompact(xv),
                  detail: data.yLabel + ": " + formatCompact(yv),
                };
              }
            }
          });
          ctx.globalAlpha = 1;

          if (nearest) {
            ctx.strokeStyle = theme.accentAlt;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(nearest.x, nearest.y, 6, 0, Math.PI * 2);
            ctx.stroke();
          }

          return { hitTargets, hovered: nearest };
        }

        // Line or Bar chart
        const points = data.points || [];
        if (points.length === 0) {
          ctx.fillStyle = theme.muted;
          ctx.font = "13px " + theme.font;
          ctx.textAlign = "center";
          ctx.fillText("No matching data points to chart.", width / 2, height / 2);
          return { hitTargets };
        }

        const vals = points.map((p) => p.value);
        let yMin = Math.min(0, ...vals);
        let yMax = Math.max(...vals);
        if (yMax === yMin) { yMax = yMin + 1; }
        if (yMin === 0) { yMax *= 1.1; } else {
          const span = yMax - yMin;
          yMin -= span * 0.08;
          yMax += span * 0.08;
        }

        drawAxes(yMin, yMax, data.yLabel, data.xLabel);

        const isBar = data.chartType === "bar";
        const step = isBar
          ? plotW / points.length
          : points.length > 1
            ? plotW / (points.length - 1)
            : plotW;

        let hoveredIdx = -1;
        if (hoverPos && hoverPos.x >= pad.left && hoverPos.x <= pad.left + plotW && hoverPos.y >= pad.top && hoverPos.y <= pad.top + plotH) {
          hoveredIdx = isBar
            ? Math.min(points.length - 1, Math.max(0, Math.floor((hoverPos.x - pad.left) / step)))
            : points.length === 1
              ? 0
              : Math.min(points.length - 1, Math.max(0, Math.round((hoverPos.x - pad.left) / step)));
        }

        if (isBar) {
          const barW = Math.max(2, step * 0.72);
          const zeroY = pad.top + plotH - ((0 - yMin) / (yMax - yMin)) * plotH;
          points.forEach((p, i) => {
            const valY = pad.top + plotH - ((p.value - yMin) / (yMax - yMin)) * plotH;
            const x = pad.left + i * step + (step - barW) / 2;
            const topY = Math.min(valY, zeroY);
            const barH = Math.max(1, Math.abs(zeroY - valY));

            ctx.fillStyle = i === hoveredIdx ? theme.accentAlt : theme.accent;
            ctx.globalAlpha = i === hoveredIdx ? 1 : 0.85;
            ctx.fillRect(x, topY, barW, barH);
            ctx.globalAlpha = 1;

            hitTargets.push({
              x: x + barW / 2,
              y: valY,
              title: p.label,
              detail: data.yLabel + ": " + formatCompact(p.value) + " (" + p.count.toLocaleString() + " rows)",
            });
          });
        } else {
          const coords = points.map((p, i) => ({
            x: points.length === 1 ? pad.left + plotW / 2 : pad.left + i * step,
            y: pad.top + plotH - ((p.value - yMin) / (yMax - yMin)) * plotH,
            p,
          }));

          // Subtle area fill
          ctx.beginPath();
          coords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
          ctx.lineTo(coords[coords.length - 1].x, pad.top + plotH);
          ctx.lineTo(coords[0].x, pad.top + plotH);
          ctx.closePath();
          ctx.fillStyle = theme.accent;
          ctx.globalAlpha = 0.14;
          ctx.fill();
          ctx.globalAlpha = 1;

          // Stroke line
          ctx.strokeStyle = theme.accent;
          ctx.lineWidth = 2;
          ctx.beginPath();
          coords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
          ctx.stroke();

          // Markers when sparse enough
          if (coords.length <= 60) {
            coords.forEach((c, i) => {
              ctx.fillStyle = i === hoveredIdx ? theme.accentAlt : theme.accent;
              ctx.beginPath();
              ctx.arc(c.x, c.y, i === hoveredIdx ? 5 : 3, 0, Math.PI * 2);
              ctx.fill();
            });
          } else if (hoveredIdx >= 0) {
            const c = coords[hoveredIdx];
            ctx.fillStyle = theme.accentAlt;
            ctx.beginPath();
            ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
            ctx.fill();
          }

          if (hoveredIdx >= 0) {
            const c = coords[hoveredIdx];
            ctx.strokeStyle = theme.muted;
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(c.x, pad.top);
            ctx.lineTo(c.x, pad.top + plotH);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          coords.forEach((c) => {
            hitTargets.push({
              x: c.x,
              y: c.y,
              title: c.p.label,
              detail: data.yLabel + ": " + formatCompact(c.p.value) + " (" + c.p.count.toLocaleString() + " rows)",
            });
          });
        }

        // X axis tick labels (max ~10 labels, rotated slightly if dense)
        ctx.fillStyle = theme.muted;
        ctx.font = "10px " + theme.font;
        const maxLabels = Math.max(4, Math.floor(plotW / 80));
        const labelStep = Math.max(1, Math.ceil(points.length / maxLabels));
        for (let i = 0; i < points.length; i += labelStep) {
          const x = isBar
            ? pad.left + i * step + step / 2
            : points.length === 1
              ? pad.left + plotW / 2
              : pad.left + i * step;
          ctx.save();
          ctx.translate(x, pad.top + plotH + 8);
          if (points.length > 6) {
            ctx.rotate(-0.35);
            ctx.textAlign = "right";
          } else {
            ctx.textAlign = "center";
          }
          ctx.textBaseline = "top";
          ctx.fillText(truncateLabel(points[i].label, 14), 0, 0);
          ctx.restore();
        }

        return { hitTargets, hovered: hoveredIdx >= 0 ? hitTargets[hoveredIdx] : null };
      }

      return { drawMiniHistogram, drawMainChart, formatCompact };
    })();
  `;
}

module.exports = {
  getChartRendererScript,
};
