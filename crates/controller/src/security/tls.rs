//! What an HTTPS server shows about its encryption: the certificate, and whether it still
//! speaks TLS 1.0 or 1.1. Everything here is part of a normal connection.

use rustls_platform_verifier::Verifier;
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::rustls::client::danger::ServerCertVerifier;
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use tokio_rustls::rustls::{CertificateError, Error};
use tokio_rustls::TlsConnector;

const TIMEOUT: Duration = Duration::from_secs(4);
/// Versions no browser accepts any more, as (name, second byte on the wire).
const OLD: [(&str, u8); 2] = [("TLS 1.0", 1), ("TLS 1.1", 2)];

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Trust {
    Ok,
    WrongName,
    Untrusted,
    /// No certificate was seen, or it couldn't be judged.
    Unknown,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TlsFacts {
    /// What a modern client gets. `None`: the server only speaks something older.
    pub version: Option<String>,
    /// Outdated versions that were accepted.
    pub old: Vec<String>,
    /// First and last second of the certificate, in Unix time.
    pub valid: Option<(i64, i64)>,
    pub trust: Trust,
}

/// `None`: nothing there speaks TLS.
pub async fn look(host: &str, addr: SocketAddr) -> Option<TlsFacts> {
    let host = host.trim_matches(['[', ']']);
    let mut f = TlsFacts {
        version: None,
        old: vec![],
        valid: None,
        trust: Trust::Unknown,
    };
    if let Some((version, chain)) = handshake(host, addr).await {
        f.version = version;
        f.valid = chain.first().and_then(|c| validity(c));
        f.trust = trust(host, chain).await;
    }
    for (name, minor) in OLD {
        if accepts(host, addr, minor).await {
            f.old.push(name.into());
        }
    }
    (f.version.is_some() || !f.old.is_empty()).then_some(f)
}

pub(crate) type Chain = Vec<CertificateDer<'static>>;

/// Connects like any client, but takes every certificate so that it can be looked at.
async fn handshake(host: &str, addr: SocketAddr) -> Option<(Option<String>, Chain)> {
    let config = sgrinder_engine::http::tls::config(true).ok()?;
    let name = ServerName::try_from(host.to_string()).ok()?;
    let connect = async {
        let tcp = TcpStream::connect(addr).await.ok()?;
        TlsConnector::from(Arc::new(config))
            .connect(name, tcp)
            .await
            .ok()
    };
    let stream = tokio::time::timeout(TIMEOUT, connect).await.ok()??;
    let (_, c) = stream.get_ref();
    let version = c.protocol_version().map(|v| format!("{v:?}"));
    Some((version, c.peer_certificates().unwrap_or_default().to_vec()))
}

/// Asks the operating system's list of trusted authorities.
pub(crate) async fn trust(host: &str, chain: Chain) -> Trust {
    let host = host.to_string();
    let judge = move || {
        let (leaf, rest) = chain.split_first()?;
        let verifier = Verifier::new(Arc::new(aws_lc_rs::default_provider())).ok()?;
        let name = ServerName::try_from(host).ok()?;
        let res = verifier.verify_server_cert(leaf, rest, &name, &[], UnixTime::now());
        Some(match res {
            Ok(_) => Trust::Ok,
            Err(Error::InvalidCertificate(
                CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. },
            )) => Trust::WrongName,
            Err(Error::InvalidCertificate(_)) => Trust::Untrusted,
            Err(_) => Trust::Unknown,
        })
    };
    // Reading the system's list touches files.
    let judged = tokio::task::spawn_blocking(judge).await;
    judged.ok().flatten().unwrap_or(Trust::Unknown)
}

/// Offers only one old version and sees whether the server goes along. The connection
/// ends after its first answer.
async fn accepts(host: &str, addr: SocketAddr, minor: u8) -> bool {
    let ask = async {
        let mut s = TcpStream::connect(addr).await.ok()?;
        s.write_all(&client_hello(host, minor)).await.ok()?;
        // Record header (5), handshake type (1), length (3), chosen version (2).
        let mut b = [0u8; 11];
        s.read_exact(&mut b).await.ok()?;
        Some(b[0] == 22 && b[5] == 2 && b[9..11] == [3, minor])
    };
    matches!(tokio::time::timeout(TIMEOUT, ask).await, Ok(Some(true)))
}

