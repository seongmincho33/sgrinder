//! Incremental HTTP/1.x response decoder (RFC 9112). It does no I/O: bytes go in as they
//! arrive, in pieces of any size, and it says when the response is complete.

use std::ops::Range;

/// Same limits as hyper's client.
const MAX_HEADERS: usize = 100;
const MAX_HEAD: usize = 400 * 1024;
/// A chunk-size line or the trailers after the last chunk.
const MAX_CHUNK_LINE: usize = 16 * 1024;

/// A complete response.
#[derive(Debug, Default)]
pub struct Reply {
    pub status: u16,
    /// The head as received (header names in lower case), followed by the decoded body.
    raw: Vec<u8>,
    head_len: usize,
    fields: Vec<(Range<u32>, Range<u32>)>,
}

impl Reply {
    pub fn from_parts(status: u16, headers: &hyper::HeaderMap, body: &[u8]) -> Self {
        let mut raw = Vec::new();
        let mut fields = Vec::with_capacity(headers.len());
        for (k, v) in headers {
            let start = raw.len() as u32;
            raw.extend_from_slice(k.as_str().as_bytes());
            let mid = raw.len() as u32;
            raw.extend_from_slice(v.as_bytes());
            fields.push((start..mid, mid..raw.len() as u32));
        }
        let head_len = raw.len();
        raw.extend_from_slice(body);
        Self {
            status,
            raw,
            head_len,
            fields,
        }
    }

    pub fn body(&self) -> &[u8] {
        &self.raw[self.head_len..]
    }

    /// Header names (lower case) and values, in the order received.
    pub fn headers(&self) -> impl ExactSizeIterator<Item = (&str, &[u8])> {
        let at = |r: &Range<u32>| &self.raw[r.start as usize..r.end as usize];
        self.fields
            .iter()
            .map(move |(k, v)| (std::str::from_utf8(at(k)).unwrap_or(""), at(v)))
    }

    pub fn header(&self, name: &str) -> Option<&[u8]> {
        self.headers().find(|(k, _)| *k == name).map(|(_, v)| v)
    }

    /// Whether a comma-separated header such as `Connection` contains `token`.
    fn has_token(&self, name: &str, token: &str) -> bool {
        self.headers().filter(|(k, _)| *k == name).any(|(_, v)| {
            v.split(|b| *b == b',')
                .any(|t| t.trim_ascii().eq_ignore_ascii_case(token.as_bytes()))
        })
    }
}

#[derive(Debug, PartialEq)]
enum State {
    Head,
    /// Body bytes still to come.
    Length(u64),
    ChunkSize,
    ChunkData(u64),
    /// The line end after a chunk's data.
    ChunkEnd,
    Trailers,
    /// The body ends when the server closes the connection.
    UntilClose,
    Done,
}

pub struct Decoder {
    reply: Reply,
    state: State,
    /// Chunked bodies: bytes received but not decoded yet.
    pending: Vec<u8>,
    head_request: bool,
    keep_alive: bool,
}

impl Decoder {
    /// `head_request`: the response to a HEAD request has no body, whatever it declares.
    pub fn new(head_request: bool) -> Self {
        Self {
            reply: Reply::default(),
            state: State::Head,
            pending: Vec::new(),
            head_request,
            keep_alive: true,
        }
    }

