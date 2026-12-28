//! Drawing. Only the terminal's own named colours, so light and dark themes both work,
//! and a state is never shown by colour alone.

use super::ai::{suggestions, Entry, View};
use super::app::{App, Focus, Page, Popup, Run, Screen, PAGES};
use super::plan::Script;
use super::text::{clean, clean_lines, Lang};
use crate::goals::GoalResult;
use crate::{group, ms};
use ratatui::layout::{Alignment, Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style, Stylize};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{
    Axis, Block, BorderType, Chart, Clear, Dataset, GraphType, List, ListItem, ListState, Padding,
    Paragraph, Wrap,
};
use ratatui::Frame;
use sgrinder_engine::phases::PHASE_NAMES;
use sgrinder_engine::stats::LatencySummary;
use sgrinder_engine::{Report, Tick};
use std::time::Duration;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

const ACCENT: Color = Color::Yellow;
const QUIET: Color = Color::DarkGray;
const MIN_SIZE: (u16, u16) = (60, 20);
/// Below this width, panels are stacked instead of side by side.
const WIDE: u16 = 90;
/// From this width on, the assistant is beside the screen instead of in front of it.
const BESIDE: u16 = 120;

pub fn draw(f: &mut Frame, app: &mut App) {
    let area = f.area();
    if area.width < MIN_SIZE.0 || area.height < MIN_SIZE.1 {
        let size = (MIN_SIZE.0.to_string(), MIN_SIZE.1.to_string());
        let text = app.lang.fill("small", &[("w", &size.0), ("h", &size.1)]);
        f.render_widget(Paragraph::new(text).wrap(Wrap { trim: true }), area);
        return;
    }
    let [top, main, notice, keys] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Min(0),
        Constraint::Length(app.notice.is_some().into()),
        Constraint::Length(1),
    ])
    .areas(area);
    header(f, top, app);
    let main = if app.chat.open {
        let side = if main.width >= BESIDE {
            main.width * 2 / 5
        } else {
            main.width
        };
        let [main, side] =
            Layout::horizontal([Constraint::Fill(1), Constraint::Length(side)]).areas(main);
        chat(f, side, app);
        main
    } else {
        main
    };
    match app.screen {
        _ if main.width == 0 => {}
        Screen::Setup => setup(f, main, app),
        Screen::Live => live(f, main, app),
        Screen::Report => report(f, main, app),
    }
    if let Some((ok, text)) = &app.notice {
        let (mark, color) = if *ok {
            ("✓", Color::Green)
        } else {
            ("✗", Color::Red)
        };
        f.render_widget(Line::from(format!(" {mark} {text}")).fg(color), notice);
    }
    footer(f, keys, app);
    popup(f, area, app);
}

fn panel(title: &str, focused: bool) -> Block<'static> {
    Block::bordered()
        .border_type(BorderType::Rounded)
        .border_style(Style::new().fg(if focused { ACCENT } else { QUIET }))
        .title(Span::styled(
            format!(" {title} "),
            Style::new().fg(ACCENT).add_modifier(Modifier::BOLD),
        ))
        .padding(Padding::horizontal(1))
}

fn header(f: &mut Frame, area: Rect, app: &App) {
    let mut spans = vec![" sgrinder ".bold(), " ".into()];
    let steps = [
        (Screen::Setup, "step.setup"),
        (Screen::Live, "step.live"),
        (Screen::Report, "step.report"),
    ];
    for (i, (screen, key)) in steps.into_iter().enumerate() {
        if i > 0 {
            spans.push(" › ".fg(QUIET));
        }
        let text = app.lang.get(key);
        spans.push(if screen == app.screen {
            text.fg(ACCENT).bold()
        } else {
            text.fg(QUIET)
        });
    }
    f.render_widget(Line::from(spans), area);
    let version = format!("{} ", env!("CARGO_PKG_VERSION"));
    f.render_widget(
        Line::from(version.fg(QUIET)).alignment(Alignment::Right),
        area,
    );
}

fn footer(f: &mut Frame, area: Rect, app: &App) {
    let keys: &[(&str, &str)] = if let Some(p) = &app.popup {
        match p {
            Popup::Quit => &[("Enter", "key.yes"), ("Esc", "key.no")],
            Popup::Script => &[
                ("←→", "key.choose"),
                ("Enter", "key.done"),
                ("↑↓", "key.scroll"),
                ("Esc", "key.no"),
            ],
            _ => &[("Esc", "key.close")],
        }
    } else if app.chat.open {
        match app.chat.view {
            _ if app.chat.busy => &[("Esc", "key.stop")],
            View::Key => &[("Enter", "key.save"), ("Esc", "key.back")],
            View::Talk => &[
                ("Enter", "key.send"),
                ("Tab", "key.options"),
                ("^Z", "key.undo"),
                ("^N", "key.new_talk"),
                ("Esc", "key.close"),
            ],
            View::Options => &[
                ("↑↓", "key.move"),
                ("Enter", "key.choose"),
                ("Esc", "key.back"),
            ],
        }
    } else if app.editing.is_some() {
        &[("Enter", "key.done"), ("Esc", "key.cancel")]
    } else {
        match (app.screen, app.focus) {
            (Screen::Setup, Focus::Scripts) => &[("↑↓", "key.move"), ("Enter", "key.choose")],
            (Screen::Setup, Focus::Settings) => {
                let start = app.settings.as_ref().is_ok_and(|s| app.row == s.rows.len());
                if start {
                    &[
                        ("↑↓", "key.move"),
                        ("Enter", "key.start"),
                        ("Esc", "key.back"),
                    ]
                } else {
                    &[
                        ("↑↓", "key.move"),
                        ("Enter", "key.edit"),
                        ("Esc", "key.back"),
                    ]
                }
            }
            (Screen::Live, _) => &[("s", "key.stop")],
            (Screen::Report, _) => &[
                ("←→", "key.pages"),
                ("r", "key.again"),
                ("n", "key.new"),
                ("w", "key.save"),
            ],
        }
    };
    let typing = app.editing.is_some() || app.chat.open;
    let always: &[(&str, &str)] = if app.popup.is_some() || typing {
        &[]
    } else if app.running() {
        &[("l", "key.lang"), ("?", "key.help"), ("q", "key.quit")]
    } else {
        &[
            ("a", "key.ai"),
            ("l", "key.lang"),
            ("?", "key.help"),
            ("q", "key.quit"),
        ]
    };
    let mut spans = vec![Span::raw(" ")];
    for (key, what) in keys.iter().chain(always) {
        spans.push(key.bold());
        spans.push(format!(" {}  ", app.lang.get(what)).fg(QUIET));
    }
    f.render_widget(Line::from(spans), area);
}

