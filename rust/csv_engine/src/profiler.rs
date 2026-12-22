use std::collections::{HashMap, HashSet};
use crate::date_detect::{parse_date, DateOrder, DatePattern};
use crate::json::{write_escaped_str, write_f64};

const EXACT_UNIQUE_CAP: usize = 50_000;
const TOP_FREQ_CAP: usize = 500;
const SAMPLE_CAP: usize = 2_048;
const HLL_BITS: usize = 10;
const HLL_REGISTERS: usize = 1 << HLL_BITS; // 1024 bytes per column!

/// Fast FNV-1a + SplitMix64 hash for HyperLogLog (deterministic, zero crates).
fn hash64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in s.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^= h >> 30;
    h = h.wrapping_mul(0xbf58476d1ce4e5b9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94d049bb133111eb);
    h ^ (h >> 31)
}

pub struct HyperLogLog {
    regs: Vec<u8>,
}

impl HyperLogLog {
    pub fn new() -> Self {
        Self {
            regs: vec![0u8; HLL_REGISTERS],
        }
    }

    pub fn add(&mut self, value: &str) {
        let h = hash64(value);
        let idx = (h >> (64 - HLL_BITS)) as usize;
        let w = (h << HLL_BITS) | (1u64 << (HLL_BITS - 1));
        let rank = (w.leading_zeros() + 1) as u8;
        if rank > self.regs[idx] {
            self.regs[idx] = rank;
        }
    }

    pub fn estimate(&self) -> usize {
        let m = HLL_REGISTERS as f64;
        let alpha = 0.7213 / (1.0 + 1.079 / m);
        let mut sum = 0.0;
        let mut zeros = 0usize;
        for &r in &self.regs {
            sum += 2.0_f64.powi(-(r as i32));
            if r == 0 {
                zeros += 1;
            }
        }
        let raw = alpha * m * m / sum;
        let est = if raw <= 2.5 * m && zeros > 0 {
            m * (m / zeros as f64).ln()
        } else {
            raw
        };
        est.round() as usize
    }
}

pub fn is_null_value(raw: &str, treat_null_tokens: bool) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    if !treat_null_tokens {
        return false;
    }
    matches!(
        trimmed.to_ascii_lowercase().as_str(),
        "null" | "na" | "n/a" | "nan" | "none" | "nil" | "-"
    )
}

pub fn parse_number(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Avoid accepting "inf", "infinity", "nan" as numeric values
    let val = trimmed.parse::<f64>().ok()?;
    if val.is_finite() {
        Some(val)
    } else {
        None
    }
}

pub fn parse_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "false" | "yes" | "no" => {
            Some(matches!(raw.trim().to_ascii_lowercase().as_str(), "true" | "yes"))
        }
        _ => None,
    }
}

pub struct ColumnProfiler {
    pub index: usize,
    pub name: String,
    pub total_count: usize,
    pub null_count: usize,

    // Type counters (non-null)
    pub num_count: usize,
    pub date_count: usize,
    pub bool_count: usize,
    pub bool_true_count: usize,

    // Welford online numeric stats
    pub min: f64,
    pub max: f64,
    pub mean: f64,
    pub m2: f64,
    pub num_sample: Vec<f64>,
    rng_state: u64,

    // Date detection stats
    date_pattern_counts: HashMap<u8, usize>,
    pub proves_dmy_count: usize,
    pub proves_mdy_count: usize,
    pub date_min_ord: i64,
    pub date_max_ord: i64,
    pub date_min_str: String,
    pub date_max_str: String,
    pub date_order: DateOrder,

    // Bounded unique tracking + top values
    exact_uniques: Option<HashSet<String>>,
    hll: HyperLogLog,
    freq_counts: HashMap<String, usize>,
}

fn pattern_key(p: DatePattern) -> u8 {
    match p {
        DatePattern::IsoDate => 0,
        DatePattern::IsoDateTimeT => 1,
        DatePattern::IsoDateTimeSp => 2,
        DatePattern::SlashYmd => 3,
        DatePattern::SlashNum => 4,
        DatePattern::DashNum => 5,
        DatePattern::DotNum => 6,
        DatePattern::TextDayMonYear => 7,
    }
}

