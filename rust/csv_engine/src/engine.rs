use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::fs::File;
use std::time::Instant;

use crate::csv_reader::{normalize_delimiter, read_row_at_offset, stream_rows};
use crate::date_detect::{bucket_label, parse_date, DateOrder};
use crate::json::{write_escaped_str, write_f64, JsonValue};
use crate::profiler::{is_null_value, parse_number, ColumnProfiler};

const DISTINCT_MAP_CAP: usize = 100_000;
const SCATTER_CAP: usize = 1_000;
const MAX_SORT_HEAP: usize = 50_000;

fn delimiter_str(delim: u8) -> &'static str {
    match delim {
        b';' => ";",
        b'\t' => "\t",
        _ => ",",
    }
}

fn build_default_headers(col_count: usize) -> Vec<String> {
    (0..col_count).map(|i| format!("Column {}", i + 1)).collect()
}

fn extract_filters(req: &JsonValue) -> HashMap<usize, HashSet<String>> {
    let mut filters = HashMap::new();
    if let Some(obj) = req.get("filters").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let (Ok(col_idx), Some(arr)) = (k.parse::<usize>(), v.as_array()) {
                let mut set = HashSet::new();
                for item in arr {
                    if let Some(s) = item.as_str() {
                        set.insert(s.to_string());
                    }
                }
                filters.insert(col_idx, set);
            }
        }
    }
    filters
}

fn row_matches(
    row: &[String],
    search_lower: &str,
    filters: &HashMap<usize, HashSet<String>>,
) -> bool {
    for (&col_idx, allowed) in filters {
        let cell = row.get(col_idx).map(|s| s.as_str()).unwrap_or("");
        if !allowed.contains(cell) {
            return false;
        }
    }
    if !search_lower.is_empty() {
        return row.iter().any(|cell| cell.to_lowercase().contains(search_lower));
    }
    true
}

fn compare_values(a: &str, b: &str) -> Ordering {
    let ta = a.trim();
    let tb = b.trim();
    if ta.is_empty() && tb.is_empty() {
        return Ordering::Equal;
    }
    if ta.is_empty() {
        return Ordering::Greater;
    }
    if tb.is_empty() {
        return Ordering::Less;
    }
    if let (Some(na), Some(nb)) = (parse_number(ta), parse_number(tb)) {
        return na.partial_cmp(&nb).unwrap_or(Ordering::Equal);
    }
    ta.to_lowercase().cmp(&tb.to_lowercase())
}