fn popup(f: &mut Frame, area: Rect, app: &mut App) {
    let Some(p) = &app.popup else { return };
    let (title, body) = match p {
        Popup::Help => ("help.title", app.lang.get("help.body")),
        Popup::Quit => ("quit.title", app.lang.get("quit.body")),
        Popup::Error(e) => ("error.title", e.as_str()),
        Popup::Script => return script_popup(f, area, app),
    };
    let width = area.width.saturating_sub(4).min(78);
    let text = Paragraph::new(body).wrap(Wrap { trim: false });
    // Two columns of border and two of padding.
    let lines = text.line_count(width - 4) as u16;
    let area = area.centered(
        Constraint::Length(width),
        Constraint::Length((lines + 2).min(area.height)),
    );
    f.render_widget(Clear, area);
    f.render_widget(text.block(panel(app.lang.get(title), true)), area);
}

/// The whole script and the servers in it, so that approving is an informed choice.
fn script_popup(f: &mut Frame, area: Rect, app: &mut App) {
    let Some(d) = &app.chat.draft else { return };
    let lang = app.lang;
    let area = area.centered(
        Constraint::Length(area.width.saturating_sub(4).min(100)),
        Constraint::Length(area.height.saturating_sub(2)),
    );
    let block = panel(lang.get("ai.script.title"), true);
    let inside = block.inner(area);
    f.render_widget(Clear, area);
    f.render_widget(block, area);

    let path = clean(&d.path.display().to_string());
    let mut about = vec![if d.replaces {
        let text = lang.fill("ai.script.replaces", &[("path", &path)]);
        Line::from(text.fg(Color::Red))
    } else {
        lang.fill("ai.script.new", &[("path", &path)]).into()
    }];
    if !d.targets.is_empty() {
        let targets = d.targets.join(", ");
        about.push(
            lang.fill("ai.script.targets", &[("targets", &targets)])
                .into(),
        );
    }
    if d.content.contains("env.") {
        about.push(lang.get("ai.script.env").into());
    }
    about.push(lang.get("ai.script.about").fg(QUIET).into());
    let about = Paragraph::new(about).wrap(Wrap { trim: true });
    let lines = (about.line_count(inside.width) as u16).min(inside.height / 2);
    let [top, code, answer] = Layout::vertical([
        Constraint::Length(lines),
        Constraint::Min(3),
        Constraint::Length(1),
    ])
    .areas(inside);
    f.render_widget(about, top);

    let content = clean_lines(&d.content);
    let text = Paragraph::new(content).wrap(Wrap { trim: false });
    let lines = text.line_count(code.width.saturating_sub(2)) as u16;
    let last = lines.saturating_sub(code.height.saturating_sub(2));
    app.popup_scroll = app.popup_scroll.min(last);
    let mut block = Block::bordered()
        .border_type(BorderType::Rounded)
        .border_style(Style::new().fg(QUIET));
    if last > 0 {
        let at = format!(" ↑↓ {}/{last} ", app.popup_scroll);
        block = block.title_bottom(Line::from(at.fg(QUIET)).right_aligned());
    }
    f.render_widget(text.scroll((app.popup_scroll, 0)).block(block), code);

    let button = |key: &str, on: bool| {
        let text = format!(" {} ", lang.get(key));
        if on {
            text.fg(ACCENT).bold().reversed()
        } else {
            text.into()
        }
    };
    let buttons = vec![
        button("ai.script.yes", d.yes),
        "  ".into(),
        button("ai.script.no", !d.yes),
    ];
    f.render_widget(Line::from(buttons), answer);
}

// ---- Assistant ----

fn chat(f: &mut Frame, area: Rect, app: &mut App) {
    match app.chat.view {
        View::Key => chat_key(f, area, app),
        View::Talk => chat_talk(f, area, app),
        View::Options => chat_options(f, area, app),
    }
}

fn chat_key(f: &mut Frame, area: Rect, app: &App) {
    let lang = app.lang;
    let block = panel(lang.get("ai.title"), true);
    let inside = block.inner(area);
    f.render_widget(block, area);
    // Never the key itself, only how much of it has arrived.
    let field = if app.chat.busy {
        lang.get("ai.key.checking").to_string()
    } else {
        let typed = app.chat.key.chars().count();
        let room = inside.width.saturating_sub(10) as usize;
        let count = if typed > 0 {
            format!(" {typed}")
        } else {
            String::new()
        };
        format!("{}▏{count}", "•".repeat(typed.min(room)))
    };
    let mut lines: Vec<Line> = vec![
        lang.get("ai.key.ask").bold().into(),
        field.fg(ACCENT).bold().into(),
        Line::default(),
    ];
    lines.extend(lang.get("ai.key.about").lines().map(Line::from));
    let text = Paragraph::new(lines).wrap(Wrap { trim: true });
    f.render_widget(text, inside);
}

fn chat_options(f: &mut Frame, area: Rect, app: &App) {
    let lang = app.lang;
    let models = app.chat.models();
    let current = app.chat.model();
    let mut items: Vec<ListItem> = models
        .iter()
        .map(|(id, name)| {
            let mark = if *id == current { "●" } else { "○" };
            ListItem::new(format!("{mark} {}", clean(name)))
        })
        .collect();
    let hint = app.chat.key_hint();
    let change = lang.fill("ai.key.change", &[("key", &hint)]);
    items.push(ListItem::new(change));
    items.push(ListItem::new(lang.get("ai.key.delete")));
    let [list, about] = Layout::vertical([
        Constraint::Length(items.len() as u16 + 2),
        Constraint::Min(3),
    ])
    .areas(area);
    let title = panel(lang.get("ai.options"), true);
    select(f, list, items, app.chat.row, title, true);
    let key = if app.chat.row < models.len() {
        "ai.model.about"
    } else {
        "ai.key.stored"
    };
    let text = Paragraph::new(lang.get(key)).wrap(Wrap { trim: true });
    f.render_widget(text.block(panel(lang.get("help.title"), false)), about);
}

