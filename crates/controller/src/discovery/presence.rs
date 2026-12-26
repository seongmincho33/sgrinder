//! Which addresses have a device on them, and which of its doors look blocked.
//!
//! No packet is sent for this. It only reads what the port check left behind: a device
//! that refused a connection is switched on, and a device on the same network segment
//! had to say its hardware address before anything could be sent to it, which the
//! agent's own computer remembers (its ARP table). A device that a network keeps apart
//! from the agent, or that stays silent, can't be told from an empty address. Those are
//! counted as unknown, never as "nothing there", and there is no attempt to get around it.
//!
//! Hardware addresses stay on the agent: they identify a person's device.

use super::net::{Cidr, Vantage};
use super::{Device, Evidence, Known, Presence};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::ErrorKind;
use std::net::Ipv4Addr;
use std::time::Duration;

/// An entry left over from a device that is gone needs this long to be noticed by the
/// operating system after the first packet to that address.
pub const SETTLE: Duration = Duration::from_secs(10);
/// So many addresses behind one hardware address means a router answers for others.
const SHARED_MAC: usize = 3;
/// From this many addresses on, "nearly everyone refuses" is a firewall answering for
/// addresses that may be empty.
const CROWD: usize = 16;

/// How an address answered one connection attempt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    Open,
    /// "Nothing listens here": the device is on and the way to it is free.
    Refused,
    /// "No way" or "not allowed", said by a firewall or a router (ICMP unreachable).
    Unreachable,
    /// Nothing came back in time.
    Silent,
}

impl Answer {
    pub fn of(r: &Result<std::io::Result<tokio::net::TcpStream>, impl Sized>) -> Self {
        match r {
            Ok(Ok(_)) => Self::Open,
            Ok(Err(e)) => match e.kind() {
                ErrorKind::ConnectionRefused => Self::Refused,
                ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable => Self::Unreachable,
                _ => Self::Silent,
            },
            Err(_) => Self::Silent,
        }
    }
}

/// The answer of every port that was asked.
pub type Answers = HashMap<Ipv4Addr, BTreeMap<u16, Answer>>;

/// Works out which addresses have a device, and which of their doors look blocked.
pub fn look(
    hosts: &[Ipv4Addr],
    answers: &Answers,
    neighbors: &BTreeSet<Ipv4Addr>,
    from: &Vantage,
) -> Presence {
    let others: Vec<Ipv4Addr> = hosts
        .iter()
        .copied()
        .filter(|ip| !from.computer.contains(ip) && !from.own.contains(ip))
        .collect();
    let ports = |ip: &Ipv4Addr, want: Answer| -> Vec<u16> {
        let all = answers.get(ip).into_iter().flatten();
        all.filter(|(_, a)| **a == want).map(|(p, _)| *p).collect()
    };
    // Docker Desktop passes connections on itself and may refuse for an address that is
    // empty, so a container only trusts a refusal when every port gave an answer.
    let relayed = |ip: &Ipv4Addr| from.docker_host && !from.is_container_net(*ip);
    let refused: HashSet<Ipv4Addr> = others
        .iter()
        .copied()
        .filter(|ip| {
            !ports(ip, Answer::Refused).is_empty()
                && (!relayed(ip)
                    || (ports(ip, Answer::Silent).is_empty()
                        && ports(ip, Answer::Unreachable).is_empty()))
        })
        .collect();
    let limit = if others.iter().any(relayed) { 50 } else { 80 };
    let unreliable = others.len() >= CROWD && refused.len() * 100 >= others.len() * limit;

    let link = on_link(&others, from);
    let mut p = Presence {
        on_link: !others.is_empty() && link.len() == others.len(),
        unreliable,
        ..Default::default()
    };
    for ip in others {
        let evidence = if !ports(&ip, Answer::Open).is_empty() {
            Evidence::Open
        } else if refused.contains(&ip) && !unreliable {
            Evidence::Refused
        } else if neighbors.contains(&ip) {
            Evidence::Neighbor
        } else {
            p.unknown += 1;
            // On its own network the agent's computer says this itself when nobody
            // answers, so only an answer from further away means something.
            if !link.contains(&ip) && !relayed(&ip) && !ports(&ip, Answer::Unreachable).is_empty() {
                p.unreachable += 1;
            }
            continue;
        };
        p.devices.push(Device {
            host: ip.to_string(),
            evidence,
            reach: from.reach(ip),
            closed: ports(&ip, Answer::Refused),
            rejected: ports(&ip, Answer::Unreachable),
            silent: ports(&ip, Answer::Silent),
        });
    }
    p
}

/// Scanned addresses on a network the agent's computer is itself part of. Only those can
/// show up in its ARP table.
pub fn on_link(hosts: &[Ipv4Addr], from: &Vantage) -> HashSet<Ipv4Addr> {
    let nets: Vec<Cidr> = from
        .networks
        .iter()
        .filter_map(|n| Cidr::parse(&n.cidr).ok())
        .collect();
    hosts
        .iter()
        .copied()
        .filter(|ip| !from.own.contains(ip) && nets.iter().any(|n| n.contains(*ip)))
        .collect()
}

