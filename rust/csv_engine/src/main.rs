mod csv_reader;
mod date_detect;
mod engine;
mod json;
mod profiler;

use std::io::{self, Read};

use crate::json::{parse_json, write_escaped_str};

fn run() -> Result<String, String> {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .map_err(|e| format!("Failed to read stdin: {}", e))?;

    let req = parse_json(&input)?;
    let cmd = req
        .get("cmd")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'cmd' field")?;

    match cmd {
        "analyze" => engine::cmd_analyze(&req),
        "page" => engine::cmd_page(&req),
        "distinct" => engine::cmd_distinct(&req),
        "chart" => engine::cmd_chart(&req),
        other => Err(format!("Unknown command: {}", other)),
    }
}

fn main() {
    match run() {
        Ok(json_out) => {
            println!("{}", json_out);
        }
        Err(msg) => {
            let mut out = String::from("{\"ok\":false,\"error\":");
            write_escaped_str(&mut out, &msg);
            out.push('}');
            println!("{}", out);
            std::process::exit(1);
        }
    }
}
