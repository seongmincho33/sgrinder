//! The system's name lookup, with the time it finished.
//!
//! The connector looks up the name and connects in one step. To tell the two apart, the
//! task that connects leaves a place for the time, and the resolver, which runs inside
//! that task, fills it in.

use hyper_util::client::legacy::connect::dns::{GaiAddrs, GaiResolver, Name};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::task::{Context, Poll};
use std::time::Instant;
use tower_service::Service;

tokio::task_local! {
    static RESOLVED: Arc<OnceLock<Instant>>;
}

/// Runs `connect` and puts the time its name lookup finished into `resolved`. A lookup
/// that fails leaves it empty.
pub async fn timed<F: Future>(resolved: Arc<OnceLock<Instant>>, connect: F) -> F::Output {
    RESOLVED.scope(resolved, connect).await
}

#[derive(Clone)]
pub struct Resolver(GaiResolver);

impl Default for Resolver {
    fn default() -> Self {
        Self(GaiResolver::new())
    }
}

impl Service<Name> for Resolver {
    type Response = GaiAddrs;
    type Error = std::io::Error;
    type Future = Pin<Box<dyn Future<Output = std::io::Result<GaiAddrs>> + Send>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        self.0.poll_ready(cx)
    }

    fn call(&mut self, name: Name) -> Self::Future {
        let lookup = self.0.call(name);
        Box::pin(async move {
            let found = lookup.await?;
            let _ = RESOLVED.try_with(|r| r.set(Instant::now()));
            Ok(found)
        })
    }
}