/// The first message of a TLS 1.0 or 1.1 connection, with the ciphers clients of that
/// time offered.
fn client_hello(host: &str, minor: u8) -> Vec<u8> {
    fn sized(b: &[u8]) -> Vec<u8> {
        let mut v = (b.len() as u16).to_be_bytes().to_vec();
        v.extend(b);
        v
    }
    const CIPHERS: [u16; 9] = [
        0xc00a, 0xc009, 0xc014, 0xc013, 0x0039, 0x0033, 0x0035, 0x002f, 0x000a,
    ];
    let mut ext = vec![];
    // Bare addresses are not sent as a server name.
    if host.parse::<std::net::IpAddr>().is_err() {
        let entry = [&[0u8][..], &sized(host.as_bytes())].concat();
        ext.extend([0, 0]);
        ext.extend(sized(&sized(&entry)));
    }
    // Curves x25519, P-256 and P-384, uncompressed points.
    ext.extend([0, 10, 0, 8, 0, 6, 0, 29, 0, 23, 0, 24]);
    ext.extend([0, 11, 0, 2, 1, 0]);

    let mut body = vec![3, minor];
    // Nothing is encrypted with it, since the connection ends before that.
    let random = crate::agent_key::random();
    let mut random = random.into_bytes();
    random.resize(32, 0);
    body.extend(random);
    body.push(0);
    let ciphers: Vec<u8> = CIPHERS.iter().flat_map(|c| c.to_be_bytes()).collect();
    body.extend(sized(&ciphers));
    body.extend([1, 0]);
    body.extend(sized(&ext));

    let mut msg = vec![1];
    msg.extend(&(body.len() as u32).to_be_bytes()[1..]);
    msg.extend(body);
    let mut record = vec![22, 3, 1];
    record.extend(sized(&msg));
    record
}

/// Splits one DER element off: (tag, content, rest).
fn der(b: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, b) = b.split_first()?;
    let (&first, mut b) = b.split_first()?;
    let len = if first < 0x80 {
        first as usize
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 || b.len() < n {
            return None;
        }
        let (l, rest) = b.split_at(n);
        b = rest;
        l.iter().fold(0usize, |a, x| (a << 8) | *x as usize)
    };
    (b.len() >= len).then(|| (tag, &b[..len], &b[len..]))
}

/// First and last second a certificate is valid.
pub(crate) fn validity(cert: &[u8]) -> Option<(i64, i64)> {
    let (_, cert, _) = der(cert)?;
    let (_, mut tbs, _) = der(cert)?;
    // An optional version, then serial number, signature algorithm and issuer.
    if der(tbs)?.0 == 0xa0 {
        tbs = der(tbs)?.2;
    }
    for _ in 0..3 {
        tbs = der(tbs)?.2;
    }
    let (_, dates, _) = der(tbs)?;
    let (tag, from, rest) = der(dates)?;
    let (tag2, to, _) = der(rest)?;
    Some((time(tag, from)?, time(tag2, to)?))
}

/// `YYMMDDHHMMSSZ` (tag 23) or `YYYYMMDDHHMMSSZ` (tag 24).
fn time(tag: u8, b: &[u8]) -> Option<i64> {
    let s = std::str::from_utf8(b).ok()?.strip_suffix('Z')?;
    if !s.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let (year, s) = match (tag, s.len()) {
        (23, 12) => {
            let y: i64 = s[..2].parse().ok()?;
            (if y < 50 { 2000 + y } else { 1900 + y }, &s[2..])
        }
        (24, 14) => (s[..4].parse().ok()?, &s[4..]),
        _ => return None,
    };
    let n = |i: usize| s[i..i + 2].parse::<i64>().ok();
    let (month, day) = (n(0)?, n(2)?);
    // Days since 1970, counting years from March so that a leap day comes last.
    let y = if month <= 2 { year - 1 } else { year };
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days =
        y * 365 + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + of_year - 719_468;
    Some(days * 86_400 + n(4)? * 3600 + n(6)? * 60 + n(8)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_dates() {
        assert_eq!(time(23, b"700101000000Z"), Some(0));
        assert_eq!(time(24, b"20240229120000Z"), Some(1_709_208_000));
        assert_eq!(time(23, b"261231235959Z"), Some(1_798_761_599));
        assert_eq!(time(23, b"nonsense"), None);
        assert_eq!(time(23, "1é1101000000Z".as_bytes()), None);
    }

    #[test]
    fn reads_the_validity_of_a_certificate() {
        let cert = include_bytes!("../../../engine/tests/tls/cert.der");
        let (from, to) = validity(cert).unwrap();
        assert!(from < to, "{from} {to}");
        // A damaged certificate is no reason to fail.
        for n in 0..cert.len().min(200) {
            let _ = validity(&cert[..n]);
        }
    }

    #[tokio::test]
    async fn a_server_that_answers_an_old_version_is_noticed() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let mut b = [0u8; 11];
                if s.read_exact(&mut b).await.is_err() {
                    continue;
                }
                // Agrees to TLS 1.0 and answers everything else with an alert.
                let hello = [22, 3, 1, 0, 70, 2, 0, 0, 66, 3, 1, 0];
                let alert = [21, 3, 1, 0, 2, 2, 70];
                let answer: &[u8] = if b[9..11] == [3, 1] { &hello } else { &alert };
                let _ = s.write_all(answer).await;
            }
        });
        let f = look("localhost", addr).await.unwrap();
        assert_eq!(f.old, ["TLS 1.0"]);
        assert_eq!((f.version, f.trust), (None, Trust::Unknown));
    }
}