fn pattern_from_key(k: u8) -> DatePattern {
    match k {
        0 => DatePattern::IsoDate,
        1 => DatePattern::IsoDateTimeT,
        2 => DatePattern::IsoDateTimeSp,
        3 => DatePattern::SlashYmd,
        4 => DatePattern::SlashNum,
        5 => DatePattern::DashNum,
        6 => DatePattern::DotNum,
        _ => DatePattern::TextDayMonYear,
    }
}

impl ColumnProfiler {
    pub fn new(index: usize, name: String, date_order: DateOrder) -> Self {
        Self {
            index,
            name,
            total_count: 0,
            null_count: 0,
            num_count: 0,
            date_count: 0,
            bool_count: 0,
            bool_true_count: 0,
            min: f64::INFINITY,
            max: f64::NEG_INFINITY,
            mean: 0.0,
            m2: 0.0,
            num_sample: Vec::new(),
            rng_state: 0x9e3779b97f4a7c15 ^ (index as u64 + 1),
            date_pattern_counts: HashMap::new(),
            proves_dmy_count: 0,
            proves_mdy_count: 0,
            date_min_ord: i64::MAX,
            date_max_ord: i64::MIN,
            date_min_str: String::new(),
            date_max_str: String::new(),
            date_order,
            exact_uniques: Some(HashSet::new()),
            hll: HyperLogLog::new(),
            freq_counts: HashMap::new(),
        }
    }

    fn next_rand(&mut self) -> u64 {
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng_state = x;
        x
    }

    pub fn update(&mut self, raw: &str, treat_null_tokens: bool) {
        self.total_count += 1;
        if is_null_value(raw, treat_null_tokens) {
            self.null_count += 1;
            return;
        }

        let trimmed = raw.trim();

        // Cardinality tracking (always add to HLL so transition is lossless & cheap)
        self.hll.add(trimmed);
        if let Some(set) = &mut self.exact_uniques {
            if !set.contains(trimmed) {
                if set.len() < EXACT_UNIQUE_CAP {
                    set.insert(trimmed.to_string());
                } else {
                    // Transition to HLL-only to cap memory strictly
                    self.exact_uniques = None;
                }
            }
        }

        // Bounded frequent value counts (exact for low-cardinality columns)
        if let Some(count) = self.freq_counts.get_mut(trimmed) {
            *count += 1;
        } else if self.freq_counts.len() < TOP_FREQ_CAP {
            self.freq_counts.insert(trimmed.to_string(), 1);
        }

        // Boolean check
        if let Some(b) = parse_bool(trimmed) {
            self.bool_count += 1;
            if b {
                self.bool_true_count += 1;
            }
            return;
        }

        // Number check (Welford online stats + reservoir sample for mini histogram)
        if let Some(num) = parse_number(trimmed) {
            self.num_count += 1;
            let delta = num - self.mean;
            self.mean += delta / (self.num_count as f64);
            let delta2 = num - self.mean;
            self.m2 += delta * delta2;
            if num < self.min {
                self.min = num;
            }
            if num > self.max {
                self.max = num;
            }
            if self.num_sample.len() < SAMPLE_CAP {
                self.num_sample.push(num);
            } else {
                let r = (self.next_rand() as usize) % self.num_count;
                if r < SAMPLE_CAP {
                    self.num_sample[r] = num;
                }
            }
            return;
        }

        // Date check
        if let Some(parsed) = parse_date(trimmed, self.date_order) {
            self.date_count += 1;
            let pk = pattern_key(parsed.pattern);
            *self.date_pattern_counts.entry(pk).or_insert(0) += 1;
            if parsed.proves_dmy {
                self.proves_dmy_count += 1;
            }
            if parsed.proves_mdy {
                self.proves_mdy_count += 1;
            }
            let ord = parsed.to_ordinal();
            if ord < self.date_min_ord {
                self.date_min_ord = ord;
                self.date_min_str = parsed.to_iso_date();
            }
            if ord > self.date_max_ord {
                self.date_max_ord = ord;
                self.date_max_str = parsed.to_iso_date();
            }
        }
    }