pub fn cmd_analyze(req: &JsonValue) -> Result<String, String> {
    let start = Instant::now();
    let file_path = req
        .get("file")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'file'")?;
    let has_header = req.get("hasHeader").and_then(|v| v.as_bool()).unwrap_or(true);
    let treat_null_tokens = req
        .get("treatNullTokens")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let date_order = DateOrder::from_opt(req.get("dateOrder").and_then(|v| v.as_str()));
    let delimiter = normalize_delimiter(req.get("delimiter").and_then(|v| v.as_str()), file_path)
        .map_err(|e| format!("Failed to open file: {}", e))?;

    let mut headers: Vec<String> = Vec::new();
    let mut profilers: Vec<ColumnProfiler> = Vec::new();
    let mut col_count = 0usize;
    let mut total_rows = 0usize;
    let mut first_row = true;

    let file_size = stream_rows(file_path, delimiter, |_offset, row| {
        if first_row {
            first_row = false;
            col_count = row.len();
            if has_header {
                headers = row.to_vec();
                profilers = (0..col_count)
                    .map(|i| ColumnProfiler::new(i, headers[i].clone(), date_order))
                    .collect();
                return true;
            } else {
                headers = build_default_headers(col_count);
                profilers = (0..col_count)
                    .map(|i| ColumnProfiler::new(i, headers[i].clone(), date_order))
                    .collect();
            }
        }

        if row.len() > col_count {
            for i in col_count..row.len() {
                let name = format!("Column {}", i + 1);
                headers.push(name.clone());
                let mut p = ColumnProfiler::new(i, name, date_order);
                // Backfill prior rows as null for newly seen wider columns
                p.total_count = total_rows;
                p.null_count = total_rows;
                profilers.push(p);
            }
            col_count = row.len();
        }

        total_rows += 1;
        for (i, profiler) in profilers.iter_mut().enumerate() {
            let cell = row.get(i).map(|s| s.as_str()).unwrap_or("");
            profiler.update(cell, treat_null_tokens);
        }
        true
    })
    .map_err(|e| format!("Failed to analyze CSV: {}", e))?;

    let total_null_cells: usize = profilers.iter().map(|p| p.null_count).sum();
    let total_cells = total_rows.saturating_mul(col_count);
    let parse_ms = start.elapsed().as_secs_f64() * 1000.0;

    let mut profiles_json = String::new();
    let mut ambiguous_cols: Vec<usize> = Vec::new();
    profiles_json.push('[');
    for (i, p) in profilers.iter().enumerate() {
        if i > 0 {
            profiles_json.push(',');
        }
        if p.write_json(&mut profiles_json) {
            ambiguous_cols.push(i);
        }
    }
    profiles_json.push(']');

    let mut out = String::with_capacity(profiles_json.len() + 512);
    out.push_str("{\"ok\":true,\"delimiter\":");
    write_escaped_str(&mut out, delimiter_str(delimiter));
    out.push_str(",\"fileSizeBytes\":");
    out.push_str(&file_size.to_string());
    out.push_str(",\"totalRows\":");
    out.push_str(&total_rows.to_string());
    out.push_str(",\"colCount\":");
    out.push_str(&col_count.to_string());
    out.push_str(",\"parseMs\":");
    write_f64(&mut out, (parse_ms * 100.0).round() / 100.0);
    out.push_str(",\"totalNullCells\":");
    out.push_str(&total_null_cells.to_string());
    out.push_str(",\"totalCells\":");
    out.push_str(&total_cells.to_string());
    out.push_str(",\"dateOrder\":");
    write_escaped_str(
        &mut out,
        match date_order {
            DateOrder::Dmy => "dmy",
            DateOrder::Mdy => "mdy",
        },
    );
    out.push_str(",\"ambiguousDateColumns\":[");
    for (i, c) in ambiguous_cols.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&c.to_string());
    }
    out.push_str("],\"headers\":[");
    for (i, h) in headers.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_escaped_str(&mut out, h);
    }
    out.push_str("],\"profiles\":");
    out.push_str(&profiles_json);
    out.push('}');
    Ok(out)
}

#[derive(Clone)]
enum SortKey {
    Empty,
    Num(f64),
    Text(String),
}

impl SortKey {
    fn from_cell(s: &str) -> Self {
        let t = s.trim();
        if is_null_value(t, true) {
            SortKey::Empty
        } else if let Some(n) = parse_number(t) {
            SortKey::Num(n)
        } else {
            SortKey::Text(t.to_lowercase())
        }
    }

    fn cmp_with_dir(&self, other: &Self, desc: bool) -> Ordering {
        match (self, other) {
            (SortKey::Empty, SortKey::Empty) => Ordering::Equal,
            // Always keep null/empty rows at the end regardless of sort direction
            (SortKey::Empty, _) => Ordering::Greater,
            (_, SortKey::Empty) => Ordering::Less,
            (SortKey::Num(a), SortKey::Num(b)) => {
                let ord = a.partial_cmp(b).unwrap_or(Ordering::Equal);
                if desc { ord.reverse() } else { ord }
            }
            (SortKey::Text(a), SortKey::Text(b)) => {
                let ord = a.cmp(b);
                if desc { ord.reverse() } else { ord }
            }
            (SortKey::Num(_), SortKey::Text(_)) => {
                if desc { Ordering::Greater } else { Ordering::Less }
            }
            (SortKey::Text(_), SortKey::Num(_)) => {
                if desc { Ordering::Less } else { Ordering::Greater }
            }
        }
    }
}

