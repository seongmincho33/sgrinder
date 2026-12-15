//! sgrinder load-generation engine.

pub mod options;
pub mod runner;
pub mod script;
pub mod stats;
pub mod target;

pub use options::{parse_duration, Options};
pub use runner::{run, Report, RunConfig, Tick};