    /// Takes the next bytes. Returns true once the response is complete.
    pub fn push(&mut self, data: &[u8]) -> Result<bool, &'static str> {
        match &mut self.state {
            State::Head => {
                self.reply.raw.extend_from_slice(data);
                self.head()?;
            }
            State::Length(left) => {
                let n = (*left).min(data.len() as u64);
                self.reply.raw.extend_from_slice(&data[..n as usize]);
                *left -= n;
                self.keep_alive &= n == data.len() as u64;
                if *left == 0 {
                    self.state = State::Done;
                }
            }
            State::UntilClose => self.reply.raw.extend_from_slice(data),
            State::Done => self.keep_alive &= data.is_empty(),
            _ => {
                self.pending.extend_from_slice(data);
                self.chunks()?;
            }
        }
        Ok(self.state == State::Done)
    }

    /// The server closed the connection.
    pub fn eof(&mut self) -> Result<(), &'static str> {
        self.keep_alive = false;
        match self.state {
            State::Done | State::UntilClose => Ok(()),
            State::Head => Err("connection closed before message completed"),
            _ => Err("end of file before message length reached"),
        }
    }

    pub fn head_done(&self) -> bool {
        self.state != State::Head
    }

    /// Whether another request may be sent on the connection after this response.
    pub fn keep_alive(&self) -> bool {
        self.keep_alive
    }

    pub fn finish(self) -> Reply {
        self.reply
    }

    fn head(&mut self) -> Result<(), &'static str> {
        loop {
            let raw = &self.reply.raw;
            let mut headers = [httparse::EMPTY_HEADER; MAX_HEADERS];
            let mut head = httparse::Response::new(&mut headers);
            let len = match head.parse(raw) {
                Ok(httparse::Status::Complete(n)) => n,
                Ok(httparse::Status::Partial) if raw.len() < MAX_HEAD => return Ok(()),
                Ok(httparse::Status::Partial) => return Err("message head is too large"),
                Err(httparse::Error::TooManyHeaders) => return Err("message head is too large"),
                Err(_) => return Err("invalid HTTP response"),
            };
            let status = head.code.unwrap_or(0);
            let http11 = head.version == Some(1);
            if (100..200).contains(&status) && status != 101 {
                // Interim response such as 100 Continue; the real one follows.
                self.reply.raw.drain(..len);
                if self.reply.raw.is_empty() {
                    return Ok(());
                }
                continue;
            }
            let base = raw.as_ptr() as usize;
            let span = |s: &[u8]| {
                let start = (s.as_ptr() as usize - base) as u32;
                start..start + s.len() as u32
            };
            let fields = head
                .headers
                .iter()
                .map(|h| {
                    // An empty value may not point into the buffer.
                    let v = if h.value.is_empty() {
                        0..0
                    } else {
                        span(h.value)
                    };
                    (span(h.name.as_bytes()), v)
                })
                .collect::<Vec<_>>();
            for (name, _) in &fields {
                self.reply.raw[name.start as usize..name.end as usize].make_ascii_lowercase();
            }
            self.reply.status = status;
            self.reply.head_len = len;
            self.reply.fields = fields;
            return self.start_body(http11);
        }
    }

    /// Decides how the body is delimited (RFC 9112 section 6.3).
    fn start_body(&mut self, http11: bool) -> Result<(), &'static str> {
        let r = &self.reply;
        self.keep_alive = if http11 {
            !r.has_token("connection", "close")
        } else {
            r.has_token("connection", "keep-alive")
        };
        let received = (r.raw.len() - r.head_len) as u64;
        let coding = r
            .headers()
            .filter(|(k, _)| *k == "transfer-encoding")
            .last()
            .map(|(_, v)| v);
        self.state = if self.head_request || matches!(r.status, 101 | 204 | 304) {
            self.keep_alive &= r.status != 101;
            State::Length(0)
        } else if let Some(coding) = coding {
            if !http11 {
                return Err("unexpected transfer-encoding parsed");
            }
            let last = coding.rsplit(|b| *b == b',').next().unwrap_or(b"");
            if last.trim_ascii().eq_ignore_ascii_case(b"chunked") {
                State::ChunkSize
            } else {
                State::UntilClose
            }
        } else {
            match content_length(r)? {
                Some(n) => State::Length(n),
                None => State::UntilClose,
            }
        };
        let head_len = self.reply.head_len;
        match self.state {
            State::Length(n) => {
                let have = received.min(n);
                // Bytes after the end of the response: do not trust this connection.
                self.keep_alive &= received == have;
                self.reply.raw.truncate(head_len + have as usize);
                self.state = if have == n {
                    State::Done
                } else {
                    // Avoids regrowing for medium bodies without trusting huge claims.
                    self.reply.raw.reserve((n - have).min(1 << 20) as usize);
                    State::Length(n - have)
                };
            }
            State::ChunkSize => {
                self.pending = self.reply.raw.split_off(head_len);
                self.chunks()?;
            }
            _ => self.keep_alive = false,
        }
        Ok(())
    }

    fn chunks(&mut self) -> Result<(), &'static str> {
        let mut at = 0;
        loop {
            let rest = &self.pending[at..];
            match self.state {
                State::ChunkSize => match httparse::parse_chunk_size(rest) {
                    Ok(httparse::Status::Complete((n, size))) => {
                        at += n;
                        self.state = if size == 0 {
                            State::Trailers
                        } else {
                            State::ChunkData(size)
                        };
                    }
                    Ok(httparse::Status::Partial) if rest.len() < MAX_CHUNK_LINE => break,
                    _ => return Err("invalid chunk size"),
                },
                State::ChunkData(left) => {
                    let n = left.min(rest.len() as u64);
                    self.reply.raw.extend_from_slice(&rest[..n as usize]);
                    at += n as usize;
                    if n < left {
                        self.state = State::ChunkData(left - n);
                        break;
                    }
                    self.state = State::ChunkEnd;
                }
                State::ChunkEnd => {
                    if rest.len() < 2 {
                        break;
                    }
                    if &rest[..2] != b"\r\n" {
                        return Err("invalid chunk end");
                    }
                    at += 2;
                    self.state = State::ChunkSize;
                }
                State::Trailers => match rest.iter().position(|b| *b == b'\n') {
                    Some(end) => {
                        at += end + 1;
                        if matches!(&rest[..end], b"" | b"\r") {
                            self.state = State::Done;
                        }
                    }
                    None if rest.len() < MAX_CHUNK_LINE => break,
                    None => return Err("trailers are too large"),
                },
                _ => {
                    self.keep_alive &= rest.is_empty();
                    break;
                }
            }
        }
        self.pending.drain(..at);
        Ok(())
    }
}