/// Which of these addresses the agent's computer knows. Empty when it can't be read.
pub async fn neighbors(wanted: &HashSet<Ipv4Addr>) -> BTreeSet<Ipv4Addr> {
    let text = arp_table().await.unwrap_or_default();
    parse_arp(&text, |ip| wanted.contains(&ip))
}

/// Counts the devices the agent's computer already knows on its networks, without sending
/// anything. Only the number leaves the agent, no address and no name.
pub async fn count_known(from: &Vantage) -> Known {
    let nets: Vec<Cidr> = from
        .networks
        .iter()
        .filter(|n| !n.container)
        .filter_map(|n| Cidr::parse(&n.cidr).ok())
        .collect();
    if from.docker_host || (nets.is_empty() && !from.networks.is_empty()) {
        return Known::Container;
    }
    if nets.is_empty() {
        return Known::NoNetwork;
    }
    let Some(text) = arp_table().await else {
        return Known::Unreadable;
    };
    let found = parse_arp(&text, |ip| {
        !from.own.contains(&ip) && nets.iter().any(|n| n.contains(ip) && !n.is_edge(ip))
    });
    let routers = found.iter().filter(|ip| ip.octets()[3] == 1).count();
    Known::Counted {
        devices: (found.len() - routers) as u64,
        router: routers > 0,
    }
}

/// The ARP table of the agent's computer as text. `None` when it can't be read.
async fn arp_table() -> Option<String> {
    if cfg!(target_os = "linux") {
        tokio::fs::read_to_string("/proc/net/arp").await.ok()
    } else {
        // macOS and Windows only offer it through their own tool.
        let args = if cfg!(windows) { "-a" } else { "-an" };
        let run = tokio::process::Command::new("arp")
            .arg(args)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output();
        match tokio::time::timeout(Duration::from_secs(5), run).await {
            Ok(Ok(o)) if o.status.success() => {
                Some(String::from_utf8_lossy(&o.stdout).into_owned())
            }
            _ => None,
        }
    }
}

/// Understands `/proc/net/arp`, `arp -an` (macOS) and `arp -a` (Windows).
fn parse_arp(text: &str, wanted: impl Fn(Ipv4Addr) -> bool) -> BTreeSet<Ipv4Addr> {
    let mut by_mac: HashMap<[u8; 6], BTreeSet<Ipv4Addr>> = HashMap::new();
    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        // Linux keeps failed entries; bit 0x2 of the flags marks a complete one.
        let flags = words.get(2).and_then(|w| w.strip_prefix("0x"));
        if let Some(f) = flags {
            if u32::from_str_radix(f, 16).unwrap_or(0) & 2 == 0 {
                continue;
            }
        }
        let ip = words
            .iter()
            .find_map(|w| w.trim_matches(['(', ')']).parse::<Ipv4Addr>().ok());
        let mac = words.iter().find_map(|w| parse_mac(w));
        if let (Some(ip), Some(mac)) = (ip, mac) {
            by_mac.entry(mac).or_default().insert(ip);
        }
    }
    by_mac
        .into_values()
        .filter(|ips| ips.len() < SHARED_MAC)
        .flatten()
        .filter(|ip| wanted(*ip))
        .collect()
}

