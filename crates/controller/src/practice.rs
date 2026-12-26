//! A small practice API served by the controller itself, so the guided tutorial can run
//! a real load test without the user having a server (or permission to test one) yet.
//!
//! Scripts reach it as `env.SGRINDER_PRACTICE_URL`. Each agent fills that in from the
//! controller address it is connected to, which is the one address it surely can reach.

use axum::extract::Path;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

/// Name scripts use to read the practice server address.
pub const ENV_NAME: &str = "SGRINDER_PRACTICE_URL";

/// The practice API must never slow down the controller, so it is no use as a benchmark
/// target: beyond this many requests at once it answers 429 after a pause.
const MAX_IN_FLIGHT: usize = 100;

static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);
static SERVED: AtomicU64 = AtomicU64::new(0);

/// Practice address for a controller base URL (`http`, `https`, `ws`, `wss` or no scheme).
pub fn url(controller: &str) -> String {
    let base = controller.trim_end_matches('/');
    let base = if let Some(r) = base.strip_prefix("ws://") {
        format!("http://{r}")
    } else if let Some(r) = base.strip_prefix("wss://") {
        format!("https://{r}")
    } else if base.starts_with("http://") || base.starts_with("https://") {
        base.to_string()
    } else {
        format!("http://{base}")
    };
    format!("{base}/api/practice")
}

/// Adds the practice address unless the user defined a variable with the same name.
pub fn add_env(env: &mut BTreeMap<String, String>, controller: &str) {
    env.entry(ENV_NAME.to_string())
        .or_insert_with(|| url(controller));
}

pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/practice/products", get(products))
        .route("/api/practice/products/{id}", get(product))
}

struct Slot;

impl Slot {
    fn take() -> Option<Slot> {
        // Built first, so a refused request gives its count back on drop.
        let n = IN_FLIGHT.fetch_add(1, Ordering::Relaxed);
        let slot = Slot;
        (n < MAX_IN_FLIGHT).then_some(slot)
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        IN_FLIGHT.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Answers after 20 to 79 ms, so the charts have something to show.
async fn answer(body: serde_json::Value, status: StatusCode) -> Response {
    let Some(_slot) = Slot::take() else {
        tokio::time::sleep(Duration::from_secs(1)).await;
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "The practice server only takes small tests" })),
        )
            .into_response();
    };
    let n = SERVED.fetch_add(1, Ordering::Relaxed);
    tokio::time::sleep(Duration::from_millis(20 + n.wrapping_mul(37) % 60)).await;
    (status, Json(body)).into_response()
}

fn item(id: u64) -> serde_json::Value {
    json!({ "id": id, "name": format!("Product {id}"), "price": 900 + id * 100 })
}

async fn products() -> Response {
    let items: Vec<_> = (1..=10).map(item).collect();
    answer(json!({ "items": items }), StatusCode::OK).await
}

async fn product(Path(id): Path<u64>) -> Response {
    if (1..=10).contains(&id) {
        answer(item(id), StatusCode::OK).await
    } else {
        answer(json!({ "error": "No such product" }), StatusCode::NOT_FOUND).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn practice_url_follows_the_controller_address() {
        for (from, to) in [
            (
                "http://controller:7777",
                "http://controller:7777/api/practice",
            ),
            (
                "https://lt.example.com/",
                "https://lt.example.com/api/practice",
            ),
            ("ws://10.0.0.1:7777", "http://10.0.0.1:7777/api/practice"),
            (
                "wss://lt.example.com",
                "https://lt.example.com/api/practice",
            ),
            ("localhost:7777", "http://localhost:7777/api/practice"),
        ] {
            assert_eq!(url(from), to);
        }
    }

    #[test]
    fn a_user_variable_wins() {
        let mut env = BTreeMap::from([(ENV_NAME.to_string(), "http://mine".to_string())]);
        add_env(&mut env, "http://controller:7777");
        assert_eq!(env[ENV_NAME], "http://mine");
    }
}