/// `Content-Length`, which may be repeated only with the same value.
fn content_length(r: &Reply) -> Result<Option<u64>, &'static str> {
    let mut found = None;
    for (_, v) in r.headers().filter(|(k, _)| *k == "content-length") {
        for part in v.split(|b| *b == b',') {
            let part = part.trim_ascii();
            // `parse` alone would accept a leading "+".
            let n = std::str::from_utf8(part)
                .ok()
                .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or("invalid content-length parsed")?;
            if found.is_some_and(|f| f != n) {
                return Err("invalid content-length parsed");
            }
            found = Some(n);
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Decodes `wire` in pieces of every size and checks that all give the same result:
    /// (status, body, keep_alive), or the error.
    fn decode(wire: &[u8], head_request: bool) -> Result<(u16, String, bool), &'static str> {
        let run = |size: usize| {
            let mut d = Decoder::new(head_request);
            let mut done = false;
            for piece in wire.chunks(size) {
                done = d.push(piece)?;
            }
            if !done {
                d.eof()?;
            }
            let keep = d.keep_alive();
            let r = d.finish();
            Ok((
                r.status,
                String::from_utf8_lossy(r.body()).into_owned(),
                keep,
            ))
        };
        let whole = run(wire.len().max(1));
        for size in 1..wire.len() {
            assert_eq!(run(size), whole, "in pieces of {size} bytes");
        }
        whole
    }

    fn ok(status: u16, body: &str, keep: bool) -> Result<(u16, String, bool), &'static str> {
        Ok((status, body.to_string(), keep))
    }

    #[test]
    fn content_length_bodies() {
        let d = |s: &str| decode(s.as_bytes(), false);
        assert_eq!(
            d("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello"),
            ok(200, "hello", true)
        );
        assert_eq!(
            d("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n"),
            ok(200, "", true)
        );
        assert_eq!(
            d("HTTP/1.1 200\r\nContent-Length: 2, 2\r\n\r\nhi"),
            ok(200, "hi", true)
        );
        // More bytes than announced: the response is fine, the connection is not.
        assert_eq!(
            d("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi!"),
            ok(200, "hi", false)
        );
        for bad in ["x", "-1", "+1", "", "1, 2", "99999999999999999999"] {
            let wire = format!("HTTP/1.1 200 OK\r\nContent-Length: {bad}\r\n\r\nhi");
            assert!(d(&wire).is_err(), "{bad}");
        }
        assert!(d("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhel").is_err());
        assert!(d("HTTP/1.1 200 OK\r\nContent-Le").is_err());
        assert!(d("SSH-2.0-OpenSSH_9.6\r\n").is_err());
    }

    #[test]
    fn chunked_bodies() {
        let d = |s: &str| decode(s.as_bytes(), false);
        let head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";
        assert_eq!(
            d(&format!(
                "{head}5\r\nhello\r\n6;ext=1\r\n world\r\n0\r\n\r\n"
            )),
            ok(200, "hello world", true)
        );
        assert_eq!(
            d(&format!("{head}1\r\nx\r\n0\r\nX-Sum: 1\r\nX-B: 2\r\n\r\n")),
            ok(200, "x", true)
        );
        assert_eq!(d(&format!("{head}0\r\n\r\n")), ok(200, "", true));
        // Transfer-Encoding wins over Content-Length.
        assert_eq!(
            d("HTTP/1.1 200 OK\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nhi\r\n0\r\n\r\n"),
            ok(200, "hi", true)
        );
        assert!(d(&format!("{head}5\r\nhello")).is_err());
        assert!(d(&format!("{head}5\r\nhelloXX0\r\n\r\n")).is_err());
        assert!(d(&format!("{head}zz\r\n")).is_err());
    }

    #[test]
    fn connection_reuse_and_bodies_until_close() {
        let d = |s: &str| decode(s.as_bytes(), false);
        assert_eq!(
            d("HTTP/1.1 200 OK\r\n\r\nall of it"),
            ok(200, "all of it", false)
        );
        assert_eq!(
            d("HTTP/1.1 200 OK\r\nConnection: x, Close\r\nContent-Length: 1\r\n\r\na"),
            ok(200, "a", false)
        );
        assert_eq!(
            d("HTTP/1.0 200 OK\r\nContent-Length: 1\r\n\r\na"),
            ok(200, "a", false)
        );
        assert_eq!(
            d("HTTP/1.0 200 OK\r\nConnection: keep-alive\r\nContent-Length: 1\r\n\r\na"),
            ok(200, "a", true)
        );
    }

    #[test]
    fn responses_without_a_body() {
        assert_eq!(
            decode(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n", true),
            ok(200, "", true)
        );
        for status in [204, 304] {
            let wire = format!("HTTP/1.1 {status} X\r\nContent-Length: 5\r\n\r\n");
            assert_eq!(decode(wire.as_bytes(), false), ok(status, "", true));
        }
        assert_eq!(
            decode(
                b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\nok",
                false
            ),
            ok(201, "ok", true)
        );
    }

    #[test]
    fn headers_are_lower_case_and_ordered() {
        let mut d = Decoder::new(false);
        assert!(d
            .push(b"HTTP/1.1 200 OK\r\nX-A: 1\r\nSet-Cookie: a=B\r\nx-empty:\r\nSET-COOKIE: c=D \r\ncontent-length: 0\r\n\r\n")
            .unwrap());
        let r = d.finish();
        let h: Vec<_> = r
            .headers()
            .map(|(k, v)| (k, std::str::from_utf8(v).unwrap()))
            .collect();
        assert_eq!(
            h,
            [
                ("x-a", "1"),
                ("set-cookie", "a=B"),
                ("x-empty", ""),
                ("set-cookie", "c=D"),
                ("content-length", "0"),
            ]
        );
        assert_eq!(r.header("set-cookie"), Some(&b"a=B"[..]));
    }
}