struct HeapEntry {
    key: SortKey,
    offset: u64,
    desc: bool,
}

impl HeapEntry {
    fn cmp_order(&self, other: &Self) -> Ordering {
        self.key
            .cmp_with_dir(&other.key, self.desc)
            .then_with(|| self.offset.cmp(&other.offset))
    }
}

impl PartialEq for HeapEntry {
    fn eq(&self, other: &Self) -> bool {
        self.cmp_order(other) == Ordering::Equal
    }
}

impl Eq for HeapEntry {}

impl PartialOrd for HeapEntry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for HeapEntry {
    fn cmp(&self, other: &Self) -> Ordering {
        self.cmp_order(other)
    }
}

pub fn cmd_page(req: &JsonValue) -> Result<String, String> {
    let start = Instant::now();
    let file_path = req
        .get("file")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'file'")?;
    let has_header = req.get("hasHeader").and_then(|v| v.as_bool()).unwrap_or(true);
    let page_size = req
        .get("pageSize")
        .and_then(|v| v.as_usize())
        .unwrap_or(200)
        .clamp(10, 2000);
    let requested_page = req.get("page").and_then(|v| v.as_usize()).unwrap_or(1).max(1);
    let search_lower = req
        .get("search")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let filters = extract_filters(req);
    let sort_col = req.get("sortCol").and_then(|v| v.as_i64()).unwrap_or(-1);
    let sort_desc = req
        .get("sortDir")
        .and_then(|v| v.as_str())
        .map(|s| s == "desc")
        .unwrap_or(false);
    let delimiter = normalize_delimiter(req.get("delimiter").and_then(|v| v.as_str()), file_path)
        .map_err(|e| format!("Failed to open file: {}", e))?;

    let mut headers: Vec<String> = Vec::new();
    let mut col_count = 0usize;
    let mut total_rows = 0usize;
    let mut total_filtered = 0usize;
    let mut first_row = true;

    let mut page_rows: Vec<Vec<String>> = Vec::new();
    let start_idx = (requested_page - 1) * page_size;
    let end_idx = start_idx + page_size;

    let mut sort_heap: BinaryHeap<HeapEntry> = BinaryHeap::new();
    let is_sorted = sort_col >= 0;
    let heap_limit = end_idx.min(MAX_SORT_HEAP);
    if is_sorted && start_idx >= MAX_SORT_HEAP {
        return Err(
            "Sorting beyond row 50,000 is disabled to keep memory low. Use search or column filters to narrow the rows first."
                .to_string(),
        );
    }

    stream_rows(file_path, delimiter, |offset, row| {
        if first_row {
            first_row = false;
            col_count = row.len();
            if has_header {
                headers = row.to_vec();
                return true;
            } else {
                headers = build_default_headers(col_count);
            }
        }
        if row.len() > col_count {
            for i in col_count..row.len() {
                headers.push(format!("Column {}", i + 1));
            }
            col_count = row.len();
        }
        total_rows += 1;

        if !row_matches(row, &search_lower, &filters) {
            return true;
        }

        if is_sorted {
            let cell = row.get(sort_col as usize).map(|s| s.as_str()).unwrap_or("");
            let entry = HeapEntry {
                key: SortKey::from_cell(cell),
                offset,
                desc: sort_desc,
            };
            if sort_heap.len() < heap_limit {
                sort_heap.push(entry);
            } else if let Some(worst) = sort_heap.peek() {
                if entry < *worst {
                    sort_heap.pop();
                    sort_heap.push(entry);
                }
            }
        } else if total_filtered >= start_idx && total_filtered < end_idx {
            page_rows.push(row.to_vec());
        }
        total_filtered += 1;
        true
    })
    .map_err(|e| format!("Failed to read page: {}", e))?;

    let total_pages = if total_filtered == 0 {
        1
    } else {
        (total_filtered + page_size - 1) / page_size
    };
    let page = requested_page.min(total_pages);

    if is_sorted {
        let sorted = sort_heap.into_sorted_vec();
        let s_idx = ((page - 1) * page_size).min(sorted.len());
        let e_idx = (s_idx + page_size).min(sorted.len());
        let mut file = File::open(file_path).map_err(|e| format!("Failed to seek file: {}", e))?;
        for entry in &sorted[s_idx..e_idx] {
            if let Some(row) =
                read_row_at_offset(&mut file, entry.offset, delimiter).map_err(|e| e.to_string())?
            {
                page_rows.push(row);
            }
        }
    } else if page != requested_page && total_filtered > 0 {
        // Clamp out-of-range page cleanly with a tiny second skip pass
        let s_idx = (page - 1) * page_size;
        let e_idx = s_idx + page_size;
        let mut seen = 0usize;
        let mut skip_first = has_header;
        let _ = stream_rows(file_path, delimiter, |_offset, row| {
            if skip_first {
                skip_first = false;
                return true;
            }
            if !row_matches(row, &search_lower, &filters) {
                return true;
            }
            if seen >= s_idx && seen < e_idx {
                page_rows.push(row.to_vec());
            }
            seen += 1;
            seen < e_idx
        });
    }

    let query_ms = start.elapsed().as_secs_f64() * 1000.0;

    let mut out = String::with_capacity(page_rows.len() * col_count * 12 + 256);
    out.push_str("{\"ok\":true,\"delimiter\":");
    write_escaped_str(&mut out, delimiter_str(delimiter));
    out.push_str(",\"totalRows\":");
    out.push_str(&total_rows.to_string());
    out.push_str(",\"totalFiltered\":");
    out.push_str(&total_filtered.to_string());
    out.push_str(",\"colCount\":");
    out.push_str(&col_count.to_string());
    out.push_str(",\"page\":");
    out.push_str(&page.to_string());
    out.push_str(",\"pageSize\":");
    out.push_str(&page_size.to_string());
    out.push_str(",\"totalPages\":");
    out.push_str(&total_pages.to_string());
    out.push_str(",\"queryMs\":");
    write_f64(&mut out, (query_ms * 100.0).round() / 100.0);
    out.push_str(",\"headers\":[");
    for (i, h) in headers.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_escaped_str(&mut out, h);
    }
    out.push_str("],\"rows\":[");
    for (ri, r) in page_rows.iter().enumerate() {
        if ri > 0 {
            out.push(',');
        }
        out.push('[');
        for ci in 0..col_count {
            if ci > 0 {
                out.push(',');
            }
            let cell = r.get(ci).map(|s| s.as_str()).unwrap_or("");
            write_escaped_str(&mut out, cell);
        }
        out.push(']');
    }
    out.push_str("]}");
    Ok(out)
}

