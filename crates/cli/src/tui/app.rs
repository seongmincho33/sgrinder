//! State of the terminal UI and what each key does. Drawing is in `view`, and anything
//! that touches the outside (running, saving) is returned as an [`Action`].

use super::ai::{Ask, Chat, Check};
use super::plan::{Field, Plan, Script, Settings};
use super::text::{clean, Lang};
use crate::goals::{GoalResult, Goals};
use ratatui::crossterm::event::{KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use sgrinder_engine::{Options, Report, Tick};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Screen {
    Setup,
    Live,
    Report,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Focus {
    Scripts,
    Settings,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Page {
    Summary,
    Requests,
    Steps,
    Errors,
}

pub const PAGES: [(Page, &str); 4] = [
    (Page::Summary, "report.summary"),
    (Page::Requests, "report.requests"),
    (Page::Steps, "report.steps"),
    (Page::Errors, "report.errors"),
];

#[derive(Clone, Debug, PartialEq)]
pub enum Popup {
    Help,
    Quit,
    Error(String),
    /// A script the assistant wants to save, in `chat.draft`.
    Script,
}

/// What the event loop has to do after a key.
pub enum Action {
    None,
    Start(Box<Plan>),
    Stop,
    Save,
    Ask(Box<Ask>),
    CheckKey(Box<Check>),
    /// Drop the request to Claude that is on its way.
    StopAsking,
    Quit,
}

/// The test that is running or has just ended.
pub struct Run {
    pub script: Script,
    pub options: Options,
    pub goals: Goals,
    pub ticks: Vec<Tick>,
    pub requests: u64,
    pub errors: u64,
    pub script_error: Option<String>,
    pub stopping: bool,
}

pub struct App {
    pub lang: Lang,
    pub screen: Screen,
    pub scripts: Vec<Script>,
    pub selected: usize,
    pub focus: Focus,
    /// Settings of the selected script, or why it cannot run.
    pub settings: Result<Settings, String>,
    /// Selected row of the settings; one past the last is the start button.
    pub row: usize,
    /// The text being typed, while a setting is edited.
    pub editing: Option<String>,
    /// Shown above the keys until the next key.
    pub notice: Option<(bool, String)>,
    pub run: Option<Run>,
    pub report: Option<(Report, Vec<GoalResult>)>,
    pub page: Page,
    pub scroll: u16,
    /// How far the current page can scroll; set while drawing.
    pub max_scroll: u16,
    pub popup: Option<Popup>,
    pub popup_scroll: u16,
    pub chat: Chat,
    /// The assistant changed settings that the person may not have seen yet.
    pub review: bool,
    pub env: BTreeMap<String, String>,
}

impl App {
    pub fn new(
        lang: Lang,
        scripts: Vec<Script>,
        selected: usize,
        env: BTreeMap<String, String>,
        chat: Chat,
    ) -> Self {
        let mut app = Self {
            lang,
            screen: Screen::Setup,
            scripts,
            selected,
            focus: Focus::Scripts,
            settings: Err(String::new()),
            row: 0,
            editing: None,
            notice: None,
            run: None,
            report: None,
            page: Page::Summary,
            scroll: 0,
            max_scroll: 0,
            popup: None,
            popup_scroll: 0,
            chat,
            review: false,
            env,
        };
        app.load_settings();
        app
    }

    pub fn select(&mut self, script: usize) {
        self.selected = script;
        self.load_settings();
    }

    fn load_settings(&mut self) {
        self.row = 0;
        self.settings = Settings::load(&self.scripts[self.selected], &self.env)
            .map_err(|e| clean(&format!("{e:#}")));
    }

    pub fn running(&self) -> bool {
        self.screen == Screen::Live
    }

    pub fn on_tick(&mut self, t: Tick) {
        let Some(run) = &mut self.run else { return };
        run.requests += t.requests;
        run.errors += t.errors;
        if let Some(e) = t.new_script_errors.last() {
            run.script_error = Some(clean(e));
        }
        run.ticks.push(t);
    }

    pub fn on_done(&mut self, result: Result<Report, String>) {
        // The question whether to stop has answered itself.
        if self.popup == Some(Popup::Quit) {
            self.popup = None;
        }
        match (result, &self.run) {
            (Ok(report), Some(run)) => {
                let goals = run.goals.judge(&report);
                self.report = Some((report, goals));
                self.screen = Screen::Report;
                self.page = Page::Summary;
                self.scroll = 0;
            }
            (Err(e), _) => {
                self.screen = Screen::Setup;
                self.popup = Some(Popup::Error(clean(&e)));
            }
            _ => self.screen = Screen::Setup,
        }
    }

    pub fn on_key(&mut self, key: KeyEvent) -> Action {
        // Windows also reports when a key is let go.
        if key.kind == KeyEventKind::Release {
            return Action::None;
        }
        self.notice = None;
        if key.modifiers.contains(KeyModifiers::CONTROL) {
            return match key.code {
                // The second Ctrl+C always gets out.
                KeyCode::Char('c') if self.popup == Some(Popup::Quit) => Action::Quit,
                KeyCode::Char('c') => self.quit(),
                KeyCode::Char('z') if self.chat.open && self.popup.is_none() => {
                    self.undo_ai();
                    Action::None
                }
                KeyCode::Char('n') if self.chat.open && self.popup.is_none() => {
                    self.new_talk();
                    Action::StopAsking
                }
                _ => Action::None,
            };
        }
        if self.popup == Some(Popup::Script) {
            return self.script_key(key.code);
        }
        if let Some(popup) = &self.popup {
            match key.code {
                KeyCode::Enter | KeyCode::Char('y') if *popup == Popup::Quit => {
                    return Action::Quit
                }
                KeyCode::Enter | KeyCode::Esc | KeyCode::Char('q' | 'n' | '?') => self.popup = None,
                _ => {}
            }
            return Action::None;
        }
        if self.chat.open {
            return self.chat_key(key.code);
        }
        if self.editing.is_some() {
            self.edit(key.code);
            return Action::None;
        }
        match key.code {
            KeyCode::Char('a') => self.open_chat(),
            KeyCode::Char('q') => return self.quit(),
            KeyCode::Char('?') => self.popup = Some(Popup::Help),
            KeyCode::Char('l') => self.lang = self.lang.other(),
            code => {
                return match self.screen {
                    Screen::Setup => self.setup_key(code),
                    Screen::Live => self.live_key(code),
                    Screen::Report => self.report_key(code),
                }
            }
        }
        Action::None
    }

    fn script_key(&mut self, code: KeyCode) -> Action {
        let Some(draft) = &mut self.chat.draft else {
            self.popup = None;
            return Action::None;
        };
        match code {
            KeyCode::Left | KeyCode::Right | KeyCode::Tab => draft.yes = !draft.yes,
            KeyCode::Up => self.popup_scroll = self.popup_scroll.saturating_sub(1),
            KeyCode::Down => self.popup_scroll += 1,
            KeyCode::PageUp => self.popup_scroll = self.popup_scroll.saturating_sub(10),
            KeyCode::PageDown => self.popup_scroll += 10,
            KeyCode::Enter => {
                let yes = draft.yes;
                return self.decide(yes);
            }
            KeyCode::Esc => return self.decide(false),
            _ => {}
        }
        Action::None
    }

    fn quit(&mut self) -> Action {
        if self.running() {
            self.popup = Some(Popup::Quit);
            Action::None
        } else {
            Action::Quit
        }
    }

    fn setup_key(&mut self, code: KeyCode) -> Action {
        match self.focus {
            Focus::Scripts => {
                let last = self.scripts.len() - 1;
                let to = match code {
                    KeyCode::Up => self.selected.saturating_sub(1),
                    KeyCode::Down => (self.selected + 1).min(last),
                    KeyCode::Enter | KeyCode::Right | KeyCode::Tab => {
                        // The file may have been fixed in an editor since it was read.
                        if self.settings.is_err() {
                            self.load_settings();
                        }
                        if self.settings.is_ok() {
                            self.focus = Focus::Settings;
                        }
                        return Action::None;
                    }
                    _ => return Action::None,
                };
                if to != self.selected {
                    self.select(to);
                }
            }
            Focus::Settings => {
                let Ok(settings) = &self.settings else {
                    self.focus = Focus::Scripts;
                    return Action::None;
                };
                match code {
                    KeyCode::Up => self.row = self.row.saturating_sub(1),
                    KeyCode::Down => self.row = (self.row + 1).min(settings.rows.len()),
                    KeyCode::Esc | KeyCode::Left | KeyCode::Tab => self.focus = Focus::Scripts,
                    KeyCode::Enter if self.row == settings.rows.len() => return self.start(),
                    KeyCode::Enter => self.editing = Some(settings.rows[self.row].1.clone()),
                    // Digits replace the value right away, without Enter first.
                    KeyCode::Char(c) if c.is_ascii_digit() => {
                        let field = settings.rows.get(self.row).map(|r| &r.0);
                        if field.is_some_and(|f| !matches!(f, Field::Env(_))) {
                            self.editing = Some(c.to_string());
                        }
                    }
                    _ => {}
                }
            }
        }
        Action::None
    }

    fn edit(&mut self, code: KeyCode) {
        let (Some(text), Ok(settings)) = (&mut self.editing, &mut self.settings) else {
            return;
        };
        match code {
            KeyCode::Char(c) => text.push(c),
            KeyCode::Backspace => {
                text.pop();
            }
            KeyCode::Esc => self.editing = None,
            KeyCode::Enter | KeyCode::Down | KeyCode::Tab => {
                let (field, value) = &mut settings.rows[self.row];
                match Settings::check(field, text, self.lang) {
                    Ok(()) => {
                        *value = text.trim().to_string();
                        self.editing = None;
                        self.row += 1;
                    }
                    Err(e) => self.notice = Some((false, e)),
                }
            }
            _ => {}
        }
    }

    /// Text pasted into the field that is being edited, such as an address.
    pub fn on_paste(&mut self, s: &str) {
        if self.popup.is_none() && self.chat.open {
            self.chat_paste(s);
        } else if self.popup.is_none() {
            if let Some(text) = &mut self.editing {
                text.extend(s.trim().chars().filter(|c| !c.is_control()));
            }
        }
    }

    fn start(&mut self) -> Action {
        let Ok(settings) = &self.settings else {
            return Action::None;
        };
        match settings.plan(&self.env, self.lang) {
            Ok(plan) => {
                self.run = Some(Run {
                    script: plan.script.clone(),
                    options: plan.options.clone(),
                    goals: plan.goals.clone(),
                    ticks: Vec::new(),
                    requests: 0,
                    errors: 0,
                    script_error: None,
                    stopping: false,
                });
                self.report = None;
                self.screen = Screen::Live;
                self.review = false;
                self.chat.cancel();
                Action::Start(Box::new(plan))
            }
            Err(e) => {
                self.screen = Screen::Setup;
                self.notice = Some((false, clean(&e)));
                Action::None
            }
        }
    }

    fn live_key(&mut self, code: KeyCode) -> Action {
        match (code, &mut self.run) {
            (KeyCode::Char('s') | KeyCode::Esc, Some(run)) if !run.stopping => {
                run.stopping = true;
                Action::Stop
            }
            _ => Action::None,
        }
    }

    fn report_key(&mut self, code: KeyCode) -> Action {
        let at = PAGES.iter().position(|p| p.0 == self.page).unwrap_or(0);
        let page = match code {
            KeyCode::Tab | KeyCode::Right => (at + 1) % PAGES.len(),
            KeyCode::BackTab | KeyCode::Left => (at + PAGES.len() - 1) % PAGES.len(),
            KeyCode::Char(c @ '1'..='4') => c as usize - '1' as usize,
            KeyCode::Up => {
                self.scroll = self.scroll.min(self.max_scroll).saturating_sub(1);
                return Action::None;
            }
            KeyCode::Down => {
                self.scroll = (self.scroll + 1).min(self.max_scroll);
                return Action::None;
            }
            KeyCode::PageUp => {
                self.scroll = self.scroll.min(self.max_scroll).saturating_sub(10);
                return Action::None;
            }
            KeyCode::PageDown => {
                self.scroll = (self.scroll + 10).min(self.max_scroll);
                return Action::None;
            }
            KeyCode::Char('r') if self.review => {
                self.screen = Screen::Setup;
                self.notice = Some((true, self.lang.get("ai.review").into()));
                return Action::None;
            }
            KeyCode::Char('r') => return self.start(),
            KeyCode::Char('w') => return Action::Save,
            KeyCode::Char('n') | KeyCode::Esc => {
                self.screen = Screen::Setup;
                return Action::None;
            }
            _ => return Action::None,
        };
        self.page = PAGES[page].0;
        self.scroll = 0;
        Action::None
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn press(app: &mut App, code: KeyCode) -> Action {
        app.on_key(KeyEvent::new(code, KeyModifiers::NONE))
    }

    fn ctrl_c(app: &mut App) -> Action {
        app.on_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL))
    }

    pub fn app() -> App {
        App::new(
            Lang::En,
            vec![Script::Practice],
            0,
            BTreeMap::new(),
            Chat::new(None),
        )
    }

    pub fn started() -> App {
        let mut a = app();
        press(&mut a, KeyCode::Enter);
        for _ in 0..20 {
            press(&mut a, KeyCode::Down);
        }
        assert!(matches!(press(&mut a, KeyCode::Enter), Action::Start(_)));
        a
    }

    #[test]
    fn nothing_starts_before_the_start_row() {
        let mut a = app();
        assert!(matches!(press(&mut a, KeyCode::Enter), Action::None));
        assert_eq!(a.focus, Focus::Settings);
        assert!(matches!(press(&mut a, KeyCode::Enter), Action::None));
        assert_eq!(a.editing.as_deref(), Some("20"));
        assert_eq!(a.screen, Screen::Setup);
    }

    #[test]
    fn typing_a_number_replaces_the_value() {
        let mut a = app();
        press(&mut a, KeyCode::Enter);
        press(&mut a, KeyCode::Char('0'));
        press(&mut a, KeyCode::Enter);
        assert!(a.notice.is_some(), "0 users must be refused");
        press(&mut a, KeyCode::Backspace);
        // A letter that is a shortcut elsewhere is only text here.
        press(&mut a, KeyCode::Char('q'));
        press(&mut a, KeyCode::Backspace);
        press(&mut a, KeyCode::Char('5'));
        press(&mut a, KeyCode::Enter);
        assert_eq!(a.settings.as_ref().unwrap().rows[0].1, "5");
        assert_eq!((a.row, &a.editing), (1, &None));
    }

    #[test]
    fn quitting_a_running_test_asks_first() {
        let mut a = started();
        assert!(matches!(press(&mut a, KeyCode::Char('q')), Action::None));
        assert_eq!(a.popup, Some(Popup::Quit));
        press(&mut a, KeyCode::Esc);
        assert_eq!((&a.popup, a.screen), (&None, Screen::Live));
        assert!(matches!(ctrl_c(&mut a), Action::None));
        assert!(matches!(ctrl_c(&mut a), Action::Quit));
    }

    #[test]
    fn stop_is_sent_once() {
        let mut a = started();
        assert!(matches!(press(&mut a, KeyCode::Char('s')), Action::Stop));
        assert!(matches!(press(&mut a, KeyCode::Char('s')), Action::None));
    }

    #[test]
    fn a_test_that_cannot_run_goes_back_with_the_reason() {
        let mut a = started();
        a.on_done(Err("bad\nscript".into()));
        assert_eq!(a.screen, Screen::Setup);
        assert_eq!(a.popup, Some(Popup::Error("bad script".into())));
    }
}
