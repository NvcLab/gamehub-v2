//! Exports `game-core` TypeScript definitions via `ts-rs`.

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let out_dir = std::env::args_os()
        .nth(1)
        .or_else(|| std::env::var_os("TS_RS_EXPORT_DIR"))
        .map(PathBuf::from);

    let Some(out_dir) = out_dir else {
        eprintln!("Usage: export-ts <out-dir> (or set TS_RS_EXPORT_DIR)");
        return ExitCode::FAILURE;
    };

    if let Err(err) = std::fs::create_dir_all(&out_dir) {
        eprintln!(
            "Failed to create output directory `{}`: {err}",
            out_dir.display()
        );
        return ExitCode::FAILURE;
    }

    if let Err(err) = game_core::export_ts_bindings(&out_dir) {
        eprintln!("Failed to export ts-rs bindings: {err}");
        return ExitCode::FAILURE;
    }

    ExitCode::SUCCESS
}