fn chat_talk(f: &mut Frame, area: Rect, app: &mut App) {
    let lang = app.lang;
    let [log, input] = Layout::vertical([Constraint::Min(3), Constraint::Length(3)]).areas(area);
    let mut block = panel(lang.get("ai.title"), true);
    let mut lines: Vec<Line> = Vec::new();
    if app.chat.log.is_empty() {
        lines.extend(lang.get("ai.hello").lines().map(Line::from));
        lines.push(Line::default());
        for (i, s) in suggestions(app).into_iter().enumerate() {
            let chosen = i == app.chat.row && app.chat.input.is_empty();
            lines.push(if chosen {
                Line::from(vec!["❯ ".fg(ACCENT), s.reversed()])
            } else {
                format!("  {s}").into()
            });
        }
    }
    for e in &app.chat.log {
        match e {
            Entry::Person(t) => {
                lines.push(Line::default());
                lines.push(vec!["❯ ".fg(ACCENT), clean(t).bold()].into());
            }
            Entry::Claude(t) => lines.extend(markdown(t)),
            Entry::Did(true, t) => {
                lines.push(vec!["✓ ".fg(Color::Green), t.as_str().into()].into())
            }
            Entry::Did(false, t) => lines.push(vec!["✗ ".fg(Color::Red), t.as_str().into()].into()),
            Entry::Note(t) => lines.push(t.as_str().fg(QUIET).into()),
        }
    }
    if app.chat.busy {
        lines.push(lang.get("ai.thinking").fg(QUIET).into());
    }
    let inside = block.inner(log);
    let text = Paragraph::new(lines).wrap(Wrap { trim: false });
    let last = (text.line_count(inside.width) as u16).saturating_sub(inside.height);
    let up = app.chat.up.min(last);
    if last > 0 {
        let at = format!(" ↑↓ {}/{last} ", last - up);
        block = block.title_bottom(Line::from(at.fg(QUIET)).right_aligned());
    }
    f.render_widget(text.scroll((last - up, 0)).block(block), log);
    app.chat.max_up = last;

    let block = panel(lang.get("ai.input"), !app.chat.busy);
    let room = (block.inner(input).width as usize).saturating_sub(1);
    let typed = format!("{}▏", tail(&app.chat.input, room));
    f.render_widget(Paragraph::new(typed).block(block), input);
}

/// The little Markdown that answers contain: headings, lists, **bold** and code.
fn markdown(text: &str) -> Vec<Line<'static>> {
    let mut code = false;
    let mut lines = Vec::new();
    for line in text.trim_end().lines() {
        let start = line.trim_start();
        if start.starts_with("```") {
            code = !code;
        } else if code {
            lines.push(format!("  {line}").fg(Color::Cyan).into());
        } else if let Some(title) = start.strip_prefix('#') {
            let title = title.trim_start_matches('#').replace("**", "");
            lines.push(title.trim().to_string().bold().into());
        } else {
            let indent = " ".repeat(line.len() - start.len());
            let item = start.strip_prefix("- ").or(start.strip_prefix("* "));
            let mut spans = vec![Span::raw(match item {
                Some(_) => format!("{indent}• "),
                None => indent,
            })];
            for (i, part) in item.unwrap_or(start).split("**").enumerate() {
                for (j, piece) in part.split('`').enumerate() {
                    let mut span = Span::raw(piece.to_string());
                    if i % 2 == 1 {
                        span = span.bold();
                    }
                    if j % 2 == 1 {
                        span = span.fg(Color::Cyan);
                    }
                    spans.push(span);
                }
            }
            lines.push(spans.into());
        }
    }
    lines
}

// ---- Set up ----

fn setup(f: &mut Frame, area: Rect, app: &App) {
    let rows = app.settings.as_ref().map_or(1, |s| s.rows.len() + 1) as u16;
    let (list, settings, about) = if area.width >= WIDE {
        let [left, right] =
            Layout::horizontal([Constraint::Percentage(48), Constraint::Fill(1)]).areas(area);
        let [settings, about] =
            Layout::vertical([Constraint::Max(rows + 2), Constraint::Min(6)]).areas(right);
        (left, settings, about)
    } else {
        Layout::vertical([
            Constraint::Min(4),
            Constraint::Max(rows + 2),
            Constraint::Length(5),
        ])
        .areas(area)
        .into()
    };

    let lang = app.lang;
    let on_list = app.focus == Focus::Scripts;
    let mut items: Vec<ListItem> = app
        .scripts
        .iter()
        .map(|s| ListItem::new(script_name(s, lang)))
        .collect();
    if items.len() == 1 {
        items.push(ListItem::new(lang.get("scripts.none").fg(QUIET)));
    }
    select(
        f,
        list,
        items,
        app.selected,
        panel(lang.get("scripts.title"), on_list),
        on_list,
    );

    let title = panel(lang.get("settings.title"), !on_list);
    let mut explain = match app.scripts[app.selected] {
        Script::Practice => lang.get("scripts.practice.about"),
        Script::File(_) => lang.get("scripts.file.about"),
    }
    .to_string();
    match &app.settings {
        Err(e) => {
            let text = vec![
                Line::from(lang.get("scripts.broken").fg(Color::Red)),
                Line::from(e.as_str()),
            ];
            let text = Paragraph::new(text).wrap(Wrap { trim: true });
            f.render_widget(text.block(title), settings.union(about));
            return;
        }
        Ok(s) => {
            let labels: Vec<String> = s.rows.iter().map(|r| clean(&r.0.label(lang))).collect();
            let wide = labels.iter().map(|l| l.width()).max().unwrap_or(0);
            let mut items: Vec<ListItem> = Vec::new();
            for (i, (label, (_, value))) in labels.iter().zip(&s.rows).enumerate() {
                let label = pad(label, wide + 2);
                items.push(ListItem::new(match &app.editing {
                    Some(text) if i == app.row => {
                        // The end of the text stays in view while a long address is typed.
                        let room = (settings.width as usize).saturating_sub(wide + 9);
                        Line::from(vec![
                            label.into(),
                            Span::styled(
                                format!("{}▏", tail(text, room)),
                                Style::new().fg(ACCENT).add_modifier(Modifier::BOLD),
                            ),
                        ])
                    }
                    _ if value.is_empty() => {
                        Line::from(vec![label.into(), lang.get("settings.unset").fg(QUIET)])
                    }
                    _ => Line::from(vec![label.into(), value.as_str().bold()]),
                }));
            }
            items.push(ListItem::new(
                format!("▶ {}", lang.get("settings.start")).bold(),
            ));
            // While typing, the field itself is highlighted instead of the row.
            let highlight = !on_list && app.editing.is_none();
            select(f, settings, items, app.row, title, highlight);
            if !on_list {
                explain = match s.rows.get(app.row) {
                    Some((field, _)) => field.about(lang),
                    None => lang.get("settings.start.about").to_string(),
                };
            }
        }
    }
    let text = Paragraph::new(explain).wrap(Wrap { trim: true });
    f.render_widget(text.block(panel(lang.get("help.title"), false)), about);
}

