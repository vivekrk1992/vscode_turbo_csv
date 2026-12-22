use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};

const CHUNK_SIZE: usize = 64 * 1024;
const CANDIDATES: [u8; 3] = [b',', b';', b'\t'];

pub fn detect_delimiter(file_path: &str) -> io::Result<u8> {
    let mut file = File::open(file_path)?;
    let mut buf = vec![0u8; 32 * 1024];
    let n = file.read(&mut buf)?;
    if n == 0 {
        return Ok(b',');
    }
    let slice = strip_bom_slice(&buf[..n]);

    let mut counts: [[usize; 10]; 3] = [[0; 10]; 3];
    let mut line_has_content = false;
    let mut in_quotes = false;
    let mut line_idx = 0usize;
    let mut i = 0usize;

    while i < slice.len() && line_idx < 10 {
        let b = slice[i];
        if in_quotes {
            if b == b'"' {
                if slice.get(i + 1) == Some(&b'"') {
                    i += 2;
                    continue;
                }
                in_quotes = false;
            }
            i += 1;
            continue;
        }
        if b == b'"' {
            in_quotes = true;
            line_has_content = true;
            i += 1;
            continue;
        }
        if b == b'\r' || b == b'\n' {
            if b == b'\r' && slice.get(i + 1) == Some(&b'\n') {
                i += 1;
            }
            if line_has_content {
                line_idx += 1;
                line_has_content = false;
            }
            i += 1;
            continue;
        }
        if !b.is_ascii_whitespace() {
            line_has_content = true;
        }
        for (c_idx, &cand) in CANDIDATES.iter().enumerate() {
            if b == cand {
                counts[c_idx][line_idx] += 1;
                line_has_content = true;
            }
        }
        i += 1;
    }
    if line_has_content && line_idx < 10 {
        line_idx += 1;
    }

    let lines = line_idx.max(1);
    let mut best = b',';
    let mut best_score = -1isize;

    for (c_idx, &cand) in CANDIDATES.iter().enumerate() {
        let row = &counts[c_idx][..lines];
        let total: usize = row.iter().sum();
        if total == 0 {
            continue;
        }
        let non_zero = row.iter().filter(|&&x| x > 0).count();
        let min_c = *row.iter().min().unwrap_or(&0);
        let max_c = *row.iter().max().unwrap_or(&0);
        let consistency = if min_c > 0 && min_c == max_c { 1000 } else { 0 };
        let score = (consistency + non_zero * 100 + total) as isize;
        if score > best_score {
            best_score = score;
            best = cand;
        }
    }

    Ok(best)
}

pub fn normalize_delimiter(option: Option<&str>, file_path: &str) -> io::Result<u8> {
    match option {
        Some(",") => Ok(b','),
        Some(";") => Ok(b';'),
        Some("\t") => Ok(b'\t'),
        _ => detect_delimiter(file_path),
    }
}

pub fn strip_bom_slice(slice: &[u8]) -> &[u8] {
    if slice.len() >= 3 && slice[0] == 0xEF && slice[1] == 0xBB && slice[2] == 0xBF {
        &slice[3..]
    } else {
        slice
    }
}

pub fn read_row_at_offset(file: &mut File, offset: u64, delimiter: u8) -> io::Result<Option<Vec<String>>> {
    file.seek(SeekFrom::Start(offset))?;
    let mut buf = [0u8; 8192];
    let mut row: Vec<String> = Vec::new();
    let mut field: Vec<u8> = Vec::new();
    let mut in_quotes = false;
    let mut field_was_quoted = false;
    let mut pending_cr = false;

    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        let mut i = 0;
        while i < n {
            let b = buf[i];
            if pending_cr {
                pending_cr = false;
                if b == b'\n' {
                    i += 1;
                    continue;
                }
            }

            if in_quotes {
                if b == b'"' {
                    // Check next byte (may need lookahead across chunk boundary)
                    if i + 1 < n {
                        if buf[i + 1] == b'"' {
                            field.push(b'"');
                            i += 2;
                            continue;
                        }
                        in_quotes = false;
                        i += 1;
                        continue;
                    } else {
                        let mut next_b = [0u8; 1];
                        let rn = file.read(&mut next_b)?;
                        if rn == 1 && next_b[0] == b'"' {
                            field.push(b'"');
                        } else {
                            in_quotes = false;
                            if rn == 1 {
                                file.seek(SeekFrom::Current(-1))?;
                            }
                        }
                        i += 1;
                        continue;
                    }
                } else {
                    field.push(b);
                    i += 1;
                    continue;
                }
            }

            if b == b'"' && field.is_empty() && !field_was_quoted {
                in_quotes = true;
                field_was_quoted = true;
                i += 1;
                continue;
            }
            if b == delimiter {
                row.push(String::from_utf8_lossy(&field).into_owned());
                field.clear();
                field_was_quoted = false;
                i += 1;
                continue;
            }
            if b == b'\r' || b == b'\n' {
                let has_data = !row.is_empty() || !field.is_empty() || field_was_quoted;
                if has_data {
                    row.push(String::from_utf8_lossy(&field).into_owned());
                    return Ok(Some(row));
                }
                if b == b'\r' {
                    pending_cr = true;
                }
                i += 1;
                continue;
            }
            field.push(b);
            i += 1;
        }
    }

    if !row.is_empty() || !field.is_empty() || field_was_quoted {
        row.push(String::from_utf8_lossy(&field).into_owned());
        Ok(Some(row))
    } else {
        Ok(None)
    }
}

