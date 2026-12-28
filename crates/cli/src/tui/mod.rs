//! `sgrinder tui`: choose a script, watch the test and read the report in the terminal.
//!
//! The screen must not cost load performance. It lives on a thread of its own that sleeps
//! until a key is pressed or the engine sends its numbers, once per second. The engine
//! only hands over a copy of those numbers and never waits for the screen.

mod ai;
mod app;
mod plan;
mod text;
mod view;

use ai::Chat;
use anyhow::{bail, Context, Result};
use app::{Action, App, Screen};
use plan::{find_scripts, Plan, Script, PRACTICE_URL};
use ratatui::crossterm::event::{self, Event, KeyEvent};
use ratatui::crossterm::{execute, tty::IsTty};
use sgrinder_controller::assistant::claude;
use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::script::ScriptEnv;
use sgrinder_engine::{run, Report, RunConfig, Tick};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use text::Lang;

#[derive(clap::Args)]
pub struct TuiArgs {
    /// Script to select first (default: the practice test).
    script: Option<PathBuf>,
    /// Script variable readable as env.NAME (repeatable): -e BASE_URL=http://host
    #[arg(short = 'e', long = "env", value_name = "NAME=VALUE")]
    env: Vec<String>,
    /// Language of the screen (default: from LC_ALL, LC_MESSAGES or LANG).
    #[arg(long, value_enum)]
    lang: Option<Lang>,
    /// Where the Claude API key of the AI assistant is kept, shared with `sgrinder start`
    /// (default: .sgrinder in your home folder).
    #[arg(long, env = "SGRINDER_DATA_DIR")]
    data_dir: Option<PathBuf>,
}

enum Msg {
    Key(KeyEvent),
    Paste(String),
    Redraw,
    Tick(Tick),
    Done(Box<Result<Report, String>>),
    /// From the assistant, with the number of the request it belongs to.
    Ai(u64, ai::Event),
    /// Asked to end from outside, for example with `kill`.
    Terminate,
}

pub async fn tui(a: TuiArgs) -> Result<i32> {
    if !std::io::stdout().is_tty() || !std::io::stdin().is_tty() {
        bail!("`sgrinder tui` needs a terminal; use `sgrinder run` in scripts and CI");
    }
    let env = crate::parse_env(&a.env)?;
    let mut scripts = find_scripts(Path::new("."));
    let mut selected = 0;
    if let Some(path) = a.script {
        let wanted = path
            .canonicalize()
            .with_context(|| format!("cannot read {}", path.display()))?;
        let known = scripts.iter().position(
            |s| matches!(s, Script::File(p) if p.canonicalize().is_ok_and(|p| p == wanted)),
        );
        selected = known.unwrap_or_else(|| {
            scripts.push(Script::File(path));
            scripts.len() - 1
        });
    }
    let data_dir = a.data_dir.or_else(|| crate::start::default_data_dir().ok());
    let app = App::new(
        a.lang.unwrap_or_else(Lang::from_env),
        scripts,
        selected,
        env,
        Chat::new(data_dir),
    );

    let (tx, rx) = channel();
    let on_signal = tx.clone();
    tokio::spawn(async move {
        sgrinder_controller::shutdown_signal().await;
        let _ = on_signal.send(Msg::Terminate);
    });
    let rt = tokio::runtime::Handle::current();
    let (app, code) = tokio::task::spawn_blocking(move || screen(app, rt, tx, rx)).await??;
    // The screen is gone now; leave the last result in the terminal.
    if let Some((report, goals)) = &app.report {
        crate::print_report(report);
        crate::print_goals(goals);
    }
    Ok(code)
}

/// Owns the terminal. Whatever happens, the terminal is given back as it was.
fn screen(
    mut app: App,
    rt: tokio::runtime::Handle,
    tx: Sender<Msg>,
    rx: Receiver<Msg>,
) -> Result<(App, i32)> {
    let mut terminal = ratatui::try_init().context("cannot use this terminal")?;
    let _ = execute!(std::io::stdout(), event::EnableBracketedPaste);
    let keys = tx.clone();
    std::thread::Builder::new()
        .name("sgrinder-keys".into())
        .spawn(move || {
            while let Ok(e) = event::read() {
                let msg = match e {
                    Event::Key(k) => Msg::Key(k),
                    Event::Paste(s) => Msg::Paste(s),
                    Event::Resize(..) => Msg::Redraw,
                    _ => continue,
                };
                if keys.send(msg).is_err() {
                    return;
                }
            }
            // The terminal is gone, so nobody can stop the test any more.
            let _ = keys.send(Msg::Terminate);
        })?;
    let result = event_loop(&mut app, &mut terminal, &rt, &tx, &rx);
    let _ = execute!(std::io::stdout(), event::DisableBracketedPaste);
    ratatui::restore();
    result.map(|code| (app, code))
}