fn script_name(s: &Script, lang: Lang) -> String {
    match s {
        Script::Practice => lang.get("scripts.practice").to_string(),
        s => clean(&s.name()),
    }
}

fn select(
    f: &mut Frame,
    area: Rect,
    items: Vec<ListItem>,
    selected: usize,
    block: Block,
    active: bool,
) {
    let style = if active {
        Style::new().add_modifier(Modifier::REVERSED)
    } else {
        Style::new()
    };
    let list = List::new(items)
        .block(block)
        .highlight_style(style)
        .highlight_symbol(Span::styled("❯ ", Style::new().fg(ACCENT)));
    let mut state = ListState::default().with_selected(Some(selected));
    f.render_stateful_widget(list, area, &mut state);
}

// ---- Run ----

fn live(f: &mut Frame, area: Rect, app: &App) {
    let Some(run) = &app.run else { return };
    let lang = app.lang;
    let [progress, tiles, charts, now] = Layout::vertical([
        Constraint::Length(3),
        Constraint::Length(4),
        Constraint::Min(6),
        Constraint::Length(5),
    ])
    .areas(area);

    let last = run.ticks.last();
    let elapsed = last.map_or(0.0, |t| t.elapsed_secs);
    let total = run.options.duration.as_secs_f64();
    let state = if run.stopping || (total > 0.0 && elapsed >= total) {
        "live.stopping"
    } else if last.is_none() {
        "live.starting"
    } else {
        "live.running"
    };
    let time = |s: f64| lang.time(Duration::from_secs_f64(s));
    let label = if total > 0.0 {
        let (elapsed, total) = (time(elapsed.min(total)), time(total));
        lang.fill("live.elapsed", &[("elapsed", &elapsed), ("total", &total)])
    } else {
        lang.fill("live.elapsed_open", &[("elapsed", &time(elapsed))])
    };
    let ratio = if total > 0.0 {
        (elapsed / total).min(1.0)
    } else {
        0.0
    };
    let title = format!("{} · {}", lang.get(state), script_name(&run.script, lang));
    let label = Line::from(format!(" {label} ").bold()).right_aligned();
    let block = panel(&title, true).title(label);
    let bar = "█".repeat((ratio * block.inner(progress).width as f64).round() as usize);
    f.render_widget(Paragraph::new(bar.fg(ACCENT)).block(block), progress);

    let failed = percent(run.errors, run.requests);
    let (rps, p95, users) = last.map_or(("-".into(), "-".into(), "-".into()), |t| {
        (
            group(t.rps.round() as u64),
            if t.requests > 0 {
                ms(t.p95_ms)
            } else {
                "-".into()
            },
            format!("{} / {}", group(t.active_vusers), group(t.target_vusers)),
        )
    });
    draw_tiles(
        f,
        tiles,
        [
            (lang.get("tile.rps"), rps, None),
            (lang.get("tile.p95"), p95, None),
            (
                lang.get("tile.errors"),
                format!("{} ({failed}%)", group(run.errors)),
                Some(run.errors == 0),
            ),
            (lang.get("tile.vusers"), users, None),
        ],
    );
    draw_charts(f, charts, &run.ticks, total, lang);

    let text = Paragraph::new(now_text(run, lang)).wrap(Wrap { trim: true });
    f.render_widget(text.block(panel(lang.get("live.now"), false)), now);
}

fn now_text(run: &Run, lang: Lang) -> Vec<Line<'static>> {
    let Some(t) = run.ticks.last() else {
        return vec![lang.get("live.now.wait").into()];
    };
    let bad = |s: String| Line::from(format!("✗ {s}")).fg(Color::Red);
    let mut lines = Vec::new();
    // The most serious first, because there is only room for a few lines.
    if let Some(e) = &run.script_error {
        lines.push(bad(lang.fill("live.now.script", &[("error", e)])));
    }
    if t.errors > 0 {
        let (errors, requests) = (group(t.errors), group(t.requests));
        let values = [("errors", errors.as_str()), ("requests", &requests)];
        lines.push(bad(lang.fill("live.now.errors", &values)));
    }
    if t.dropped_iterations > 0 {
        let n = group(t.dropped_iterations);
        lines.push(bad(lang.fill("live.now.dropped", &[("n", &n)])));
    }
    lines.push(if t.requests == 0 {
        lang.get("live.now.none").into()
    } else {
        let (users, rps) = (group(t.active_vusers), group(t.rps.round() as u64));
        let p95 = ms(t.p95_ms);
        let values = [("users", users.as_str()), ("rps", &rps), ("p95", &p95)];
        lang.fill("live.now.ok", &values).into()
    });
    lines
}

/// Name, value, and whether the value is good (`None` if it is neither good nor bad).
type Tile<'a> = (&'a str, String, Option<bool>);