pub fn cmd_distinct(req: &JsonValue) -> Result<String, String> {
    let start = Instant::now();
    let file_path = req
        .get("file")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'file'")?;
    let has_header = req.get("hasHeader").and_then(|v| v.as_bool()).unwrap_or(true);
    let col = req.get("col").and_then(|v| v.as_usize()).ok_or("Missing 'col'")?;
    let limit = req.get("limit").and_then(|v| v.as_usize()).unwrap_or(500).clamp(1, 2000);
    let search_lower = req
        .get("search")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let delimiter = normalize_delimiter(req.get("delimiter").and_then(|v| v.as_str()), file_path)
        .map_err(|e| format!("Failed to open file: {}", e))?;

    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut capped = false;
    let mut first_row = true;

    stream_rows(file_path, delimiter, |_offset, row| {
        if first_row {
            first_row = false;
            if has_header {
                return true;
            }
        }
        let val = row.get(col).map(|s| s.as_str()).unwrap_or("");
        if !search_lower.is_empty() {
            let match_str = if val.is_empty() { "(empty)" } else { val };
            if !match_str.to_lowercase().contains(&search_lower)
                && !val.to_lowercase().contains(&search_lower)
            {
                return true;
            }
        }
        if let Some(c) = counts.get_mut(val) {
            *c += 1;
        } else if counts.len() < DISTINCT_MAP_CAP {
            counts.insert(val.to_string(), 1);
        } else {
            capped = true;
        }
        true
    })
    .map_err(|e| format!("Failed to read distinct values: {}", e))?;

    let total_unique = counts.len();
    let mut items: Vec<(String, usize)> = counts.into_iter().collect();
    items.sort_by(|a, b| compare_values(&a.0, &b.0));
    let truncated = capped || items.len() > limit;
    items.truncate(limit);

    let query_ms = start.elapsed().as_secs_f64() * 1000.0;
    let mut out = String::with_capacity(items.len() * 24 + 128);
    out.push_str("{\"ok\":true,\"col\":");
    out.push_str(&col.to_string());
    out.push_str(",\"totalUnique\":");
    out.push_str(&total_unique.to_string());
    out.push_str(",\"truncated\":");
    out.push_str(if truncated { "true" } else { "false" });
    out.push_str(",\"queryMs\":");
    write_f64(&mut out, (query_ms * 100.0).round() / 100.0);
    out.push_str(",\"values\":[");
    for (i, (val, cnt)) in items.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"value\":");
        write_escaped_str(&mut out, val);
        out.push_str(",\"count\":");
        out.push_str(&cnt.to_string());
        out.push('}');
    }
    out.push_str("]}");
    Ok(out)
}

