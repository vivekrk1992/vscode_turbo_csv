# TurboCSV — Fast Rust CSV Preview & Analyzer

A fast, low-memory VS Code extension to **preview, filter, profile, and chart CSV files**—including **1 GB+ files (14M+ rows)**—powered by a **zero-dependency Rust streaming engine** (`bin/csv_engine`, ~540 KB) and custom **HiDPI `<canvas>` charts**.

- **Zero bytes loaded into VS Code `TextDocument` RAM** (`CustomReadonlyEditorProvider` + direct `Uri` streaming)
- **Single-pass streaming profiling** (data types, `min`/`max`/`mean`/`stdDev`, null/empty counts, date format detection, unique value counts)
- **Excel-style per-column distinct filters**, sorting (`NULLS LAST`), search, and pagination
- **Custom HiDPI `<canvas>` charts** (Line, Bar, Histogram, Scatter + PNG export)

---

## Screenshots

### 1. Data Tab — Paginated Table & Per-Column Filter Popover
Type badges (`DATE`, `STR`, `#`, `BOOL`), live search, sorting, active filter indicators, ambiguous date warning banner with switcher, and Excel-style distinct value filters.

![Data Tab Screenshot](images/data-tab.png)

### 2. Profile Tab — Column Types, Null Counts, Stats & Mini-Histograms
Automatic data type inference, null/empty counts with progress bars, `min`/`max`/`mean`/`stdDev` with inline mini-histograms, detected date formats (with ambiguity alert for `DD/MM/YYYY` vs `MM/DD/YYYY`), string unique counts, and top values.

![Profile Tab Screenshot](images/profile-tab.png)

### 3. Charts Tab — Custom HiDPI `<canvas>` Visualizations
Interactive **Line**, **Bar**, **Histogram**, and **Scatter** charts (for example, `date` vs `Sum(sell_volume)`), aggregations (`Sum`, `Mean`, `Count`, `Min`, `Max`), date time buckets (`Auto`, `Day`, `Week`, `Month`, `Year`), hover tooltips, and **Save PNG**.

![Charts Tab Screenshot](images/charts-tab.png)

---

## Tested with a 1.00 GB CSV File (14.4 Million Rows)

Benchmarked directly against a real **1.00 GiB (`1,073,741,824` bytes) CSV file with `14,418,878` rows (`115.3M` cells)**:

| Operation | Elapsed Time | Peak RAM (RSS) |
| --- | --- | --- |
| Full `analyze` (all 8 columns: types, stats, dates, HyperLogLog uniques) | **`13.77 s`** | **`12.0 MB`** |
| `page` sorted `desc` on `mrr_usd` (across 14.4M rows, bounded top-K heap) | **`4.29 s`** | **`2.97 MB`** |
| `chart` (`signup_date` × `Sum(mrr_usd)`, monthly line chart) | **`5.66 s`** | **`2.90 MB`** |
| VS Code `TextDocument` memory | **Instant** | **`0 bytes`** |

![1.00 GB CSV Profile Screenshot](images/profile-1gb.png)

> Tested on Linux x86_64 with `bin/csv_engine` (`rustc 1.100.1`, release build, zero external crates).

---

## Features

- **Rust Streaming Engine (`bin/csv_engine`, ~540 KB, zero crates)**
  - Single-pass `64 KB` buffered streaming off the VS Code Extension Host thread.
  - Handles UTF-8 / Unicode (including Tamil text), quoted commas, escaped quotes, multiline fields, and BOM stripping.
  - Bounded top-K `BinaryHeap` sorting (`NULLS LAST`) keeps RAM minimal even on multi-million-row files.
- **Data Tab**
  - Column type badges (`#`, `Date`, `Bool`, `Str`, `Mix`, `Empty`).
  - Per-column distinct-value filter icon (top-500 cap + live value search, active indicator, per-column & global Reset).
  - Global search, header toggle, null-tokens toggle, date order selector (`DD/MM/YYYY` ↔ `MM/DD/YYYY`), delimiter switcher (`Auto`, `,`, `;`, `Tab`), and pagination (`100` / `200` / `500` rows/page).
- **Profile Tab**
  - KPI strip: Total Rows, Columns, File Size, Null/Empty count & %, Analyze Time.
  - Null/empty detection covers empty, whitespace, `null`, `NA`, `N/A`, `NaN`, `None`, `nil`, and `-` by default (toggleable).
  - Number stats: `min`, `max`, `mean`, `stdDev` + inline HiDPI mini-histogram.
  - Date stats: detected format, range, ambiguity alert + one-click `DD/MM/YYYY` ↔ `MM/DD/YYYY` switcher.
  - String stats: exact unique count up to 50k, compact 1 KB HyperLogLog estimate above 50k, plus top 3 frequent values.
- **Charts Tab (Custom HiDPI `<canvas>`)**
  - **Line**, **Bar**, **Histogram**, and **Scatter** charts matching your active VS Code theme.
  - Interactive hover crosshair/tooltip and **Save PNG** export.

---

## Installation

1. Open **VS Code**.
2. Go to the **Extensions** view (`Ctrl+Shift+X` / `Cmd+Shift+X`).
3. Search for **`TurboCSV`** (publisher: `VivekKarunakaran`).
4. Click **Install**.

Or install via CLI:

```bash
code --install-extension VivekKarunakaran.turbo-csv
```

## Usage

- **Default editor:** Click any `.csv` file in the Explorer to open it directly in **TurboCSV** (zero RAM loaded into VS Code).
- **Side-by-side preview:** Click the **Table icon (`TurboCSV: Preview Table`)** in the top-right editor bar, right-click a `.csv` → **TurboCSV: Preview Table**, or run **TurboCSV: Preview Table** from the Command Palette (`Ctrl+Shift+P`).
- **Raw text editor:** Right-click a `.csv` file → **Open With...** → **Text Editor**.

## Platform Note

The bundled `bin/csv_engine` binary is compiled for **Linux x86_64**. Windows and macOS support can be built from `rust/csv_engine`.