fn draw_tiles(f: &mut Frame, area: Rect, tiles: [Tile; 4]) {
    let cells: [Rect; 4] = Layout::horizontal([Constraint::Fill(1); 4]).areas(area);
    for (cell, (name, value, good)) in cells.into_iter().zip(tiles) {
        let value = match good {
            None => value.bold(),
            Some(true) => format!("✓ {value}").fg(Color::Green).bold(),
            Some(false) => format!("✗ {value}").fg(Color::Red).bold(),
        };
        let block = Block::bordered()
            .border_type(BorderType::Rounded)
            .border_style(Style::new().fg(QUIET));
        let text = vec![Line::from(name.fg(QUIET)), Line::from(value)];
        f.render_widget(
            Paragraph::new(text)
                .alignment(Alignment::Center)
                .block(block),
            cell,
        );
    }
}

/// `total` is the planned length in seconds, 0 if the test ends by itself.
fn draw_charts(f: &mut Frame, area: Rect, ticks: &[Tick], total: f64, lang: Lang) {
    // Low charts are hard to read, so they are stacked only where there is height for it.
    let areas: [Rect; 2] = if area.width >= WIDE || area.height < 16 {
        Layout::horizontal([Constraint::Fill(1); 2]).areas(area)
    } else {
        Layout::vertical([Constraint::Fill(1); 2]).areas(area)
    };
    let ticks = whole_seconds(ticks);
    let end = ticks
        .last()
        .map_or(0.0, |t| t.elapsed_secs)
        .max(total)
        .max(5.0);
    let answered = |value: fn(&Tick) -> f64| {
        let with_answers = ticks.iter().filter(|t| t.requests > 0);
        with_answers.map(|t| (t.elapsed_secs, value(t))).collect()
    };
    let rps = ticks.iter().map(|t| (t.elapsed_secs, t.rps)).collect();
    let title = Line::from(format!(" {} ", lang.get("chart.rps")).fg(ACCENT).bold());
    chart(f, areas[0], title, &[(rps, Color::Cyan)], end, lang);
    let (p50, p95) = if areas[1].width >= 54 {
        (lang.get("chart.p50"), lang.get("chart.p95"))
    } else {
        ("50%", "95%")
    };
    let title = format!(" {}  ", lang.get("chart.latency"));
    let title = Line::from(vec![
        title.fg(ACCENT).bold(),
        format!("━ {p50}  ").fg(Color::Cyan),
        format!("━ {p95} ").fg(Color::Magenta),
    ]);
    let lines = [
        (answered(|t| t.p95_ms), Color::Magenta),
        (answered(|t| t.p50_ms), Color::Cyan),
    ];
    chart(f, areas[1], title, &lines, end, lang);
}

/// The last tick covers only what was left of a second. Its rate says little, and over a
/// few milliseconds it can be far off.
fn whole_seconds(ticks: &[Tick]) -> &[Tick] {
    match ticks {
        [rest @ .., before, last] if last.elapsed_secs - before.elapsed_secs < 0.9 => {
            &ticks[..rest.len() + 1]
        }
        _ => ticks,
    }
}

fn chart(
    f: &mut Frame,
    area: Rect,
    title: Line,
    lines: &[(Vec<(f64, f64)>, Color)],
    end: f64,
    lang: Lang,
) {
    let lines: Vec<_> = lines
        .iter()
        .map(|(p, c)| (thin(p, area.width as usize * 2, end), *c))
        .collect();
    let highest = lines.iter().flat_map(|l| &l.0).map(|p| p.1);
    let top = round_up(highest.fold(0.0, f64::max));
    let sets = lines
        .iter()
        .map(|(points, color)| {
            Dataset::default()
                .marker(Marker::Braille)
                .graph_type(GraphType::Line)
                .style(Style::new().fg(*color))
                .data(points)
        })
        .collect();
    let quiet = Style::new().fg(QUIET);
    let x = [0.0, end / 2.0, end].map(|s| lang.time(Duration::from_secs_f64(s)));
    let y = [0.0, top / 2.0, top].map(number);
    let chart = Chart::new(sets)
        .block(
            Block::bordered()
                .border_type(BorderType::Rounded)
                .border_style(quiet)
                .title(title),
        )
        .legend_position(None)
        .x_axis(Axis::default().style(quiet).bounds([0.0, end]).labels(x))
        .y_axis(Axis::default().style(quiet).bounds([0.0, top]).labels(y));
    f.render_widget(chart, area);
}

/// Keeps the lowest and highest point of every column, so a long test draws fast and no
/// spike disappears.
fn thin(points: &[(f64, f64)], columns: usize, end: f64) -> Vec<(f64, f64)> {
    if points.len() <= columns * 2 || columns == 0 {
        return points.to_vec();
    }
    let column = |p: &(f64, f64)| (p.0 / end * columns as f64) as usize;
    let mut out = Vec::new();
    for part in points.chunk_by(|a, b| column(a) == column(b)) {
        let low = part.iter().min_by(|a, b| a.1.total_cmp(&b.1));
        let high = part.iter().max_by(|a, b| a.1.total_cmp(&b.1));
        let mut pair: Vec<_> = low.into_iter().chain(high).copied().collect();
        pair.sort_by(|a, b| a.0.total_cmp(&b.0));
        out.extend(pair);
    }
    out
}

/// The next number with one or two digits before the zeros, so the labels are easy to read.
fn round_up(v: f64) -> f64 {
    if !v.is_finite() || v <= 0.0 {
        return 1.0;
    }
    let unit = 10f64.powf(v.log10().floor());
    let steps = [1.0, 1.2, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0];
    let step = steps.into_iter().find(|s| s * unit >= v).unwrap_or(10.0);
    step * unit
}

fn number(v: f64) -> String {
    if v >= 10.0 || v.fract() == 0.0 {
        group(v.round() as u64)
    } else {
        format!("{v:.2}")
    }
}

// ---- Report ----