    pub fn inferred_type(&self) -> (&'static str, f64) {
        let non_null = self.total_count.saturating_sub(self.null_count);
        if non_null == 0 {
            return ("empty", 100.0);
        }
        let f_nn = non_null as f64;
        let num_pct = (self.num_count as f64 / f_nn) * 100.0;
        let date_pct = (self.date_count as f64 / f_nn) * 100.0;
        let bool_pct = (self.bool_count as f64 / f_nn) * 100.0;

        if num_pct >= 90.0 {
            ("number", num_pct)
        } else if date_pct >= 90.0 {
            ("date", date_pct)
        } else if bool_pct >= 90.0 {
            ("boolean", bool_pct)
        } else if num_pct >= 40.0 || date_pct >= 40.0 || bool_pct >= 40.0 {
            let top = num_pct.max(date_pct).max(bool_pct);
            ("mixed", top)
        } else {
            ("string", 100.0)
        }
    }

    pub fn unique_count(&self) -> (usize, bool) {
        match &self.exact_uniques {
            Some(set) => (set.len(), false),
            None => (self.hll.estimate(), true),
        }
    }

    fn mini_histogram(&self, bins: usize) -> Vec<usize> {
        let mut counts = vec![0usize; bins];
        if self.num_count == 0 || !self.min.is_finite() || !self.max.is_finite() {
            return counts;
        }
        let range = self.max - self.min;
        if range <= 0.0 {
            counts[bins / 2] = self.num_sample.len();
            return counts;
        }
        for &v in &self.num_sample {
            let ratio = ((v - self.min) / range).clamp(0.0, 1.0);
            let idx = ((ratio * (bins as f64)).floor() as usize).min(bins - 1);
            counts[idx] += 1;
        }
        counts
    }

