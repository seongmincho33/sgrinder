//! Cookies of one vuser. Like a browser, a vuser sends back what servers set, so a login
//! in `init` holds for the following requests without any code in the script.

use super::{lock, Reply};
use hyper::header::HeaderValue;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::Url;
use std::sync::Mutex;

/// Empty until a server sets the first cookie, so tests without cookies pay nothing.
#[derive(Default)]
pub struct Cookies(Mutex<Option<Jar>>);

impl Cookies {
    /// Takes the `Set-Cookie` headers of a response.
    pub fn store(&self, reply: &Reply, url: &Url) {
        let mut set = reply
            .headers()
            .filter(|(k, _)| *k == "set-cookie")
            .filter_map(|(_, v)| HeaderValue::from_bytes(v).ok())
            .peekable();
        if set.peek().is_none() {
            return;
        }
        let set: Vec<HeaderValue> = set.collect();
        self.set_cookies(&mut set.iter(), url);
    }

    pub fn clear(&self) {
        *lock(&self.0) = None;
    }
}

/// Lets the requests that go through reqwest share the same cookies.
impl CookieStore for Cookies {
    fn set_cookies(&self, set: &mut dyn Iterator<Item = &HeaderValue>, url: &Url) {
        lock(&self.0)
            .get_or_insert_with(Jar::default)
            .set_cookies(set, url);
    }

    fn cookies(&self, url: &Url) -> Option<HeaderValue> {
        lock(&self.0).as_ref()?.cookies(url)
    }
}