fn report(f: &mut Frame, area: Rect, app: &mut App) {
    let Some((r, goals)) = &app.report else {
        return;
    };
    let lang = app.lang;
    let [tabs, body] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(area);
    let mut spans = vec![Span::raw(" ")];
    for (i, (page, key)) in PAGES.iter().enumerate() {
        let text = format!(" {} {} ", i + 1, lang.get(key));
        spans.push(if *page == app.page {
            text.fg(ACCENT).bold().reversed()
        } else {
            text.into()
        });
        spans.push(" ".into());
    }
    f.render_widget(Line::from(spans), tabs);

    let width = body.width.saturating_sub(4) as usize;
    let (area, text, title) = match app.page {
        Page::Summary => {
            let text = Text::from(summary(r, goals, lang));
            let words = Paragraph::new(text.clone()).wrap(Wrap { trim: true });
            let lines = words.line_count(width as u16) as u16 + 2;
            let [words, tiles, charts] = Layout::vertical([
                Constraint::Max(lines),
                Constraint::Length(4),
                Constraint::Min(6),
            ])
            .areas(body);
            let t = &r.total;
            draw_tiles(
                f,
                tiles,
                [
                    (lang.get("tile.requests"), group(t.count), None),
                    (lang.get("tile.rps"), group(r.rps.round() as u64), None),
                    (lang.get("tile.p95"), ms(t.p95_ms), None),
                    (
                        lang.get("tile.errors"),
                        format!("{} ({}%)", group(t.errors), percent(t.errors, t.count)),
                        Some(t.errors == 0),
                    ),
                ],
            );
            draw_charts(f, charts, &r.timeline, 0.0, lang);
            (words, text, "report.summary")
        }
        Page::Requests => (body, requests(r, width, lang).into(), "report.requests"),
        Page::Steps => (body, steps(r, width, lang).into(), "report.steps"),
        Page::Errors => (body, errors(r, lang).into(), "report.errors"),
    };
    let text = Paragraph::new(text).wrap(Wrap { trim: false });
    let lines = text.line_count(area.width.saturating_sub(4)) as u16;
    app.max_scroll = lines.saturating_sub(area.height.saturating_sub(2));
    let scroll = app.scroll.min(app.max_scroll);
    let mut block = panel(lang.get(title), true);
    if app.max_scroll > 0 {
        let at = format!(" ↑↓ {scroll}/{} ", app.max_scroll);
        block = block.title_bottom(Line::from(at.fg(QUIET)).right_aligned());
    }
    f.render_widget(text.scroll((scroll, 0)).block(block), area);
}

fn summary(r: &Report, goals: &[GoalResult], lang: Lang) -> Vec<Line<'static>> {
    let t = &r.total;
    let passed = goals.iter().all(|g| g.ok);
    let mark = |ok: bool| {
        if ok {
            ("✓", Color::Green)
        } else {
            ("✗", Color::Red)
        }
    };
    let (sign, color) = mark(passed);
    let verdict = if passed {
        "report.passed"
    } else {
        "report.failed"
    };
    let mut verdict = vec![format!("{sign} {}", lang.get(verdict)).fg(color).bold()];
    let time = lang.time(Duration::from_secs_f64(r.duration_secs));
    if r.end_reason == "interrupted" {
        let text = lang.fill("report.stopped", &[("time", &time)]);
        verdict.push(format!("  {text}").into());
    }
    let mut lines = vec![Line::from(verdict)];
    if r.end_reason == "init_failed" {
        lines.push(lang.get("report.init_failed").fg(Color::Red).into());
    }
    if t.count > 0 {
        let (count, rps) = (group(t.count), group(r.rps.round() as u64));
        let values = [("count", count.as_str()), ("time", &time), ("rps", &rps)];
        lines.push(lang.fill("report.read.speed", &values).into());
        let (p50, p95, max) = (ms(t.p50_ms), ms(t.p95_ms), ms(t.max_ms));
        let values = [("p50", p50.as_str()), ("p95", &p95), ("max", &max)];
        lines.push(lang.fill("report.read.latency", &values).into());
        lines.push(if t.errors == 0 {
            lang.get("report.read.no_errors").into()
        } else {
            let (errors, share) = (group(t.errors), percent(t.errors, t.count));
            let values = [("errors", errors.as_str()), ("percent", &share)];
            lang.fill("report.read.errors", &values).into()
        });
    }
    if r.dropped_iterations > 0 {
        let n = group(r.dropped_iterations);
        lines.push(lang.fill("report.read.dropped", &[("n", &n)]).into());
    }
    if r.hard_stopped {
        lines.push(lang.get("report.hard_stopped").into());
    }
    lines.push(Line::default());
    lines.push(heading(lang.get("report.goals")));
    for g in goals {
        let (sign, color) = mark(g.ok);
        let show = |v: f64| match g.name {
            "p95_ms" => ms(v),
            _ => format!("{}", (v * 100.0).round() / 100.0),
        };
        let (actual, limit) = (show(g.actual), show(g.limit));
        let values = [("actual", actual.as_str()), ("limit", &limit)];
        let text = lang.fill(&format!("goal.{}", g.name), &values);
        lines.push(vec![format!("{sign} ").fg(color), text.into()].into());
    }
    lines
}

fn heading(s: &str) -> Line<'static> {
    s.to_string().fg(ACCENT).bold().into()
}

fn requests(r: &Report, width: usize, lang: Lang) -> Vec<Line<'static>> {
    // On a narrow screen the least important columns go first.
    let all = [
        ("report.col.count", 11, 0),
        ("report.col.errors", 9, 0),
        ("report.col.mean", 10, 90),
        ("report.col.p50", 10, 0),
        ("report.col.p95", 10, 0),
        ("report.col.p99", 10, 80),
        ("report.col.max", 10, 70),
    ];
    let shown: Vec<_> = all.iter().filter(|c| width >= c.2).collect();
    let name_width = width.saturating_sub(shown.iter().map(|c| c.1).sum());
    let row = |name: &str, value: &dyn Fn(&str) -> String| {
        let mut line = pad(&cut(name, name_width.saturating_sub(1)), name_width);
        for (key, width, _) in &shown {
            let v = value(key);
            line.push_str(&" ".repeat(width - v.width().min(*width)));
            line.push_str(&v);
        }
        line
    };
    let values = |name: &str, s: &LatencySummary| {
        row(name, &|key| match key {
            "report.col.count" => group(s.count),
            "report.col.errors" => group(s.errors),
            "report.col.mean" => ms(s.mean_ms),
            "report.col.p50" => ms(s.p50_ms),
            "report.col.p95" => ms(s.p95_ms),
            "report.col.p99" => ms(s.p99_ms),
            _ => ms(s.max_ms),
        })
    };
    let title = row(lang.get("report.col.name"), &|key| lang.get(key).into());
    let mut lines = vec![Line::from(title.fg(QUIET))];
    for (name, s) in &r.requests {
        let line = Line::from(values(&clean(name), s));
        lines.push(if s.errors > 0 {
            line.fg(Color::Red)
        } else {
            line
        });
    }
    lines.push(values(lang.get("report.all"), &r.total).bold().into());
    lines.push(Line::default());
    lines.push(lang.get("report.columns.about").fg(QUIET).into());
    lines
}