fn event_loop(
    app: &mut App,
    terminal: &mut ratatui::DefaultTerminal,
    rt: &tokio::runtime::Handle,
    tx: &Sender<Msg>,
    rx: &Receiver<Msg>,
) -> Result<i32> {
    let mut stop = CancelToken::new();
    let mut assistant = Claude::default();
    loop {
        terminal.draw(|f| view::draw(f, app))?;
        let mut next = Some(rx.recv()?);
        // Take everything that is waiting before drawing once.
        while let Some(msg) = next {
            let action = match msg {
                Msg::Key(k) => app.on_key(k),
                Msg::Ai(id, e) => app.on_ai(id, e),
                Msg::Paste(s) => {
                    app.on_paste(&s);
                    Action::None
                }
                Msg::Redraw => Action::None,
                Msg::Tick(t) => {
                    app.on_tick(t);
                    Action::None
                }
                Msg::Done(r) => {
                    app.on_done(*r);
                    Action::None
                }
                Msg::Terminate => return Ok(143),
            };
            match action {
                Action::None => {}
                Action::Start(plan) => {
                    // Nothing of the assistant may run beside a test, not even an idle
                    // connection.
                    assistant = Claude::default();
                    stop = CancelToken::new();
                    rt.spawn(run_plan(*plan, stop.clone(), tx.clone()));
                }
                Action::Stop => stop.cancel(),
                Action::Save => app.notice = save(app),
                Action::Ask(a) => assistant.run(rt, ask(*a, assistant.http(), tx.clone())),
                Action::CheckKey(c) => assistant.run(rt, check(*c, assistant.http(), tx.clone())),
                Action::StopAsking => assistant.stop(),
                Action::Quit => return Ok(0),
            }
            next = rx.try_recv().ok();
        }
    }
}

/// The connection to Claude, made when it is first needed, and the request on its way.
#[derive(Default)]
struct Claude {
    http: std::cell::OnceCell<reqwest::Client>,
    task: Option<tokio::task::JoinHandle<()>>,
}

impl Claude {
    fn http(&self) -> reqwest::Client {
        self.http.get_or_init(claude::client).clone()
    }

    fn run(
        &mut self,
        rt: &tokio::runtime::Handle,
        f: impl std::future::Future<Output = ()> + Send + 'static,
    ) {
        self.stop();
        self.task = Some(rt.spawn(f));
    }

    fn stop(&mut self) {
        if let Some(t) = self.task.take() {
            t.abort();
        }
    }
}

impl Drop for Claude {
    fn drop(&mut self) {
        self.stop();
    }
}

async fn ask(a: ai::Ask, http: reqwest::Client, tx: Sender<Msg>) {
    let turn = claude::stream_turn(&http, &a.key, &a.body, |d| {
        if let claude::Delta::Text(t) = d {
            let _ = tx.send(Msg::Ai(a.id, ai::Event::Text(t.to_string())));
        }
    })
    .await;
    let turn = turn.map_err(|e| format!("{e:#}"));
    let _ = tx.send(Msg::Ai(a.id, ai::Event::Turn(turn)));
}

async fn check(c: ai::Check, http: reqwest::Client, tx: Sender<Msg>) {
    let result = claude::check_key(&http, &c.key, &c.model).await;
    let result = result.map_err(|e| format!("{e:#}"));
    let _ = tx.send(Msg::Ai(c.id, ai::Event::Checked(result)));
}

async fn run_plan(plan: Plan, stop: CancelToken, tx: Sender<Msg>) {
    let ticks = tx.clone();
    let result = async {
        let mut env = plan.env;
        let mut practice = None;
        let base_dir = match &plan.script {
            Script::Practice => {
                let server = sgrinder_engine::target::start(([127, 0, 0, 1], 0).into()).await?;
                env.insert(PRACTICE_URL.into(), server.url());
                practice = Some(server);
                None
            }
            Script::File(p) => p.parent().map(Path::to_path_buf),
        };
        let cfg = RunConfig {
            source: plan.source,
            chunk_name: format!("@{}", plan.script.name()),
            options: plan.options,
            script_env: ScriptEnv {
                env,
                base_dir,
                partition: (0, 1),
                ..Default::default()
            },
            vu_id_offset: 0,
        };
        let report = run(cfg, stop, move |t| {
            let _ = ticks.send(Msg::Tick(t.clone()));
        })
        .await;
        drop(practice);
        report
    }
    .await;
    let _ = tx.send(Msg::Done(Box::new(result.map_err(|e| format!("{e:#}")))));
}

fn save(app: &App) -> Option<(bool, String)> {
    let (report, goals) = app.report.as_ref()?;
    debug_assert_eq!(app.screen, Screen::Report);
    let path = PathBuf::from(format!(
        "sgrinder-report-{}.json",
        report.started_at_unix_ms
    ));
    Some(match crate::write_report(&path, report, goals) {
        Ok(()) => {
            let path = path.display().to_string();
            (true, app.lang.fill("save.done", &[("path", &path)]))
        }
        Err(e) => {
            let e = format!("{e:#}");
            (false, app.lang.fill("save.failed", &[("error", &e)]))
        }
    })
}
