//! `sgrinder start`: the shortest way to a first test. One process runs the controller
//! with its web UI and one agent, and results are kept in the user's home folder.

use anyhow::{bail, Context, Result};
use sgrinder_controller::agent::{default_name, run_agent, AgentConfig};
use sgrinder_controller::agent_key;
use sgrinder_controller::server::{serve, ServeConfig};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

#[derive(clap::Args)]
pub struct StartArgs {
    #[arg(long, env = "SGRINDER_LISTEN", default_value = "127.0.0.1:7777")]
    listen: SocketAddr,
    /// Where scripts and test results are kept (default: .sgrinder in your home folder).
    #[arg(long, env = "SGRINDER_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Built web UI to serve (default: the `web` folder next to this program).
    #[arg(long, env = "SGRINDER_WEB_DIR")]
    web_dir: Option<PathBuf>,
    /// Key that lets agents on other machines join without approval (default: a key
    /// generated in agent.key in the data folder).
    #[arg(long, env = "SGRINDER_AGENT_KEY", hide_env_values = true)]
    agent_key: Option<String>,
    /// Host name the web UI may be opened with, e.g. behind a reverse proxy (repeatable).
    #[arg(
        long = "allowed-host",
        env = "SGRINDER_ALLOWED_HOSTS",
        value_delimiter = ','
    )]
    allowed_hosts: Vec<String>,
    /// Do not open the web browser.
    #[arg(long)]
    no_open: bool,
}

/// `.sgrinder` in the home folder. The terminal UI looks for the Claude API key here too.
pub fn default_data_dir() -> Result<PathBuf> {
    Ok(std::env::home_dir()
        .context("no home folder found; pass --data-dir")?
        .join(".sgrinder"))
}

pub async fn start(a: StartArgs) -> Result<i32> {
    if a.listen.port() == 0 {
        bail!("--listen needs a port number, for example 127.0.0.1:7777");
    }
    let web_dir = a.web_dir.or_else(crate::bundled_web_dir);
    if web_dir.is_none() {
        bail!(
            "the web UI is missing: keep the `web` folder next to this program, \
             or pass its location with --web-dir"
        );
    }
    let data_dir = match a.data_dir {
        Some(d) => d,
        None => default_data_dir()?,
    };
    std::fs::create_dir_all(&data_dir)
        .with_context(|| format!("cannot create {}", data_dir.display()))?;

    let local = reachable(a.listen);
    let url = format!("http://{local}");
    if tokio::net::TcpStream::connect(local).await.is_ok() {
        bail!(
            "{local} is already in use. If sgrinder is already running, open {url}. \
             Otherwise pick another port: sgrinder start --listen 127.0.0.1:7778"
        );
    }

    // Our own agent needs no approval. The key is also there for agents on other machines.
    let key = match a.agent_key.filter(|k| !k.trim().is_empty()) {
        Some(k) => k,
        None => agent_key::read_or_create(&data_dir.join("agent.key"))?,
    };
    let controller = serve(ServeConfig {
        listen: a.listen,
        web_dir,
        data_dir: Some(data_dir.clone()),
        agent_key: Some(key.clone()),
        allowed_hosts: a.allowed_hosts,
        ..Default::default()
    });
    let agent = async {
        while tokio::net::TcpStream::connect(local).await.is_err() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        eprintln!("\n  sgrinder is ready: {url}");
        eprintln!("  Data: {}", data_dir.display());
        eprintln!("  Press Ctrl-C to stop.\n");
        if !a.no_open {
            open_browser(&url);
        }
        run_agent(AgentConfig {
            controller: url.clone(),
            name: default_name(),
            region: "default".into(),
            allow_discovery: true,
            key: Some(key),
            key_file: None,
        })
        .await
    };
    // The controller handles Ctrl-C and SIGTERM. An agent that was shut down from the
    // UI leaves the controller running, so results stay readable.
    let mut controller = std::pin::pin!(controller);
    tokio::select! {
        r = &mut controller => r?,
        r = agent => {
            r?;
            controller.await?;
        }
    }
    Ok(0)
}

/// Address that reaches a listener on `addr` from this machine.
fn reachable(mut addr: SocketAddr) -> SocketAddr {
    if addr.ip().is_unspecified() {
        addr.set_ip(match addr.ip() {
            IpAddr::V4(_) => Ipv4Addr::LOCALHOST.into(),
            IpAddr::V6(_) => Ipv6Addr::LOCALHOST.into(),
        });
    }
    addr
}

/// Best effort: the address is printed either way.
fn open_browser(url: &str) {
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        // No desktop session, for example over SSH or in a container.
        if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
            return;
        }
        Command::new("xdg-open")
    };
    let _ = cmd
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}
