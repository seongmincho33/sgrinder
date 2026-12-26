//! Address helpers for nearby-server discovery: the agent's own networks, and the
//! limits every scan range must meet (private IPv4 only, at most 1024 addresses).

use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};

/// Smallest prefix a scan may use: /22 = 1024 addresses.
pub const MIN_PREFIX: u8 = 22;
/// Prefix suggested for a scan when the agent's own network is larger.
pub const SUGGESTED_PREFIX: u8 = 24;

/// One IPv4 address of an agent's network interface.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct NetInfo {
    pub iface: String,
    /// The agent's own address on this interface.
    pub addr: String,
    /// The interface's network, e.g. `10.0.1.0/24`.
    pub cidr: String,
    /// What a scan from here should cover by default (the network, cut down to /24).
    pub suggested: String,
    /// A private range (10/8, 172.16/12, 192.168/16) that may be scanned.
    pub private: bool,
    /// Looks like a container network (Docker bridge): the host's own network is not visible.
    pub container: bool,
}

/// An IPv4 range `net/prefix` with the host bits cleared.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cidr {
    pub net: Ipv4Addr,
    pub prefix: u8,
}

impl Cidr {
    pub fn new(addr: Ipv4Addr, prefix: u8) -> Self {
        let mask = mask(prefix);
        Self {
            net: Ipv4Addr::from(u32::from(addr) & mask),
            prefix,
        }
    }

    pub fn parse(s: &str) -> Result<Self, String> {
        let s = s.trim();
        let (ip, prefix) = match s.split_once('/') {
            Some((ip, p)) => (
                ip,
                p.parse::<u8>()
                    .map_err(|_| format!("The range has an invalid prefix: {s}"))?,
            ),
            None => (s, 32),
        };
        let ip: Ipv4Addr = ip
            .parse()
            .map_err(|_| format!("Not an IPv4 range: {s} (for example 10.0.1.0/24)"))?;
        if prefix > 32 {
            return Err(format!("The range has an invalid prefix: {s}"));
        }
        Ok(Self::new(ip, prefix))
    }

    pub fn size(&self) -> u64 {
        1u64 << (32 - self.prefix as u32)
    }

    pub fn contains(&self, ip: Ipv4Addr) -> bool {
        u32::from(ip) & mask(self.prefix) == u32::from(self.net)
    }

    /// Addresses a scan probes: without the network and broadcast address when the
    /// range is large enough to have them.
    pub fn hosts(&self) -> impl Iterator<Item = Ipv4Addr> {
        let base = u32::from(self.net) as u64;
        let n = self.size();
        let (first, last) = if self.prefix <= 30 {
            (1, n - 1)
        } else {
            (0, n)
        };
        (first..last).map(move |i| Ipv4Addr::from((base + i) as u32))
    }

    pub fn host_count(&self) -> u64 {
        if self.prefix <= 30 {
            self.size() - 2
        } else {
            self.size()
        }
    }
}

impl std::fmt::Display for Cidr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.net, self.prefix)
    }
}

fn mask(prefix: u8) -> u32 {
    if prefix == 0 {
        0
    } else {
        u32::MAX << (32 - prefix as u32)
    }
}

const PRIVATE: [(Ipv4Addr, u8); 3] = [
    (Ipv4Addr::new(10, 0, 0, 0), 8),
    (Ipv4Addr::new(172, 16, 0, 0), 12),
    (Ipv4Addr::new(192, 168, 0, 0), 16),
];

/// Whether the whole range lies inside one private (RFC 1918) block.
pub fn is_private(c: &Cidr) -> bool {
    PRIVATE
        .iter()
        .any(|(net, p)| c.prefix >= *p && Cidr::new(*net, *p).contains(c.net))
}

