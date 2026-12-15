#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod analysis;
mod export;
mod library;
mod media;
mod player;
mod runtime;
#[cfg(test)]
mod tests;
mod ui;

use anyhow::{Context, Result, ensure};
use eframe::egui;
use library::{Key, Library};
use player::Player;
use runtime::Job;
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, atomic::Ordering, mpsc},
    thread,
    time::Duration,
};

const FORMATS: &[&str] = &[
    "mp3", "m4a", "wav", "aac", "ogg", "opus", "flac", "webm", "mp4", "mov", "mkv", "wma", "aiff",
    "m4b",
];
const ICON: &[u8] = include_bytes!("../assets/icon.png");

enum Message {
    Progress(String),
    File(String),
    Imported(media::Call),
    Notice(String),
    Done(Result<()>),
}

#[derive(Clone, Copy, PartialEq)]
enum Dialog {
    Guide,
    Clear,
    Pick,
    Export,
}

struct Studio {
    lib: Library,
    player: Player,
    images: ui::Images,
    tx: mpsc::Sender<Message>,
    rx: mpsc::Receiver<Message>,
    job: Option<Job>,
    file: String,
    progress: String,
    notice: String,
    current: Option<Key>,
    trim: [String; 2],
    filter: String,
    search: String,
    results: Vec<(String, usize)>,
    reel_tab: bool,
    sequence: bool,
    dialog: Option<Dialog>,
    reviewed: bool,
    added: usize,
    closing: bool,
}

impl Studio {
    fn new(ctx: &egui::Context, lib: Library) -> Self {
        let (tx, rx) = mpsc::channel();
        ui::init_theme(ctx, &lib.home);
        let first = lib.session.reel.first().or(lib.ranked.first()).cloned();
        let mut app = Self {
            lib,
            player: Player::default(),
            images: ui::Images::new(ctx),
            tx,
            rx,
            job: None,
            file: String::new(),
            progress: String::new(),
            notice: String::new(),
            current: None,
            trim: Default::default(),
            filter: String::new(),
            search: String::new(),
            results: Vec::new(),
            reel_tab: false,
            sequence: false,
            dialog: None,
            reviewed: false,
            added: 0,
            closing: false,
        };
        if let Some(first) = first
            && let Err(e) = app.select(first, false)
        {
            app.notice = e.to_string()
        }
        app
    }

    fn select(&mut self, k: Key, play: bool) -> Result<()> {
        let clip = self.lib.clip(&k);
        self.trim = [ui::precise(clip.start), ui::precise(clip.end)];
        self.current = Some(k);
        self.sequence = play;
        self.player.load(Vec::new());
        self.player.load(clip.samples(&self.lib.home)?);
        if play {
            self.player.play()?
        }
        Ok(())
    }