fn steps(r: &Report, width: usize, lang: Lang) -> Vec<Line<'static>> {
    let Some(p) = r.total.phases.as_ref().filter(|p| p.all.requests > 0) else {
        return vec![lang.get("steps.none").into()];
    };
    let names = PHASE_NAMES.map(|n| lang.get(&format!("steps.{n}")));
    let name_width = names.iter().map(|n| n.width()).max().unwrap_or(0) + 2;
    let bar_width = width.saturating_sub(name_width + 12).min(60);
    // Both groups share one scale, so their bars can be compared.
    let longest =
        (p.all.phase_ms.iter().chain(&p.slowest.phase_ms)).fold(1e-9, |a: f64, b| a.max(*b));
    let extra: Vec<f64> = (p.slowest.phase_ms.iter())
        .zip(&p.all.phase_ms)
        .map(|(slow, all)| slow - all)
        .collect();
    let culprit = (0..extra.len()).max_by(|a, b| extra[*a].total_cmp(&extra[*b]));
    let culprit = culprit.filter(|i| extra[*i] > 0.0);

    let mut lines = Vec::new();
    let slowest = group(p.slowest.requests);
    for (title, g, slow) in [
        ("steps.all", &p.all, false),
        ("steps.slowest", &p.slowest, true),
    ] {
        let mean = ms(g.mean_ms);
        lines.push(heading(
            &lang.fill(title, &[("n", &slowest), ("ms", &mean)]),
        ));
        for (i, name) in names.iter().enumerate() {
            let v = g.phase_ms[i];
            let bar = "█".repeat((v / longest * bar_width as f64).round() as usize);
            let color = if slow && culprit == Some(i) {
                Color::Red
            } else {
                Color::Cyan
            };
            lines.push(
                vec![
                    pad(name, name_width).into(),
                    bar.fg(color),
                    format!(" {}", ms(v)).into(),
                ]
                .into(),
            );
        }
        lines.push(Line::default());
    }
    if let Some(i) = culprit {
        lines.push(lang.fill("steps.culprit", &[("step", names[i])]).into());
    }
    let (connects, requests) = (group(p.connects), group(r.total.count));
    let values = [("connects", connects.as_str()), ("requests", &requests)];
    lines.push(lang.fill("steps.connects", &values).fg(QUIET).into());
    lines
}

fn errors(r: &Report, lang: Lang) -> Vec<Line<'static>> {
    let mut lines = Vec::new();
    let row = |ok: bool, name: &str, detail: String| {
        let mark = if ok {
            "✓ ".fg(Color::Green)
        } else {
            "✗ ".fg(Color::Red)
        };
        Line::from(vec![mark, clean(name).into(), format!("  {detail}").bold()])
    };
    if !r.total.error_kinds.is_empty() {
        lines.push(heading(lang.get("errors.kinds")));
        for (kind, n) in &r.total.error_kinds {
            lines.push(row(false, kind, group(*n)));
        }
        lines.push(Line::default());
    }
    if !r.script_errors.is_empty() {
        lines.push(heading(lang.get("errors.script")));
        for (e, n) in &r.script_errors {
            lines.push(row(false, e, group(*n)));
        }
        lines.push(Line::default());
    }
    if lines.is_empty() && r.checks.values().all(|c| c.fails == 0) {
        lines.push(lang.get("errors.none").fg(Color::Green).into());
        lines.push(Line::default());
    }
    if !r.checks.is_empty() {
        lines.push(heading(lang.get("errors.checks")));
        for (name, c) in &r.checks {
            let of = format!("{} / {}", group(c.passes), group(c.passes + c.fails));
            lines.push(row(c.fails == 0, name, of));
        }
        lines.push(Line::default());
    }
    let mut seen = std::collections::HashSet::new();
    let samples = r.error_samples.iter();
    let first: Vec<_> = samples
        .filter(|e| seen.insert((&e.name, &e.error)))
        .collect();
    if !first.is_empty() {
        lines.push(heading(lang.get("errors.samples")));
    }
    for e in first {
        let what = format!("{} {}", e.method, e.url);
        lines.push(row(false, &what, clean(&e.error)));
        let answer = if e.response_body.is_empty() {
            &e.detail
        } else {
            &e.response_body
        };
        let answer: String = clean(answer).chars().take(300).collect();
        if !answer.trim().is_empty() {
            lines.push(format!("  {answer}").fg(QUIET).into());
        }
    }
    lines
}

fn percent(part: u64, of: u64) -> String {
    format!("{:.2}", part as f64 * 100.0 / of.max(1) as f64)
}

/// Fills up with spaces to a width in columns; Korean letters take two.
fn pad(s: &str, width: usize) -> String {
    format!("{s}{}", " ".repeat(width.saturating_sub(s.width())))
}

/// Cuts at a width in columns.
fn cut(s: &str, width: usize) -> String {
    if s.width() <= width {
        return s.to_string();
    }
    let mut out = String::new();
    let mut used = 1;
    for c in s.chars() {
        used += c.width().unwrap_or(0);
        if used > width {
            break;
        }
        out.push(c);
    }
    out + "…"
}

