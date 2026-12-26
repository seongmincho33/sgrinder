//! `sgrinder start` brings up the web UI and an agent with no other setup.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

struct Killed(Child);
impl Drop for Killed {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn get(addr: &str, path: &str) -> Option<String> {
    let mut s = TcpStream::connect(addr).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    write!(
        s,
        "GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
    )
    .ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    Some(out)
}

fn command(dir: &Path, addr: &str) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_sgrinder"));
    c.args(["start", "--no-open", "--listen", addr, "--data-dir"])
        .arg(dir.join("data"))
        .arg("--web-dir")
        .arg(dir.join("web"))
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    c
}

#[test]
fn one_command_serves_the_ui_and_connects_an_agent() {
    let dir = std::env::temp_dir().join(format!("sgrinder-start-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("web")).unwrap();
    std::fs::write(dir.join("web/index.html"), "hello from the web folder").unwrap();
    let port = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let addr = format!("127.0.0.1:{port}");
    let first = Killed(command(&dir, &addr).stderr(Stdio::null()).spawn().unwrap());

    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let agents = get(&addr, "/api/agents").unwrap_or_default();
        if agents.contains("\"region\":\"default\"") {
            break;
        }
        assert!(Instant::now() < deadline, "no agent connected: {agents}");
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(get(&addr, "/")
        .unwrap()
        .contains("hello from the web folder"));
    assert!(dir.join("data").is_dir());

    // A second start says what to do instead of failing with a bare socket error.
    let second = command(&dir, &addr).output().unwrap();
    assert_eq!(second.status.code(), Some(1));
    let err = String::from_utf8_lossy(&second.stderr).into_owned();
    assert!(err.contains("already in use"), "{err}");

    drop(first);
    let _ = std::fs::remove_dir_all(&dir);
}