    fn start(
        &mut self,
        work: impl FnOnce(&Job, &mpsc::Sender<Message>) -> Result<()> + Send + 'static,
    ) -> Result<()> {
        ensure!(self.job.is_none(), "Wait for the current job to finish");
        let tx = self.tx.clone();
        let job = Job {
            home: self.lib.home.clone(),
            cancelled: Arc::default(),
            report: Arc::new(move |s| {
                let _ = tx.send(Message::Progress(s.into()));
            }),
        };
        self.job = Some(job.clone());
        self.notice.clear();
        self.file.clear();
        self.added = 0;
        self.progress = "Starting…".into();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let result = work(&job, &tx);
            let _ = tx.send(Message::Done(result));
        });
        Ok(())
    }

    fn import(&mut self, paths: Vec<PathBuf>, demo: bool) -> Result<()> {
        self.start(move |job, tx| {
            let dir = tempfile::tempdir()?;
            let mut files = if demo {
                media::sample_calls(dir.path())?
            } else {
                Vec::new()
            };
            for path in paths {
                if path.is_dir() {
                    for entry in fs::read_dir(path)? {
                        files.push(entry?.path())
                    }
                } else {
                    files.push(path)
                }
            }
            files.retain(|p| {
                p.is_file()
                    && p.extension()
                        .is_some_and(|x| FORMATS.iter().any(|e| x.eq_ignore_ascii_case(e)))
            });
            ensure!(!files.is_empty(), "No supported audio or video files found");
            files.sort();
            files.dedup();
            let mut model = None;
            for (i, path) in files.iter().enumerate() {
                job.check()?;
                let name = path.file_name().unwrap_or_default().to_string_lossy();
                let _ = tx.send(Message::File(format!(
                    "{} of {} · {name}",
                    i + 1,
                    files.len()
                )));
                match media::import(job, path, demo, &mut model) {
                    Ok(call) => {
                        let _ = tx.send(Message::Imported(call));
                    }
                    Err(e) => {
                        job.check()?;
                        let _ = tx.send(Message::Notice(format!("{name} — {e:#}")));
                    }
                }
            }
            Ok(())
        })
    }

    fn export(&mut self) -> Result<()> {
        self.lib.save()?;
        let Some(mut path) = rfd::FileDialog::new()
            .set_file_name("Baitreel.mp4")
            .add_filter("MP4", &["mp4"])
            .save_file()
        else {
            return Ok(());
        };
        if path.extension().is_none() {
            path.set_extension("mp4");
            ensure!(
                !path.exists(),
                "A video with this name already exists. Choose another name."
            );
        }
        ensure!(
            path.extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("mp4")),
            "Choose a filename ending in .mp4"
        );
        let session = &self.lib.session;
        let reel = export::Reel {
            clips: session.reel.iter().map(|k| self.lib.clip(k)).collect(),
            vertical: session.vertical,
            credit: session.credit.clone(),
        };
        self.start(move |job, tx| {
            reel.render(job, &path)?;
            let _ = tx.send(Message::Notice(format!(
                "Saved video to {}",
                path.display()
            )));
            Ok(())
        })
    }

    fn receive(&mut self) -> Result<()> {
        while let Ok(message) = self.rx.try_recv() {
            match message {
                Message::Progress(text) => self.progress = text,
                Message::File(file) => self.file = file,
                Message::Notice(text) => self.notice = text,
                Message::Imported(c) => {
                    if !self.lib.calls.contains_key(&c.id) {
                        self.lib.calls.insert(c.id.clone(), c);
                        self.added += 1;
                        self.lib.rank();
                        self.refresh_search();
                        if self.current.is_none() {
                            self.select(self.lib.ranked[0].clone(), false)?
                        }
                    }
                }
                Message::Done(result) => {
                    self.job = None;
                    if self.added > 0
                        && self.added == self.lib.calls.len()
                        && self.lib.session.reel.is_empty()
                    {
                        self.lib.pick();
                        self.lib.save()?;
                        self.select(self.lib.session.reel[0].clone(), false)?;
                    } else if self.added == 0 && !self.file.is_empty() && self.notice.is_empty() {
                        self.notice = "These calls are already in the workspace.".into();
                    }
                    result?
                }
            }
        }
        Ok(())
    }

    fn advance(&mut self) -> Result<()> {
        let order = &self.lib.session.reel;
        if self.sequence
            && let Some(i) = order.iter().position(|k| Some(k) == self.current.as_ref())
            && let Some(k) = order.get(i + 1)
        {
            return self.select(k.clone(), true);
        }
        self.sequence = false;
        self.player.seek(0, false)
    }
}

impl eframe::App for Studio {
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        if let Err(e) = self.receive() {
            self.notice = format!("{e:#}")
        }
        if let Some(job) = &self.job {
            ctx.request_repaint_after(Duration::from_millis(70));
            if ctx.input(|i| i.viewport().close_requested()) {
                job.cancelled.store(true, Ordering::Relaxed);
                self.closing = true;
                ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
            }
        } else if self.closing {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close)
        }
        if self.player.playing() {
            ctx.request_repaint_after(Duration::from_millis(25));
            if self.player.finished()
                && let Err(e) = self.advance()
            {
                self.notice = e.to_string()
            }
        }
        if let Err(e) = self.draw(ctx) {
            self.notice = format!("{e:#}")
        }
    }
}

fn main() -> Result<()> {
    whisper_rs::install_logging_hooks();
    let home = dirs::data_local_dir()
        .context("No application data directory")?
        .join("Baitreel");
    let lib = Library::open(home)?;
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_fullsize_content_view(cfg!(target_os = "macos"))
            .with_titlebar_shown(!cfg!(target_os = "macos"))
            .with_title_shown(!cfg!(target_os = "macos"))
            .with_inner_size([1220., 820.])
            .with_min_inner_size([940., 640.])
            .with_icon(eframe::icon_data::from_png_bytes(ICON)?),
        ..Default::default()
    };
    eframe::run_native(
        "Baitreel",
        options,
        Box::new(move |cc| Ok(Box::new(Studio::new(&cc.egui_ctx, lib)))),
    )
    .map_err(|e| anyhow::anyhow!("{e}"))
}