/// Checks a range a user or a tool asked to scan. Both the controller and the agent
/// apply it, so an old or modified controller cannot make an agent scan the internet.
pub fn check_scan_range(s: &str) -> Result<Cidr, String> {
    let c = Cidr::parse(s)?;
    // Unit tests scan a server on loopback.
    if cfg!(test) && c.net.is_loopback() && c.prefix == 32 {
        return Ok(c);
    }
    if !is_private(&c) {
        return Err(format!(
            "{c} is not a private range. Scans are only allowed inside 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16"
        ));
    }
    if c.prefix < MIN_PREFIX {
        return Err(format!(
            "{c} is too large ({} addresses). Use a range no larger than /{MIN_PREFIX} (1024)",
            c.size()
        ));
    }
    Ok(c)
}

/// The agent's IPv4 networks, as seen from inside its process.
pub fn local_networks() -> Vec<NetInfo> {
    let in_container = std::path::Path::new("/.dockerenv").exists()
        || std::path::Path::new("/run/.containerenv").exists();
    let Ok(nets) = sysinfo::Networks::new_with_refreshed_list() else {
        return vec![];
    };
    let mut out = vec![];
    for (name, data) in nets.iter() {
        for n in data.ip_networks() {
            let IpAddr::V4(addr) = n.addr else { continue };
            if addr.is_loopback() || addr.is_link_local() || n.prefix == 0 || n.prefix > 32 {
                continue;
            }
            out.push(describe(
                &name.to_string_lossy(),
                addr,
                n.prefix,
                in_container,
            ));
        }
    }
    out.sort_by(|a, b| {
        (!a.private, a.container, &a.iface).cmp(&(!b.private, b.container, &b.iface))
    });
    out
}

pub fn describe(iface: &str, addr: Ipv4Addr, prefix: u8, in_container: bool) -> NetInfo {
    let net = Cidr::new(addr, prefix);
    let suggested = Cidr::new(addr, prefix.max(SUGGESTED_PREFIX));
    let docker_like = iface.starts_with("docker")
        || iface.starts_with("br-")
        || iface.starts_with("veth")
        || iface.starts_with("cni")
        || iface.starts_with("flannel");
    NetInfo {
        iface: iface.to_string(),
        addr: addr.to_string(),
        cidr: net.to_string(),
        suggested: suggested.to_string(),
        private: is_private(&suggested),
        // Inside a container on a bridge network the interface is a 172.16/12 address
        // that only reaches other containers.
        container: docker_like
            || (in_container && Cidr::new(Ipv4Addr::new(172, 16, 0, 0), 12).contains(addr)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalises() {
        let c = Cidr::parse("10.0.1.7/24").unwrap();
        assert_eq!(c.to_string(), "10.0.1.0/24");
        assert_eq!(c.host_count(), 254);
        assert_eq!(c.hosts().next(), Some(Ipv4Addr::new(10, 0, 1, 1)));
        assert_eq!(c.hosts().last(), Some(Ipv4Addr::new(10, 0, 1, 254)));
        assert_eq!(Cidr::parse("10.0.1.7").unwrap().hosts().count(), 1);
    }

    #[test]
    fn only_small_private_ranges_may_be_scanned() {
        assert!(check_scan_range("10.0.1.0/24").is_ok());
        assert!(check_scan_range("192.168.0.0/22").is_ok());
        assert!(check_scan_range("172.31.5.0/24").is_ok());
        assert!(check_scan_range("10.0.0.0/16").is_err());
        assert!(check_scan_range("8.8.8.0/24").is_err());
        assert!(check_scan_range("172.32.0.0/24").is_err());
        assert!(check_scan_range("nope").is_err());
    }

    #[test]
    fn suggests_a_24_inside_a_big_vpc_network() {
        let n = describe("eth0", Ipv4Addr::new(10, 0, 1, 8), 16, false);
        assert_eq!(n.cidr, "10.0.0.0/16");
        assert_eq!(n.suggested, "10.0.1.0/24");
        assert!(n.private && !n.container);
        let d = describe("eth0", Ipv4Addr::new(172, 18, 0, 3), 16, true);
        assert!(d.container);
    }
}
