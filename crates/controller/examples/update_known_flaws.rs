//! Refreshes the built-in list of known flaws from the public OSV file:
//! `cargo run -p sgrinder-controller --example update_known_flaws [downloaded.zip]`

use sgrinder_controller::discovery::flaws::{FlawList, SOURCE};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bytes = match std::env::args().nth(1) {
        Some(path) => std::fs::read(path)?,
        None => reqwest::get(SOURCE)
            .await?
            .error_for_status()?
            .bytes()
            .await?
            .to_vec(),
    };
    let list = FlawList::from_osv_zip(&bytes)?;
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/data/known-flaws.json");
    std::fs::write(path, serde_json::to_vec(&list)?)?;
    println!("{path}: newest entry from {}", list.date);
    Ok(())
}