/// `None` also for the empty address and for group addresses (broadcast, multicast).
fn parse_mac(s: &str) -> Option<[u8; 6]> {
    let sep = if s.contains('-') { '-' } else { ':' };
    let mut mac = [0; 6];
    let mut parts = s.split(sep);
    for b in &mut mac {
        // macOS leaves out leading zeros: 0:1c:42:0:0:8
        *b = u8::from_str_radix(parts.next()?, 16).ok()?;
    }
    (parts.next().is_none() && mac != [0; 6] && mac[0] & 1 == 0).then_some(mac)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::net::describe;
    use crate::discovery::Reach;

    fn ip(n: u8) -> Ipv4Addr {
        Ipv4Addr::new(192, 168, 0, n)
    }
    fn lan() -> Vantage {
        Vantage::new(vec![describe("en0", ip(5), 24, false)], None)
    }
    const PORTS: [u16; 3] = [80, 443, 3306];
    fn all(ips: impl IntoIterator<Item = u8>, a: [Answer; 3]) -> Answers {
        let ports: BTreeMap<_, _> = PORTS.into_iter().zip(a).collect();
        ips.into_iter().map(|i| (ip(i), ports.clone())).collect()
    }
    use Answer::*;

    #[test]
    fn tells_quiet_devices_from_addresses_it_knows_nothing_about() {
        let hosts: Vec<_> = (1..=20).map(ip).collect();
        let mut answers = all(1..=20, [Silent; 3]);
        answers.extend(all([1, 5], [Refused; 3]));
        answers.extend(all([9], [Refused, Silent, Silent]));
        answers.extend(all([12], [Open, Refused, Silent]));
        answers.extend(all([14], [Unreachable; 3]));
        let near = BTreeSet::from([ip(1), ip(7), ip(12), ip(14)]);
        let f = look(&hosts, &answers, &near, &lan());
        let got: Vec<_> = f
            .devices
            .iter()
            .map(|d| (&d.host[10..], d.evidence))
            .collect();
        // .5 is the agent itself.
        assert_eq!(
            got,
            [
                ("1", Evidence::Refused),
                ("7", Evidence::Neighbor),
                ("9", Evidence::Refused),
                ("12", Evidence::Open),
                ("14", Evidence::Neighbor)
            ]
        );
        assert_eq!(f.devices[0].reach, Reach::Network);
        assert_eq!(f.devices[2].silent, [443, 3306]);
        assert_eq!(f.devices[3].closed, [443]);
        assert_eq!(f.devices[4].rejected, PORTS);
        assert_eq!((f.unknown, f.unreachable), (14, 0));
        assert!(f.on_link && !f.unreliable);
    }

    #[test]
    fn counts_what_a_router_on_the_way_turned_down() {
        let far = |n| Ipv4Addr::new(10, 0, 1, n);
        let answers = HashMap::from([
            (far(1), BTreeMap::from([(80, Unreachable)])),
            (far(2), BTreeMap::from([(80, Silent)])),
        ]);
        let f = look(&[far(1), far(2)], &answers, &BTreeSet::new(), &lan());
        assert_eq!((f.unknown, f.unreachable, f.on_link), (2, 1, false));
        assert!(f.devices.is_empty());
    }

    #[test]
    fn does_not_believe_a_firewall_that_refuses_for_everyone() {
        let hosts: Vec<_> = (1..=254).map(ip).collect();
        let near = BTreeSet::from([ip(7)]);
        let answers = all(1..=254, [Refused, Silent, Silent]);
        let f = look(&hosts, &answers, &near, &lan());
        assert!(f.unreliable);
        assert_eq!(f.devices.len(), 1);
        assert_eq!(f.unknown, 252);
    }

    #[test]
    fn a_container_trusts_only_full_refusals_from_outside() {
        let inside = describe("eth0", Ipv4Addr::new(172, 18, 0, 3), 16, true);
        let from = Vantage::new(vec![inside], Some(None));
        let hosts: Vec<_> = (1..=20).map(ip).collect();
        let mut answers = all([1, 2], [Refused, Silent, Refused]);
        answers.extend(all([3], [Refused; 3]));
        let f = look(&hosts, &answers, &BTreeSet::new(), &from);
        assert_eq!(f.devices.len(), 1);
        assert_eq!(f.devices[0].host, "192.168.0.3");
        // Half of all addresses refusing is already too good to be true there.
        let f = look(&hosts, &all(1..=10, [Refused; 3]), &BTreeSet::new(), &from);
        assert!(f.unreliable && f.devices.is_empty());
    }

    #[test]
    fn reads_the_arp_table_of_each_system() {
        let want = |i: Ipv4Addr| i.octets()[..3] == [192, 168, 0];
        let linux = "IP address       HW type     Flags       HW address            Mask     Device
192.168.0.1      0x1         0x2         aa:00:00:00:00:01     *        eth0
192.168.0.7      0x1         0x0         00:00:00:00:00:00     *        eth0
192.168.0.8      0x1         0x0         aa:00:00:00:00:08     *        eth0
10.0.0.1         0x1         0x2         aa:00:00:00:00:02     *        eth1
";
        assert_eq!(parse_arp(linux, want), BTreeSet::from([ip(1)]));
        let mac = "? (192.168.0.1) at 0:1c:42:0:0:18 on en0 ifscope [ethernet]
? (192.168.0.9) at (incomplete) on en0 ifscope [ethernet]
? (192.168.0.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]
";
        assert_eq!(parse_arp(mac, want), BTreeSet::from([ip(1)]));
        let windows = "Interface: 192.168.0.5 --- 0x4
  Internet Address      Physical Address      Type
  192.168.0.1           00-1c-42-00-00-18     dynamic
  192.168.0.255         ff-ff-ff-ff-ff-ff     static
";
        assert_eq!(parse_arp(windows, want), BTreeSet::from([ip(1)]));
    }

    #[tokio::test]
    async fn a_container_says_that_it_cannot_count() {
        let inside = describe("eth0", Ipv4Addr::new(172, 18, 0, 3), 16, true);
        let from = Vantage::new(vec![inside], Some(None));
        assert_eq!(count_known(&from).await, Known::Container);
        assert_eq!(count_known(&Vantage::default()).await, Known::NoNetwork);
    }

    #[test]
    fn ignores_a_router_that_answers_for_others() {
        let want = |_| true;
        let line = |n: u8, m: u8| format!("192.168.0.{n} 0x1 0x2 aa:00:00:00:00:{m:02x} * eth0\n");
        let text: String = [line(1, 1), line(2, 1), line(3, 1), line(4, 4)].concat();
        assert_eq!(parse_arp(&text, want), BTreeSet::from([ip(4)]));
    }
}
