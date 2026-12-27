//! Address helpers for nearby-server discovery: the agent's own networks, and the
//! limits every scan range must meet (private IPv4 only, at most 1024 addresses).

use super::Reach;
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;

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

    /// The network or broadcast address, which no device has.
    pub fn is_edge(&self, ip: Ipv4Addr) -> bool {
        let offset = (u32::from(ip) & !mask(self.prefix)) as u64;
        self.prefix <= 30 && (offset == 0 || offset == self.size() - 1)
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

/// Asks Amazon which address this request came from. It is the address the whole network
/// shows to the internet (or that of a VPN). `None`: no answer, or not an address.
pub async fn public_address() -> Option<IpAddr> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let mut r = client
        .get("https://checkip.amazonaws.com")
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    parse_address(&r.chunk().await.ok()??)
}

/// Anything but one bare address, such as the login page of a public Wi-Fi, is no answer.
fn parse_address(body: &[u8]) -> Option<IpAddr> {
    std::str::from_utf8(body).ok()?.trim().parse().ok()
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

/// Whether the agent is in a container with a network of its own.
fn in_container() -> bool {
    let container = Path::new("/.dockerenv").exists() || Path::new("/run/.containerenv").exists();
    container && !on_host_network(Path::new("/sys/class/net"))
}

/// Whether a container shares the network of the computer that runs it (`--network host`).
/// Only there does it see real network cards, or the bridge Docker made. The interface of
/// a container network is purely virtual.
fn on_host_network(interfaces: &Path) -> bool {
    interfaces.join("docker0").exists()
        || std::fs::read_dir(interfaces)
            .into_iter()
            .flatten()
            .flatten()
            .any(|i| i.path().join("device").exists())
}

/// Whether a host name or address means the computer that uses it.
pub fn is_loopback(host: &str) -> bool {
    let h = host.trim_matches(['[', ']']).trim_end_matches('.');
    match h.parse::<IpAddr>() {
        Ok(ip) => ip.to_canonical().is_loopback(),
        Err(_) => {
            let h = h.to_ascii_lowercase();
            h == "localhost" || h.ends_with(".localhost")
        }
    }
}

/// Name under which Docker makes the computer that runs it reachable from a container.
const DOCKER_HOST: &str = "host.docker.internal";

/// Where an agent looks from: its own addresses, and how to reach the computer it runs on.
/// Worked out by the agent alone. A controller can ask for "this computer" but never
/// says which address that is.
#[derive(Clone, Debug, Default)]
pub struct Vantage {
    pub networks: Vec<NetInfo>,
    /// The agent's own addresses.
    pub own: Vec<Ipv4Addr>,
    /// Addresses of the computer the agent runs on. Empty when it can't be reached.
    pub computer: Vec<Ipv4Addr>,
    /// The agent is in a container and `computer` is the machine running Docker.
    pub docker_host: bool,
}

impl Vantage {
    pub async fn detect() -> Self {
        let networks = local_networks();
        let real = networks.iter().any(|n| n.private && !n.container);
        let docker_host = if in_container() && !real {
            Some(lookup_docker_host().await)
        } else {
            None
        };
        Self::new(networks, docker_host)
    }

    /// `docker_host`: `None` outside a container, else what the lookup returned.
    pub fn new(networks: Vec<NetInfo>, docker_host: Option<Option<Ipv4Addr>>) -> Self {
        let own: Vec<Ipv4Addr> = networks
            .iter()
            .filter_map(|n| n.addr.parse().ok())
            .collect();
        let computer = match docker_host {
            Some(host) => host
                .filter(|ip| is_private(&Cidr::new(*ip, 32)))
                .into_iter()
                .collect(),
            None => std::iter::once(Ipv4Addr::LOCALHOST)
                .chain(
                    networks
                        .iter()
                        .filter(|n| n.private && !n.container)
                        .filter_map(|n| n.addr.parse().ok()),
                )
                .collect(),
        };
        Self {
            networks,
            own,
            computer,
            docker_host: docker_host.is_some(),
        }
    }

    /// What a person means by `localhost`: the computer, not the container an agent may be
    /// in. `None`: the agent can't reach its computer.
    pub fn localhost(&self) -> Option<IpAddr> {
        if self.docker_host {
            self.computer.first().copied().map(IpAddr::V4)
        } else {
            Some(Ipv4Addr::LOCALHOST.into())
        }
    }

    /// Whether the address is on a container network the agent is part of.
    pub fn is_container_net(&self, ip: Ipv4Addr) -> bool {
        self.networks
            .iter()
            .filter(|n| n.container)
            .filter_map(|n| Cidr::parse(&n.cidr).ok())
            .any(|c| c.contains(ip))
    }

    /// Who can reach a service at this address.
    pub fn reach(&self, ip: Ipv4Addr) -> Reach {
        if ip.is_loopback() {
            Reach::LocalOnly
        } else if self.docker_host && self.computer.contains(&ip) {
            Reach::DockerHost
        } else if self.is_container_net(ip) {
            Reach::Docker
        } else {
            Reach::Network
        }
    }
}

async fn lookup_docker_host() -> Option<Ipv4Addr> {
    let found = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        tokio::net::lookup_host((DOCKER_HOST, 0)),
    )
    .await
    .ok()?
    .ok()?;
    found
        .filter_map(|a| match a.ip() {
            IpAddr::V4(ip) => Some(ip),
            IpAddr::V6(_) => None,
        })
        .next()
}

