//! sgrinder load-generation engine.

pub mod http;
pub mod options;
pub mod phases;
pub mod runner;
pub mod script;
pub mod stats;
pub mod target;

pub use options::{parse_duration, Options};
pub use runner::{run, run_with_intervals, Report, RunConfig, Tick};