    pub fn write_json(&self, out: &mut String) -> bool {
        let (col_type, confidence) = self.inferred_type();
        let non_null = self.total_count.saturating_sub(self.null_count);
        let null_pct = if self.total_count > 0 {
            (self.null_count as f64 / self.total_count as f64) * 100.0
        } else {
            0.0
        };
        let (unique_count, is_approx) = self.unique_count();

        let mut is_ambiguous_date = false;

        out.push('{');
        out.push_str("\"index\":");
        out.push_str(&self.index.to_string());
        out.push_str(",\"name\":");
        write_escaped_str(out, &self.name);
        out.push_str(",\"type\":");
        write_escaped_str(out, col_type);
        out.push_str(",\"confidence\":");
        write_f64(out, (confidence * 10.0).round() / 10.0);
        out.push_str(",\"totalCount\":");
        out.push_str(&self.total_count.to_string());
        out.push_str(",\"nonNullCount\":");
        out.push_str(&non_null.to_string());
        out.push_str(",\"nullCount\":");
        out.push_str(&self.null_count.to_string());
        out.push_str(",\"nullPercent\":");
        write_f64(out, (null_pct * 100.0).round() / 100.0);
        out.push_str(",\"uniqueCount\":");
        out.push_str(&unique_count.to_string());
        out.push_str(",\"isUniqueApprox\":");
        out.push_str(if is_approx { "true" } else { "false" });

        if self.num_count > 0 && (col_type == "number" || col_type == "mixed") {
            let std_dev = if self.num_count > 1 {
                (self.m2 / (self.num_count as f64 - 1.0)).max(0.0).sqrt()
            } else {
                0.0
            };
            out.push_str(",\"min\":");
            write_f64(out, self.min);
            out.push_str(",\"max\":");
            write_f64(out, self.max);
            out.push_str(",\"mean\":");
            write_f64(out, (self.mean * 10000.0).round() / 10000.0);
            out.push_str(",\"stdDev\":");
            write_f64(out, (std_dev * 10000.0).round() / 10000.0);
            out.push_str(",\"miniHist\":[");
            for (i, c) in self.mini_histogram(14).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&c.to_string());
            }
            out.push(']');
        }

        if self.date_count > 0 && (col_type == "date" || col_type == "mixed") {
            if let Some((&best_key, _)) = self.date_pattern_counts.iter().max_by_key(|(_, &c)| c) {
                let pat = pattern_from_key(best_key);
                let resolved_order = if self.proves_dmy_count > 0 && self.proves_mdy_count == 0 {
                    DateOrder::Dmy
                } else if self.proves_mdy_count > 0 && self.proves_dmy_count == 0 {
                    DateOrder::Mdy
                } else {
                    self.date_order
                };
                is_ambiguous_date = pat.is_ambiguous()
                    && (self.proves_dmy_count == 0 || self.proves_mdy_count > 0)
                    && (self.proves_mdy_count == 0 || self.proves_dmy_count > 0);
                // Specifically: if pattern is DD/MM vs MM/DD and neither format is ruled out
                if pat.is_ambiguous() {
                    if self.proves_dmy_count > 0 && self.proves_mdy_count == 0 {
                        is_ambiguous_date = false;
                    } else if self.proves_mdy_count > 0 && self.proves_dmy_count == 0 {
                        is_ambiguous_date = false;
                    } else {
                        is_ambiguous_date = true;
                    }
                }

                out.push_str(",\"dateFormat\":");
                write_escaped_str(out, pat.format_label(resolved_order));
                out.push_str(",\"dateAmbiguous\":");
                out.push_str(if is_ambiguous_date { "true" } else { "false" });
                if let Some(alt) = pat.alt_format_label(resolved_order) {
                    if is_ambiguous_date {
                        out.push_str(",\"dateAltFormat\":");
                        write_escaped_str(out, alt);
                    }
                }
                if self.proves_dmy_count > 0 && self.proves_mdy_count > 0 {
                    out.push_str(",\"dateMixedOrder\":true");
                }
                out.push_str(",\"dateMin\":");
                write_escaped_str(out, &self.date_min_str);
                out.push_str(",\"dateMax\":");
                write_escaped_str(out, &self.date_max_str);
            }
        }

        if col_type == "boolean" {
            out.push_str(",\"trueCount\":");
            out.push_str(&self.bool_true_count.to_string());
            out.push_str(",\"falseCount\":");
            out.push_str(&(self.bool_count.saturating_sub(self.bool_true_count)).to_string());
        }

        // Top 3 frequent values
        let mut freq_vec: Vec<(&String, &usize)> = self.freq_counts.iter().collect();
        freq_vec.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));
        out.push_str(",\"topValues\":[");
        for (i, (val, cnt)) in freq_vec.into_iter().take(3).enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"value\":");
            write_escaped_str(out, val);
            out.push_str(",\"count\":");
            out.push_str(&cnt.to_string());
            out.push('}');
        }
        out.push(']');

        out.push('}');
        is_ambiguous_date
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn welford_stats_and_null_tokens() {
        let mut p = ColumnProfiler::new(0, "score".into(), DateOrder::Dmy);
        for v in ["10", "20", "30", "", "null", "NA", "N/A", "nan", "40"] {
            p.update(v, true);
        }
        assert_eq!(p.total_count, 9);
        assert_eq!(p.null_count, 5);
        assert_eq!(p.num_count, 4);
        assert_eq!(p.min, 10.0);
        assert_eq!(p.max, 40.0);
        assert!((p.mean - 25.0).abs() < 1e-9);
        assert_eq!(p.inferred_type().0, "number");
    }

    #[test]
    fn hll_estimates_high_cardinality() {
        let mut p = ColumnProfiler::new(0, "id".into(), DateOrder::Dmy);
        for i in 0..60_000 {
            p.update(&format!("user_{}", i), true);
        }
        let (cnt, approx) = p.unique_count();
        assert!(approx);
        // HyperLogLog with 1024 registers has ~3.25% standard error
        assert!(cnt > 50_000 && cnt < 70_000, "unexpected HLL estimate: {}", cnt);
    }
}