/// Fast single-pass streaming CSV iterator reusing a single row buffer to avoid heap churn.
/// Passes `(row_byte_offset, &[String])` to `callback`. Returning `false` stops early.
pub fn stream_rows<F>(file_path: &str, delimiter: u8, mut callback: F) -> io::Result<u64>
where
    F: FnMut(u64, &[String]) -> bool,
{
    let mut file = File::open(file_path)?;
    let file_size = file.metadata()?.len();
    let mut buf = vec![0u8; CHUNK_SIZE];
    let mut row: Vec<String> = Vec::with_capacity(32);
    let mut field: Vec<u8> = Vec::with_capacity(128);

    let mut in_quotes = false;
    let mut field_was_quoted = false;
    let mut pending_cr = false;
    let mut pending_quote_escape = false;
    let mut first_chunk = true;

    let mut byte_pos: u64 = 0;
    let mut row_start_offset: u64 = 0;
    let mut at_row_start = true;

    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        let mut i = 0usize;
        if first_chunk {
            first_chunk = false;
            if n >= 3 && buf[0] == 0xEF && buf[1] == 0xBB && buf[2] == 0xBF {
                i = 3;
                byte_pos = 3;
                row_start_offset = 3;
            }
        }

        while i < n {
            let b = buf[i];
            let cur_offset = byte_pos;
            byte_pos += 1;
            i += 1;

            if pending_quote_escape {
                pending_quote_escape = false;
                if b == b'"' {
                    field.push(b'"');
                    continue;
                } else {
                    in_quotes = false;
                    // Fall through to normal processing of `b`
                }
            }

            if pending_cr {
                pending_cr = false;
                if b == b'\n' {
                    if at_row_start {
                        row_start_offset = byte_pos;
                    }
                    continue;
                }
            }

            if in_quotes {
                if b == b'"' {
                    if i < n {
                        if buf[i] == b'"' {
                            field.push(b'"');
                            i += 1;
                            byte_pos += 1;
                        } else {
                            in_quotes = false;
                        }
                    } else {
                        pending_quote_escape = true;
                    }
                } else {
                    field.push(b);
                }
                continue;
            }

            if at_row_start {
                if b == b'\r' || b == b'\n' {
                    if b == b'\r' {
                        pending_cr = true;
                    }
                    row_start_offset = byte_pos;
                    continue;
                }
                row_start_offset = cur_offset;
                at_row_start = false;
            }

            if b == b'"' && field.is_empty() && !field_was_quoted {
                in_quotes = true;
                field_was_quoted = true;
                continue;
            }

            if b == delimiter {
                row.push(String::from_utf8_lossy(&field).into_owned());
                field.clear();
                field_was_quoted = false;
                continue;
            }

            if b == b'\r' || b == b'\n' {
                if b == b'\r' {
                    pending_cr = true;
                }
                row.push(String::from_utf8_lossy(&field).into_owned());
                field.clear();
                field_was_quoted = false;

                let keep_going = callback(row_start_offset, &row);
                row.clear();
                at_row_start = true;
                row_start_offset = byte_pos;

                if !keep_going {
                    return Ok(file_size);
                }
                continue;
            }

            field.push(b);
        }
    }

    if !row.is_empty() || !field.is_empty() || field_was_quoted {
        row.push(String::from_utf8_lossy(&field).into_owned());
        let _ = callback(row_start_offset, &row);
    }

    Ok(file_size)
}