/// The agent's IPv4 networks, as seen from inside its process.
pub fn local_networks() -> Vec<NetInfo> {
    let in_container = in_container();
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
    fn loopback_hosts() {
        for h in [
            "localhost",
            "LOCALHOST.",
            "app.localhost",
            "127.0.0.1",
            "127.1.2.3",
            "[::1]",
            "::ffff:127.0.0.1",
        ] {
            assert!(is_loopback(h), "{h}");
        }
        for h in ["localhost.example.com", "192.168.0.7", "mylocalhost", ""] {
            assert!(!is_loopback(h), "{h}");
        }
    }

    #[test]
    fn this_computer_is_worked_out_from_where_the_agent_runs() {
        let lan = describe("en0", Ipv4Addr::new(192, 168, 0, 5), 24, false);
        let docker = describe("docker0", Ipv4Addr::new(172, 17, 0, 1), 16, false);
        let v = Vantage::new(vec![lan, docker], None);
        assert_eq!(
            v.computer,
            [Ipv4Addr::LOCALHOST, Ipv4Addr::new(192, 168, 0, 5)]
        );
        assert!(v.is_container_net(Ipv4Addr::new(172, 17, 0, 9)));
        assert!(!v.is_container_net(Ipv4Addr::new(192, 168, 0, 9)));

        let inside = vec![describe("eth0", Ipv4Addr::new(172, 18, 0, 3), 16, true)];
        let host = Ipv4Addr::new(192, 168, 65, 254);
        let v = Vantage::new(inside.clone(), Some(Some(host)));
        assert_eq!(v.computer, [host]);
        assert_eq!(v.localhost(), Some(host.into()));
        assert!(v.docker_host);
        // A public answer to the lookup is never scanned.
        let v = Vantage::new(inside.clone(), Some(Some(Ipv4Addr::new(8, 8, 8, 8))));
        assert!(v.computer.is_empty());
        assert_eq!(Vantage::default().localhost(), "127.0.0.1".parse().ok());
        assert!(Vantage::new(inside, Some(None)).localhost().is_none());
    }

    #[test]
    fn a_container_on_the_hosts_network_is_told_from_one_on_its_own() {
        let dir = std::env::temp_dir().join(format!("sgrinder-net-{}", std::process::id()));
        let add = |p: &str| std::fs::create_dir_all(dir.join(p)).unwrap();
        add("lo");
        add("eth0");
        assert!(!on_host_network(&dir));
        // A network card, for example on a cloud server in 172.31.0.0/16.
        add("ens5/device");
        assert!(on_host_network(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
        // No card is known, but Docker's own bridge is only visible outside.
        add("docker0");
        assert!(on_host_network(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(!on_host_network(&dir));
    }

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
    fn only_a_bare_address_counts_as_the_public_one() {
        assert_eq!(
            parse_address(b"203.0.113.7\n"),
            Some("203.0.113.7".parse().unwrap())
        );
        assert_eq!(parse_address(b"<html>Please log in</html>"), None);
        assert_eq!(parse_address(b""), None);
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
