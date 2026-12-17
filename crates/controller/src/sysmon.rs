//! Host resource sampling for agents.

use std::time::Instant;
use sysinfo::{Networks, System};

pub struct SysMon {
    sys: Option<System>,
    nets: Option<Networks>,
    last: Instant,
    last_rx: u64,
    last_tx: u64,
}

pub struct Sample {
    pub cpu_pct: f64,
    pub mem_used: u64,
    pub mem_total: u64,
    pub rx_bps: f64,
    pub tx_bps: f64,
}

impl SysMon {
    pub fn new() -> Self {
        let mut sys = System::new().ok();
        if let Some(sys) = &mut sys {
            sys.refresh_cpu_usage();
            sys.refresh_memory();
        }
        let nets = Networks::new_with_refreshed_list().ok();
        let (rx, tx) = totals(&nets);
        Self {
            sys,
            nets,
            last: Instant::now(),
            last_rx: rx,
            last_tx: tx,
        }
    }

    pub fn sample(&mut self) -> Sample {
        let (cpu, used, total) = match &mut self.sys {
            Some(sys) => {
                sys.refresh_cpu_usage();
                sys.refresh_memory();
                (
                    sys.global_cpu_usage() as f64,
                    sys.used_memory(),
                    sys.total_memory(),
                )
            }
            None => (0.0, 0, 0),
        };
        if let Some(n) = &mut self.nets {
            n.refresh(true);
        }
        let (rx, tx) = totals(&self.nets);
        let secs = self.last.elapsed().as_secs_f64().max(1e-3);
        let s = Sample {
            cpu_pct: cpu,
            mem_used: used,
            mem_total: total,
            rx_bps: rx.saturating_sub(self.last_rx) as f64 / secs,
            tx_bps: tx.saturating_sub(self.last_tx) as f64 / secs,
        };
        self.last = Instant::now();
        self.last_rx = rx;
        self.last_tx = tx;
        s
    }
}

fn totals(nets: &Option<Networks>) -> (u64, u64) {
    match nets {
        Some(n) => n.iter().fold((0, 0), |(r, t), (name, d)| {
            if name == "lo" {
                (r, t)
            } else {
                (r + d.total_received(), t + d.total_transmitted())
            }
        }),
        None => (0, 0),
    }
}