/// The end of the text that fits into a width in columns.
fn tail(s: &str, width: usize) -> &str {
    let mut used = 0;
    for (i, c) in s.char_indices().rev() {
        used += c.width().unwrap_or(0);
        if used > width {
            return &s[i + c.len_utf8()..];
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::super::app::tests::{app, press, started};
    use super::*;
    use ratatui::backend::TestBackend;
    use ratatui::crossterm::event::KeyCode;
    use ratatui::Terminal;
    use sgrinder_engine::runner::CancelToken;
    use sgrinder_engine::{run, Options, RunConfig};

    fn screen(app: &mut App, w: u16, h: u16) -> String {
        let mut t = Terminal::new(TestBackend::new(w, h)).unwrap();
        t.draw(|f| draw(f, app)).unwrap();
        t.backend().to_string()
    }

    fn tick(second: u64, requests: u64, errors: u64) -> Tick {
        Tick {
            elapsed_secs: second as f64,
            active_vusers: 3,
            target_vusers: 20,
            requests,
            errors,
            rps: requests as f64,
            p50_ms: 1.0,
            p95_ms: 12.5,
            p99_ms: 20.0,
            failed_checks: 0,
            new_script_errors: Vec::new(),
            dropped_iterations: 0,
        }
    }

    /// A real report, from a script that fails half of its requests.
    async fn finished() -> App {
        let server = sgrinder_engine::target::start(([127, 0, 0, 1], 0).into())
            .await
            .unwrap();
        let source = format!(
            r#"function run()
                 http.get("{0}/", {{ name = "good" }})
                 check(http.get("{0}/?status=500", {{ name = "bad\27[31m" }}).status == 200, "ok")
               end"#,
            server.url()
        );
        let options = Options {
            iterations: Some(5),
            ..Default::default()
        };
        let cfg = RunConfig {
            source,
            chunk_name: "@t".into(),
            options,
            ..Default::default()
        };
        let report = run(cfg, CancelToken::new(), |_| {}).await.unwrap();
        let mut app = started();
        app.on_done(Ok(report));
        app
    }

    #[test]
    fn every_screen_fits_small_and_large_terminals() {
        for (w, h) in [(1, 1), (60, 20), (80, 24), (89, 20), (90, 20), (200, 60)] {
            for lang in [Lang::En, Lang::Ko] {
                let mut a = app();
                a.lang = lang;
                screen(&mut a, w, h);
                press(&mut a, KeyCode::Char('?'));
                screen(&mut a, w, h);
                let mut a = started();
                a.lang = lang;
                screen(&mut a, w, h);
                a.on_tick(tick(1, 0, 0));
                a.on_tick(tick(2, 10, 1));
                screen(&mut a, w, h);
            }
        }
    }

    #[test]
    fn the_assistant_fits_and_never_shows_the_key() {
        use super::super::ai::Entry;
        for (w, h) in [(60, 20), (80, 24), (119, 30), (120, 30), (200, 60)] {
            for lang in [Lang::En, Lang::Ko] {
                let mut a = app();
                a.lang = lang;
                a.open_chat();
                a.on_paste("sk-ant-SECRET");
                let s = screen(&mut a, w, h);
                assert!(!s.contains("SECRET") && s.contains("•••"), "{s}");
                a.chat.view = View::Options;
                screen(&mut a, w, h);
                a.chat.view = View::Talk;
                screen(&mut a, w, h);
                a.chat.log.push(Entry::Person("hi".into()));
                let answer = "# Title\n**bold** and `code`\n- item\n```\nx = 1\n```\n";
                a.chat.log.push(Entry::Claude(answer.repeat(20)));
                let s = screen(&mut a, w, h);
                assert!(s.contains("• item") && !s.contains("**"), "{s}");
            }
        }
    }

    #[test]
    fn live_screen_shows_the_engines_numbers() {
        let mut a = started();
        a.on_tick(tick(1, 1000, 0));
        a.on_tick(tick(2, 1234, 2));
        let s = screen(&mut a, 120, 30);
        for text in ["1,234", "12.50ms", "✗ 2 (0.09%)", "3 / 20", "2s of 20s"] {
            assert!(s.contains(text), "{text} is missing:\n{s}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn report_pages_show_what_happened() {
        let mut a = finished().await;
        let s = screen(&mut a, 120, 30);
        for text in ["NOT PASSED", "10 requests", "5 requests failed (50.00%)"] {
            assert!(s.contains(text), "{text} is missing:\n{s}");
        }
        press(&mut a, KeyCode::Char('2'));
        let s = screen(&mut a, 120, 30);
        assert!(s.contains("good") && s.contains("bad [31m"), "{s}");
        press(&mut a, KeyCode::Char('3'));
        let s = screen(&mut a, 120, 30);
        assert!(s.contains("Waiting for the server"), "{s}");
        press(&mut a, KeyCode::Char('4'));
        let s = screen(&mut a, 120, 30);
        assert!(s.contains("HTTP 500  5") && s.contains("0 / 5"), "{s}");

        for page in ['1', '2', '3', '4'] {
            press(&mut a, KeyCode::Char(page));
            for (w, h) in [(60, 20), (90, 24)] {
                a.lang = a.lang.other();
                screen(&mut a, w, h);
                a.scroll = 500;
                screen(&mut a, w, h);
            }
        }
    }

    #[test]
    fn a_partial_last_second_is_not_drawn() {
        let mut ticks = vec![tick(1, 10, 0), tick(2, 10, 0)];
        assert_eq!(whole_seconds(&ticks).len(), 2);
        ticks.push(Tick {
            elapsed_secs: 2.01,
            ..tick(3, 1, 0)
        });
        assert_eq!(whole_seconds(&ticks).len(), 2);
        assert_eq!(whole_seconds(&ticks[..1]).len(), 1);
    }

    #[test]
    fn thinning_keeps_spikes() {
        let mut points: Vec<_> = (0..86_400).map(|i| (i as f64, 5.0)).collect();
        points[40_000].1 = 900.0;
        points[70_000].1 = 0.0;
        let thinned = thin(&points, 200, 86_400.0);
        assert!(thinned.len() <= 402);
        assert!(thinned.contains(&(40_000.0, 900.0)) && thinned.contains(&(70_000.0, 0.0)));
    }

    #[test]
    fn axis_ends_are_round_and_never_below_the_data() {
        for (v, top) in [(0.0, 1.0), (0.35, 0.4), (1.0, 1.0), (4321.0, 5000.0)] {
            assert!((round_up(v) - top).abs() < 1e-9, "{v}");
        }
    }

    #[test]
    fn widths_count_korean_letters_twice() {
        assert_eq!(pad("한글", 6), "한글  ");
        assert_eq!(cut("한글이름", 5), "한글…");
        assert_eq!(tail("ab한글", 5), "b한글");
    }
}
