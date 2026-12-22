#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateOrder {
    Dmy,
    Mdy,
}

impl DateOrder {
    pub fn from_opt(s: Option<&str>) -> Self {
        match s {
            Some("mdy") | Some("MM/DD/YYYY") | Some("MM-DD-YYYY") => DateOrder::Mdy,
            _ => DateOrder::Dmy,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DatePattern {
    IsoDate,         // YYYY-MM-DD
    IsoDateTimeT,    // YYYY-MM-DDTHH:mm(:ss)(.sss)?(Z|±HH:mm)?
    IsoDateTimeSp,   // YYYY-MM-DD HH:mm(:ss)
    SlashYmd,        // YYYY/MM/DD
    SlashNum,        // DD/MM/YYYY or MM/DD/YYYY
    DashNum,         // DD-MM-YYYY or MM-DD-YYYY
    DotNum,          // DD.MM.YYYY or MM.DD.YYYY
    TextDayMonYear,  // DD Mon YYYY
}

impl DatePattern {
    pub fn is_ambiguous(self) -> bool {
        matches!(self, DatePattern::SlashNum | DatePattern::DashNum | DatePattern::DotNum)
    }

    pub fn format_label(self, order: DateOrder) -> &'static str {
        match (self, order) {
            (DatePattern::IsoDate, _) => "YYYY-MM-DD",
            (DatePattern::IsoDateTimeT, _) => "YYYY-MM-DDTHH:mm:ss",
            (DatePattern::IsoDateTimeSp, _) => "YYYY-MM-DD HH:mm:ss",
            (DatePattern::SlashYmd, _) => "YYYY/MM/DD",
            (DatePattern::SlashNum, DateOrder::Dmy) => "DD/MM/YYYY",
            (DatePattern::SlashNum, DateOrder::Mdy) => "MM/DD/YYYY",
            (DatePattern::DashNum, DateOrder::Dmy) => "DD-MM-YYYY",
            (DatePattern::DashNum, DateOrder::Mdy) => "MM-DD-YYYY",
            (DatePattern::DotNum, DateOrder::Dmy) => "DD.MM.YYYY",
            (DatePattern::DotNum, DateOrder::Mdy) => "MM.DD.YYYY",
            (DatePattern::TextDayMonYear, _) => "DD MMM YYYY",
        }
    }

    pub fn alt_format_label(self, order: DateOrder) -> Option<&'static str> {
        if !self.is_ambiguous() {
            return None;
        }
        let alt = match order {
            DateOrder::Dmy => DateOrder::Mdy,
            DateOrder::Mdy => DateOrder::Dmy,
        };
        Some(self.format_label(alt))
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ParsedDate {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub pattern: DatePattern,
    /// For DD/MM or MM/DD patterns: true when first part > 12 (unambiguously DMY)
    pub proves_dmy: bool,
    /// For DD/MM or MM/DD patterns: true when second part > 12 (unambiguously MDY)
    pub proves_mdy: bool,
}

impl ParsedDate {
    pub fn to_iso_date(self) -> String {
        format!("{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }

    pub fn to_ordinal(self) -> i64 {
        (self.year as i64) * 10000 + (self.month as i64) * 100 + (self.day as i64)
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(year) { 29 } else { 28 },
        _ => 0,
    }
}

fn valid_ymd(year: i32, month: u32, day: u32) -> bool {
    (1000..=9999).contains(&year)
        && (1..=12).contains(&month)
        && day >= 1
        && day <= days_in_month(year, month)
}

fn parse_u32_ascii(bytes: &[u8]) -> Option<u32> {
    if bytes.is_empty() {
        return None;
    }
    let mut val = 0u32;
    for &b in bytes {
        if !b.is_ascii_digit() {
            return None;
        }
        val = val.checked_mul(10)?.checked_add((b - b'0') as u32)?;
    }
    Some(val)
}

fn parse_month_name(s: &str) -> Option<u32> {
    match s.to_ascii_lowercase().as_str() {
        "jan" | "january" => Some(1),
        "feb" | "february" => Some(2),
        "mar" | "march" => Some(3),
        "apr" | "april" => Some(4),
        "may" => Some(5),
        "jun" | "june" => Some(6),
        "jul" | "july" => Some(7),
        "aug" | "august" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" => Some(12),
        _ => None,
    }
}

fn valid_time_suffix(s: &[u8]) -> bool {
    // Accepts HH:MM, HH:MM:SS, HH:MM:SS.fff, optional Z or ±HH:MM
    if s.len() < 5 || s[2] != b':' {
        return false;
    }
    let hh = match parse_u32_ascii(&s[0..2]) {
        Some(v) if v <= 23 => v,
        _ => return false,
    };
    let mm = match parse_u32_ascii(&s[3..5]) {
        Some(v) if v <= 59 => v,
        _ => return false,
    };
    let _ = (hh, mm);
    if s.len() == 5 {
        return true;
    }
    let rest = &s[5..];
    let rest = if rest.starts_with(b":") {
        if rest.len() < 3 {
            return false;
        }
        match parse_u32_ascii(&rest[1..3]) {
            Some(sec) if sec <= 59 => &rest[3..],
            _ => return false,
        }
    } else {
        rest
    };
    if rest.is_empty() {
        return true;
    }
    let rest = if rest.starts_with(b".") {
        let mut idx = 1;
        while idx < rest.len() && rest[idx].is_ascii_digit() {
            idx += 1;
        }
        if idx == 1 {
            return false;
        }
        &rest[idx..]
    } else {
        rest
    };
    if rest.is_empty() || rest == b"Z" || rest == b"z" {
        return true;
    }
    if (rest[0] == b'+' || rest[0] == b'-') && rest.len() == 6 && rest[3] == b':' {
        return parse_u32_ascii(&rest[1..3]).map(|h| h <= 23).unwrap_or(false)
            && parse_u32_ascii(&rest[4..6]).map(|m| m <= 59).unwrap_or(false);
    }
    false
}

pub fn parse_date(raw: &str, preferred_order: DateOrder) -> Option<ParsedDate> {
    let s = raw.trim();
    let b = s.as_bytes();
    if b.len() < 8 || b.len() > 35 {
        return None;
    }

    // YYYY-MM-DD (optional T/space time)
    if b.len() >= 10 && b[4] == b'-' && b[7] == b'-' {
        let y = parse_u32_ascii(&b[0..4])? as i32;
        let m = parse_u32_ascii(&b[5..7])?;
        let d = parse_u32_ascii(&b[8..10])?;
        if !valid_ymd(y, m, d) {
            return None;
        }
        if b.len() == 10 {
            return Some(ParsedDate {
                year: y,
                month: m,
                day: d,
                pattern: DatePattern::IsoDate,
                proves_dmy: false,
                proves_mdy: false,
            });
        }
        if (b[10] == b'T' || b[10] == b't' || b[10] == b' ') && valid_time_suffix(&b[11..]) {
            let pattern = if b[10] == b' ' {
                DatePattern::IsoDateTimeSp
            } else {
                DatePattern::IsoDateTimeT
            };
            return Some(ParsedDate {
                year: y,
                month: m,
                day: d,
                pattern,
                proves_dmy: false,
                proves_mdy: false,
            });
        }
        return None;
    }

    // YYYY/MM/DD
    if b.len() == 10 && b[4] == b'/' && b[7] == b'/' {
        let y = parse_u32_ascii(&b[0..4])? as i32;
        let m = parse_u32_ascii(&b[5..7])?;
        let d = parse_u32_ascii(&b[8..10])?;
        if valid_ymd(y, m, d) {
            return Some(ParsedDate {
                year: y,
                month: m,
                day: d,
                pattern: DatePattern::SlashYmd,
                proves_dmy: false,
                proves_mdy: false,
            });
        }
        return None;
    }

    // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (1-2 digit day/month, 4-digit year)
    for (sep, pattern) in [
        ('/', DatePattern::SlashNum),
        ('-', DatePattern::DashNum),
        ('.', DatePattern::DotNum),
    ] {
        let mut parts = s.split(sep);
        if let (Some(p1), Some(p2), Some(p3), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        {
            if p3.len() == 4 && (1..=2).contains(&p1.len()) && (1..=2).contains(&p2.len()) {
                let a = parse_u32_ascii(p1.as_bytes())?;
                let c = parse_u32_ascii(p2.as_bytes())?;
                let y = parse_u32_ascii(p3.as_bytes())? as i32;

                let dmy_ok = valid_ymd(y, c, a);
                let mdy_ok = valid_ymd(y, a, c);
                if !dmy_ok && !mdy_ok {
                    return None;
                }

                let proves_dmy = dmy_ok && !mdy_ok;
                let proves_mdy = mdy_ok && !dmy_ok;

                let (month, day) = if proves_dmy {
                    (c, a)
                } else if proves_mdy {
                    (a, c)
                } else {
                    match preferred_order {
                        DateOrder::Dmy => (c, a),
                        DateOrder::Mdy => (a, c),
                    }
                };

                return Some(ParsedDate {
                    year: y,
                    month,
                    day,
                    pattern,
                    proves_dmy,
                    proves_mdy,
                });
            }
        }
    }

    // "DD Mon YYYY" (e.g., "05 May 2025")
    let tokens: Vec<&str> = s.split_whitespace().collect();
    if tokens.len() == 3 && (1..=2).contains(&tokens[0].len()) && tokens[2].len() == 4 {
        let d = parse_u32_ascii(tokens[0].as_bytes())?;
        let m = parse_month_name(tokens[1])?;
        let y = parse_u32_ascii(tokens[2].as_bytes())? as i32;
        if valid_ymd(y, m, d) {
            return Some(ParsedDate {
                year: y,
                month: m,
                day: d,
                pattern: DatePattern::TextDayMonYear,
                proves_dmy: false,
                proves_mdy: false,
            });
        }
    }

    None
}

/// Format a parsed date into a chart time bucket label.
pub fn bucket_label(d: ParsedDate, bucket: &str) -> String {
    match bucket {
        "year" => format!("{:04}", d.year),
        "month" => format!("{:04}-{:02}", d.year, d.month),
        "week" => {
            // Simple ISO-like week bucket using day-of-year
            let mut doy = d.day;
            for m in 1..d.month {
                doy += days_in_month(d.year, m);
            }
            let wk = (doy - 1) / 7 + 1;
            format!("{:04}-W{:02}", d.year, wk)
        }
        _ => d.to_iso_date(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_iso_and_ambiguous_dates() {
        let iso = parse_date("2025-05-03", DateOrder::Dmy).unwrap();
        assert_eq!(iso.pattern, DatePattern::IsoDate);
        assert_eq!(iso.to_iso_date(), "2025-05-03");

        let amb_dmy = parse_date("03/05/2025", DateOrder::Dmy).unwrap();
        assert_eq!(amb_dmy.to_iso_date(), "2025-05-03");
        assert!(!amb_dmy.proves_dmy && !amb_dmy.proves_mdy);

        let amb_mdy = parse_date("03/05/2025", DateOrder::Mdy).unwrap();
        assert_eq!(amb_mdy.to_iso_date(), "2025-03-05");

        let exact_dmy = parse_date("25/05/2025", DateOrder::Mdy).unwrap();
        assert!(exact_dmy.proves_dmy);
        assert_eq!(exact_dmy.to_iso_date(), "2025-05-25");

        assert!(parse_date("32/05/2025", DateOrder::Dmy).is_none());
        assert!(parse_date("2025-02-29", DateOrder::Dmy).is_none());
        assert!(parse_date("2024-02-29", DateOrder::Dmy).is_some());
    }
}