#[derive(Clone)]
struct GroupAgg {
    sum: f64,
    count: usize,
    min: f64,
    max: f64,
}

impl GroupAgg {
    fn new(v: f64) -> Self {
        Self {
            sum: v,
            count: 1,
            min: v,
            max: v,
        }
    }

    fn add(&mut self, v: f64) {
        self.sum += v;
        self.count += 1;
        if v < self.min {
            self.min = v;
        }
        if v > self.max {
            self.max = v;
        }
    }

    fn value(&self, agg: &str) -> f64 {
        match agg {
            "mean" => self.sum / (self.count as f64),
            "count" => self.count as f64,
            "min" => self.min,
            "max" => self.max,
            _ => self.sum,
        }
    }
}

pub fn cmd_chart(req: &JsonValue) -> Result<String, String> {
    let start = Instant::now();
    let file_path = req
        .get("file")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'file'")?;
    let has_header = req.get("hasHeader").and_then(|v| v.as_bool()).unwrap_or(true);
    let treat_null_tokens = req
        .get("treatNullTokens")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let chart_type = req
        .get("chartType")
        .and_then(|v| v.as_str())
        .unwrap_or("histogram");
    let x_col = req.get("xCol").and_then(|v| v.as_usize()).unwrap_or(0);
    let y_col = req.get("yCol").and_then(|v| v.as_usize()).unwrap_or(0);
    let agg = req.get("agg").and_then(|v| v.as_str()).unwrap_or("sum");
    let time_bucket_req = req
        .get("timeBucket")
        .and_then(|v| v.as_str())
        .unwrap_or("auto");
    let date_order = DateOrder::from_opt(req.get("dateOrder").and_then(|v| v.as_str()));
    let bin_count = req
        .get("bins")
        .and_then(|v| v.as_usize())
        .unwrap_or(20)
        .clamp(5, 60);
    let search_lower = req
        .get("search")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let filters = extract_filters(req);
    let delimiter = normalize_delimiter(req.get("delimiter").and_then(|v| v.as_str()), file_path)
        .map_err(|e| format!("Failed to open file: {}", e))?;

    let mut headers: Vec<String> = Vec::new();
    let mut first_row = true;

    if chart_type == "histogram" {
        let mut min_v = f64::INFINITY;
        let mut max_v = f64::NEG_INFINITY;
        let mut count_v = 0usize;

        stream_rows(file_path, delimiter, |_offset, row| {
            if first_row {
                first_row = false;
                if has_header {
                    headers = row.to_vec();
                    return true;
                }
            }
            if !row_matches(row, &search_lower, &filters) {
                return true;
            }
            let raw = row.get(x_col).map(|s| s.as_str()).unwrap_or("");
            if is_null_value(raw, treat_null_tokens) {
                return true;
            }
            if let Some(n) = parse_number(raw) {
                if n < min_v {
                    min_v = n;
                }
                if n > max_v {
                    max_v = n;
                }
                count_v += 1;
            }
            true
        })
        .map_err(|e| e.to_string())?;

        let x_label = headers
            .get(x_col)
            .cloned()
            .unwrap_or_else(|| format!("Column {}", x_col + 1));

        let mut bins_json = String::from("[");
        if count_v > 0 && min_v.is_finite() && max_v.is_finite() {
            let mut bins = vec![0usize; bin_count];
            let range = max_v - min_v;
            let mut skip = has_header;
            stream_rows(file_path, delimiter, |_offset, row| {
                if skip {
                    skip = false;
                    return true;
                }
                if !row_matches(row, &search_lower, &filters) {
                    return true;
                }
                let raw = row.get(x_col).map(|s| s.as_str()).unwrap_or("");
                if is_null_value(raw, treat_null_tokens) {
                    return true;
                }
                if let Some(n) = parse_number(raw) {
                    let idx = if range <= 0.0 {
                        0
                    } else {
                        (((n - min_v) / range) * (bin_count as f64))
                            .floor()
                            .clamp(0.0, (bin_count - 1) as f64) as usize
                    };
                    bins[idx] += 1;
                }
                true
            })
            .map_err(|e| e.to_string())?;

            let step = if range <= 0.0 { 1.0 } else { range / (bin_count as f64) };
            for (i, cnt) in bins.iter().enumerate() {
                if i > 0 {
                    bins_json.push(',');
                }
                let b_min = min_v + (i as f64) * step;
                let b_max = if range <= 0.0 { max_v } else { min_v + ((i + 1) as f64) * step };
                bins_json.push_str("{\"min\":");
                write_f64(&mut bins_json, (b_min * 100.0).round() / 100.0);
                bins_json.push_str(",\"max\":");
                write_f64(&mut bins_json, (b_max * 100.0).round() / 100.0);
                bins_json.push_str(",\"count\":");
                bins_json.push_str(&cnt.to_string());
                bins_json.push('}');
            }
        }
        bins_json.push(']');

        let query_ms = start.elapsed().as_secs_f64() * 1000.0;
        let mut out = String::with_capacity(bins_json.len() + 256);
        out.push_str("{\"ok\":true,\"chartType\":\"histogram\",\"xLabel\":");
        write_escaped_str(&mut out, &x_label);
        out.push_str(",\"yLabel\":\"Count\",\"totalValues\":");
        out.push_str(&count_v.to_string());
        out.push_str(",\"queryMs\":");
        write_f64(&mut out, (query_ms * 100.0).round() / 100.0);
        out.push_str(",\"bins\":");
        out.push_str(&bins_json);
        out.push('}');
        return Ok(out);
    }

    if chart_type == "scatter" {
        let mut points: Vec<(f64, f64)> = Vec::new();
        let mut total_pairs = 0usize;
        let mut rng_state: u64 = 0x517cc1b727220a95;

        stream_rows(file_path, delimiter, |_offset, row| {
            if first_row {
                first_row = false;
                if has_header {
                    headers = row.to_vec();
                    return true;
                }
            }
            if !row_matches(row, &search_lower, &filters) {
                return true;
            }
            let rx = row.get(x_col).map(|s| s.as_str()).unwrap_or("");
            let ry = row.get(y_col).map(|s| s.as_str()).unwrap_or("");
            if is_null_value(rx, treat_null_tokens) || is_null_value(ry, treat_null_tokens) {
                return true;
            }
            if let (Some(x), Some(y)) = (parse_number(rx), parse_number(ry)) {
                total_pairs += 1;
                if points.len() < SCATTER_CAP {
                    points.push((x, y));
                } else {
                    rng_state ^= rng_state << 13;
                    rng_state ^= rng_state >> 7;
                    rng_state ^= rng_state << 17;
                    let idx = (rng_state as usize) % total_pairs;
                    if idx < SCATTER_CAP {
                        points[idx] = (x, y);
                    }
                }
            }
            true
        })
        .map_err(|e| e.to_string())?;

        let x_label = headers
            .get(x_col)
            .cloned()
            .unwrap_or_else(|| format!("Column {}", x_col + 1));
        let y_label = headers
            .get(y_col)
            .cloned()
            .unwrap_or_else(|| format!("Column {}", y_col + 1));

        let query_ms = start.elapsed().as_secs_f64() * 1000.0;
        let mut out = String::with_capacity(points.len() * 20 + 256);
        out.push_str("{\"ok\":true,\"chartType\":\"scatter\",\"xLabel\":");
        write_escaped_str(&mut out, &x_label);
        out.push_str(",\"yLabel\":");
        write_escaped_str(&mut out, &y_label);
        out.push_str(",\"totalPairs\":");
        out.push_str(&total_pairs.to_string());
        out.push_str(",\"sampled\":");
        out.push_str(if total_pairs > SCATTER_CAP { "true" } else { "false" });
        out.push_str(",\"queryMs\":");
        write_f64(&mut out, (query_ms * 100.0).round() / 100.0);
        out.push_str(",\"points\":[");
        for (i, &(x, y)) in points.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push('[');
            write_f64(&mut out, x);
            out.push(',');
            write_f64(&mut out, y);
            out.push(']');
        }
        out.push_str("]}");
        return Ok(out);
    }

    // Line / Bar chart: group X (Date bucket or Category) vs Y (Numeric agg)
    let mut date_hits = 0usize;
    let mut non_null_x = 0usize;
    let mut min_ord = i64::MAX;
    let mut max_ord = i64::MIN;
    let mut skip_first = has_header;

    stream_rows(file_path, delimiter, |_offset, row| {
        if skip_first {
            skip_first = false;
            headers = row.to_vec();
            return true;
        }
        if non_null_x >= 100 {
            return false;
        }
        let rx = row.get(x_col).map(|s| s.as_str()).unwrap_or("");
        if is_null_value(rx, treat_null_tokens) {
            return true;
        }
        non_null_x += 1;
        if let Some(d) = parse_date(rx, date_order) {
            date_hits += 1;
            let ord = d.to_ordinal();
            if ord < min_ord {
                min_ord = ord;
            }
            if ord > max_ord {
                max_ord = ord;
            }
        }
        true
    })
    .map_err(|e| e.to_string())?;

    let x_is_date = non_null_x > 0 && (date_hits as f64 / non_null_x as f64) >= 0.8;
    let resolved_bucket = if x_is_date {
        if time_bucket_req != "auto" {
            time_bucket_req
        } else {
            let years_span = if max_ord >= min_ord {
                ((max_ord / 10000) - (min_ord / 10000)).abs()
            } else {
                0
            };
            if years_span >= 4 {
                "year"
            } else if years_span >= 1 {
                "month"
            } else {
                "day"
            }
        }
    } else {
        "category"
    };

    let mut groups: HashMap<String, GroupAgg> = HashMap::new();
    let mut first = true;
    stream_rows(file_path, delimiter, |_offset, row| {
        if first {
            first = false;
            if has_header {
                if headers.is_empty() {
                    headers = row.to_vec();
                }
                return true;
            }
        }
        if !row_matches(row, &search_lower, &filters) {
            return true;
        }
        let rx = row.get(x_col).map(|s| s.as_str()).unwrap_or("");
        let ry = row.get(y_col).map(|s| s.as_str()).unwrap_or("");
        if is_null_value(rx, treat_null_tokens) {
            return true;
        }
        let y_val = if agg == "count" {
            1.0
        } else if is_null_value(ry, treat_null_tokens) {
            return true;
        } else {
            match parse_number(ry) {
                Some(n) => n,
                None => return true,
            }
        };

        let key = if x_is_date {
            match parse_date(rx, date_order) {
                Some(d) => bucket_label(d, resolved_bucket),
                None => return true,
            }
        } else {
            rx.trim().to_string()
        };

        if let Some(g) = groups.get_mut(&key) {
            g.add(y_val);
        } else if groups.len() < 50_000 {
            groups.insert(key, GroupAgg::new(y_val));
        }
        true
    })
    .map_err(|e| e.to_string())?;

    let mut points: Vec<(String, f64, usize)> = groups
        .into_iter()
        .map(|(k, g)| (k, g.value(agg), g.count))
        .collect();

    let mut truncated = false;
    if x_is_date {
        points.sort_by(|a, b| a.0.cmp(&b.0));
        if points.len() > 250 {
            // Downsample evenly across sorted timeline
            let step = (points.len() as f64) / 250.0;
            let mut down = Vec::with_capacity(250);
            for i in 0..250 {
                let idx = ((i as f64) * step).floor() as usize;
                if let Some(p) = points.get(idx) {
                    down.push(p.clone());
                }
            }
            points = down;
            truncated = true;
        }
    } else {
        points.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
        if points.len() > 40 {
            points.truncate(40);
            truncated = true;
        }
    }

    let x_label = headers
        .get(x_col)
        .cloned()
        .unwrap_or_else(|| format!("Column {}", x_col + 1));
    let y_col_name = headers
        .get(y_col)
        .cloned()
        .unwrap_or_else(|| format!("Column {}", y_col + 1));
    let agg_title = match agg {
        "mean" => "Mean",
        "count" => "Count",
        "min" => "Min",
        "max" => "Max",
        _ => "Sum",
    };
    let y_label = if agg == "count" {
        "Count".to_string()
    } else {
        format!("{}({})", agg_title, y_col_name)
    };

    let query_ms = start.elapsed().as_secs_f64() * 1000.0;
    let mut out = String::with_capacity(points.len() * 40 + 256);
    out.push_str("{\"ok\":true,\"chartType\":");
    write_escaped_str(&mut out, chart_type);
    out.push_str(",\"xLabel\":");
    write_escaped_str(&mut out, &x_label);
    out.push_str(",\"yLabel\":");
    write_escaped_str(&mut out, &y_label);
    out.push_str(",\"xIsDate\":");
    out.push_str(if x_is_date { "true" } else { "false" });
    out.push_str(",\"timeBucket\":");
    write_escaped_str(&mut out, resolved_bucket);
    out.push_str(",\"truncated\":");
    out.push_str(if truncated { "true" } else { "false" });
    out.push_str(",\"queryMs\":");
    write_f64(&mut out, (query_ms * 100.0).round() / 100.0);
    out.push_str(",\"points\":[");
    for (i, (label, val, cnt)) in points.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"label\":");
        write_escaped_str(&mut out, label);
        out.push_str(",\"value\":");
        write_f64(&mut out, (val * 10000.0).round() / 10000.0);
        out.push_str(",\"count\":");
        out.push_str(&cnt.to_string());
        out.push('}');
    }
    out.push_str("]}");
    Ok(out)
}
