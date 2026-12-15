mod editor;
mod list;
mod theme;

pub(crate) use theme::init_theme;
use theme::palette;

use crate::{Dialog, FORMATS, ICON, Studio};
use anyhow::Result;
use eframe::egui::{
    self, Align2, Color32, FontFamily, FontId, Frame, Key, Rect, RichText, Sense, Stroke,
    StrokeKind, TextEdit, Ui, UiBuilder, pos2, vec2,
};
use egui_phosphor::regular as ico;
use std::sync::atomic::Ordering;

const LIGHT_INK: Color32 = Color32::from_rgb(33, 34, 31);
const ORANGE: Color32 = Color32::from_rgb(255, 91, 47);
const WHITE: Color32 = Color32::WHITE;
const CLEAR: Color32 = Color32::TRANSPARENT;

pub struct Images {
    icon: egui::TextureHandle,
    cassette: egui::TextureHandle,
}

impl Images {
    pub fn new(ctx: &egui::Context) -> Self {
        let mut fonts = egui::FontDefinitions::default();
        for (name, data) in [
            (
                "normal",
                include_bytes!("../../assets/AtkinsonHyperlegible-Regular.ttf").as_slice(),
            ),
            (
                "bold",
                include_bytes!("../../assets/AtkinsonHyperlegible-Bold.ttf").as_slice(),
            ),
        ] {
            fonts
                .font_data
                .insert(name.into(), egui::FontData::from_static(data).into());
        }
        fonts
            .families
            .get_mut(&FontFamily::Proportional)
            .unwrap()
            .insert(0, "normal".into());
        egui_phosphor::add_to_fonts(&mut fonts, egui_phosphor::Variant::Regular);
        let mut family = fonts.families[&FontFamily::Proportional].clone();
        family[0] = "bold".into();
        fonts
            .families
            .insert(FontFamily::Name("bold".into()), family);
        ctx.set_fonts(fonts);
        let load = |name: &str, bytes: &[u8]| {
            let img = eframe::icon_data::from_png_bytes(bytes).unwrap();
            let data = egui::ColorImage::from_rgba_unmultiplied(
                [img.width as usize, img.height as usize],
                &img.rgba,
            );
            ctx.load_texture(name, data, Default::default())
        };
        Self {
            icon: load("icon", ICON),
            cassette: load("tape", include_bytes!("../../assets/cassette.png")),
        }
    }
}

fn time(ms: u64) -> String {
    format!("{}:{:02}", ms / 60000, ms / 1000 % 60)
}
pub fn precise(ms: u64) -> String {
    format!("{}.{:03}", time(ms), ms % 1000)
}
fn count(n: usize, unit: &str) -> String {
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}
fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect::from_min_size(pos2(x, y), vec2(w, h))
}
fn font(size: f32, bold: bool) -> FontId {
    if bold {
        FontId::new(size, FontFamily::Name("bold".into()))
    } else {
        FontId::proportional(size)
    }
}
fn label(ui: &Ui, r: Rect, text: impl ToString, size: f32, color: Color32, bold: bool) {
    ui.painter()
        .with_clip_rect(ui.clip_rect().intersect(r))
        .text(
            r.left_center(),
            Align2::LEFT_CENTER,
            text,
            font(size, bold),
            color,
        );
}
fn center(ui: &Ui, r: Rect, text: impl ToString, size: f32, color: Color32, bold: bool) {
    ui.painter().text(
        r.center(),
        Align2::CENTER_CENTER,
        text,
        font(size, bold),
        color,
    );
}
fn image(ui: &Ui, texture: &egui::TextureHandle, r: Rect) {
    ui.painter()
        .image(texture.id(), r, rect(0., 0., 1., 1.), WHITE);
}

fn button(ui: &mut Ui, r: Rect, text: impl Into<String>, bg: Color32) -> egui::Response {
    let p = palette(ui.visuals().dark_mode);
    let hover = ui.rect_contains_pointer(r);
    let (fill, border) = match bg {
        ORANGE => (
            if hover {
                Color32::from_rgb(255, 119, 77)
            } else {
                ORANGE
            },
            Stroke::NONE,
        ),
        CLEAR => (if hover { p.track } else { CLEAR }, Stroke::NONE),
        _ => (if hover { p.bg } else { bg }, Stroke::new(1_f32, p.line)),
    };
    let size = if r.width() <= 44. {
        19.
    } else if r.height() > 44. {
        17.
    } else {
        15.
    };
    ui.place(
        r,
        egui::Button::new(
            RichText::new(text)
                .font(font(size, true))
                .color(if bg == ORANGE { LIGHT_INK } else { p.ink }),
        )
        .fill(fill)
        .stroke(border)
        .corner_radius(9)
        .truncate(),
    )
    .on_hover_cursor(egui::CursorIcon::PointingHand)
}

impl Studio {
    fn browse(&mut self, folder: bool) -> Result<()> {
        let dialog = rfd::FileDialog::new();
        let paths = if folder {
            dialog.pick_folder().map(|p| vec![p])
        } else {
            dialog.add_filter("Recordings", FORMATS).pick_files()
        };
        if let Some(paths) = paths {
            self.import(paths, false)?
        }
        Ok(())
    }

    fn welcome(&mut self, ui: &mut Ui, r: Rect) -> Result<()> {
        let p = palette(ui.visuals().dark_mode);
        let x = r.center().x;
        let y = r.center().y;
        let scale = (r.height() / 665.).clamp(0.68, 1.12);
        let w = 700. * scale;
        image(
            ui,
            &self.images.cassette,
            rect(x - w / 2., y - 245. * scale, w, w * 230. / 710.),
        );
        center(
            ui,
            rect(x, y - 5. * scale, 0., 54.),
            "Turn calls into a highlight reel.",
            (46. * scale).max(36.),
            p.ink,
            true,
        );
        center(
            ui,
            rect(x, y + 56. * scale, 0., 24.),
            "Drop your recordings here. Baitreel finds the best exchanges",
            18.,
            p.muted,
            false,
        );
        center(
            ui,
            rect(x, y + 56. * scale + 25., 0., 24.),
            "and cuts them into a video you can edit.",
            18.,
            p.muted,
            false,
        );
        let top = y + 70. * scale + 63.;
        if self.job.is_none() {
            if button(
                ui,
                rect(x - 174., top, 158., 49.),
                format!("{}  Import calls", ico::PLUS),
                ORANGE,
            )
            .clicked()
            {
                self.browse(false)?
            }
            if button(
                ui,
                rect(x - 4., top, 178., 49.),
                format!("{}  Choose folder", ico::FOLDER),
                p.control,
            )
            .clicked()
            {
                self.browse(true)?
            }
            center(
                ui,
                rect(x, top + 60., 0., 20.),
                "MP3, WAV, M4A, MP4, WebM and more",
                14.,
                p.muted,
                false,
            );
            if button(
                ui,
                rect(x - 94., top + 91., 188., 36.),
                format!("{}  Try sample calls", ico::PLAY_CIRCLE),
                CLEAR,
            )
            .clicked()
            {
                self.import(vec![], true)?
            }
        }
        label(
            ui,
            rect(28., r.bottom() - 38., 300., 28.),
            format!("{}  Calls stay on this device", ico::LOCK),
            13.,
            p.muted,
            false,
        );
        Ok(())
    }

    fn header(&mut self, ui: &mut Ui, w: f32, h: f32) -> Result<f32> {
        let p = palette(ui.visuals().dark_mode);
        ui.painter().rect_filled(rect(0., 0., w, h), 0, p.paper);
        ui.painter().hline(0.0..=w, h, Stroke::new(1_f32, p.line));
        let brand = if cfg!(target_os = "macos") { 100. } else { 28. };
        image(ui, &self.images.icon, rect(brand, h / 2. - 17., 34., 34.));
        label(
            ui,
            rect(brand + 44., 0., 125., h),
            "Baitreel",
            26.,
            p.ink,
            true,
        );
        let mut x = w - 28.;
        if !self.lib.calls.is_empty() {
            let total = self.lib.calls.values().map(|c| c.duration).sum();
            label(
                ui,
                rect(brand + 165., 0., 156., h),
                format!(
                    "{}  ·  {}",
                    count(self.lib.calls.len(), "call"),
                    time(total)
                ),
                15.,
                p.muted,
                false,
            );
            if self.job.is_none() {
                x -= 119.;
                if button(
                    ui,
                    rect(x, h / 2. - 19., 119., 38.),
                    format!("{}  Add calls", ico::PLUS),
                    p.control,
                )
                .clicked()
                {
                    self.browse(false)?
                }
                x -= 52.;
                if button(ui, rect(x, h / 2. - 19., 42., 38.), ico::FOLDER, p.control)
                    .on_hover_text("Import folder")
                    .clicked()
                {
                    self.browse(true)?
                }
                x -= 54.;
                if button(ui, rect(x, h / 2. - 19., 42., 38.), ico::TRASH, CLEAR)
                    .on_hover_text("Clear workspace")
                    .clicked()
                {
                    self.dialog = Some(Dialog::Clear)
                }
            }
        }
        if button(
            ui,
            rect(x - 102., h / 2. - 19., 92., 38.),
            format!("{}  Guide", ico::QUESTION),
            CLEAR,
        )
        .clicked()
        {
            self.dialog = Some(Dialog::Guide)
        }
        theme::picker(ui, rect(x - 226., h / 2. - 19., 116., 38.), &self.lib.home)?;
        #[cfg(target_os = "macos")]
        {
            let drag = ui.interact(
                rect(brand, 0., x - 234. - brand, h),
                ui.id().with("title_bar"),
                Sense::click_and_drag(),
            );
            if drag.drag_started() {
                ui.ctx().send_viewport_cmd(egui::ViewportCommand::StartDrag);
            }
            if drag.double_clicked() {
                let maximized = ui.input(|i| i.viewport().maximized.unwrap_or(false));
                ui.ctx()
                    .send_viewport_cmd(egui::ViewportCommand::Maximized(!maximized));
            }
        }
        let mut y = h;

        if let Some(job) = &self.job {
            ui.painter()
                .rect_filled(rect(0., y, w, 46.), 0, p.accent_bg);
            ui.place(
                rect(25., y + 13., 20., 20.),
                egui::Spinner::new().color(ORANGE),
            );
            let progress = if job.cancelled.load(Ordering::Relaxed) {
                "Stopping…"
            } else {
                &self.progress
            };
            label(ui, rect(58., y, 320., 46.), progress, 15., p.ink, true);
            label(
                ui,
                rect(384., y, w - 530., 46.),
                &self.file,
                15.,
                p.muted,
                false,
            );
            if button(ui, rect(w - 110., y + 6., 82., 34.), "Cancel", p.control).clicked() {
                job.cancelled.store(true, Ordering::Relaxed)
            }
            y += 46.;
        }
        if !self.notice.is_empty() {
            ui.painter()
                .rect_filled(rect(0., y, w, 42.), 0, p.accent_bg);
            let area = rect(28., y, w - 112., 42.);
            label(ui, area, &self.notice, 15., p.ink, false);
            ui.interact(area, ui.id().with("notice"), Sense::hover())
                .on_hover_text(&self.notice);
            if button(ui, rect(w - 60., y + 4., 34., 34.), ico::X, CLEAR).clicked() {
                self.notice.clear()
            }
            y += 42.;
        }
        Ok(y)
    }

    fn footer(&mut self, ui: &mut Ui, r: Rect) -> Result<()> {
        let p = palette(ui.visuals().dark_mode);
        let y = r.center().y - 20.;
        let x = r.right() - 28.;
        let n = self.lib.session.reel.len();
        ui.painter().rect_filled(r, 0, p.paper);
        ui.painter()
            .hline(r.x_range(), r.top(), Stroke::new(1_f32, p.line));
        label(
            ui,
            rect(28., y, 110., 40.),
            format!("{}  My reel", ico::FILM_STRIP),
            18.,
            p.ink,
            true,
        );
        label(
            ui,
            rect(145., y, 230., 40.),
            format!("{}  ·  {}", count(n, "clip"), time(self.lib.length())),
            15.,
            p.muted,
            false,
        );
        if self.job.is_none()
            && button(ui, rect(x - 430., y, 120., 40.), "Pick top 5", CLEAR).clicked()
        {
            self.dialog = Some(Dialog::Pick)
        }
        if n > 0 {
            let title = if self.sequence {
                format!("{}  Stop reel", ico::STOP)
            } else {
                format!("{}  Play reel", ico::PLAY)
            };
            if button(ui, rect(x - 300., y, 126., 40.), title, p.control).clicked() {
                if self.sequence {
                    self.player.stop();
                    self.sequence = false
                } else {
                    self.reel_tab = true;
                    self.select(self.lib.session.reel[0].clone(), true)?
                }
            }
            if self.job.is_none()
                && button(
                    ui,
                    rect(x - 160., y, 160., 40.),
                    format!("{}  Export video", ico::DOWNLOAD_SIMPLE),
                    ORANGE,
                )
                .clicked()
            {
                self.sequence = false;
                self.player.stop();
                self.reviewed = false;
                self.dialog = Some(Dialog::Export);
            }
        }
        Ok(())
    }

    fn modal(&mut self, ctx: &egui::Context, d: Dialog) -> Result<()> {
        let p = palette(ctx.theme() == egui::Theme::Dark);
        let (title, confirm) = match d {
            Dialog::Clear => ("Clear workspace?", "Clear workspace"),
            Dialog::Guide => ("Using Baitreel", ""),
            Dialog::Pick => ("Pick the top highlights?", "Replace reel"),
            Dialog::Export => ("Export video", "Save MP4…"),
        };
        let mut accept = false;
        let frame = Frame::new()
            .inner_margin(26)
            .corner_radius(16)
            .fill(p.paper);
        let modal = egui::Modal::new("dialog".into()).frame(frame);
        let response = modal.show(ctx, |ui| {
            ui.set_width(417.);
            ui.spacing_mut().item_spacing.y = 13.;
            ui.label(RichText::new(title).font(font(26.,true)));
            match d {
                Dialog::Guide => {
                    ui.label("Drop files or choose a folder. A matching .srt or .vtt beside a recording skips speech recognition.");
                    ui.label("Check My reel. Search for a phrase to cut another clip. Click a title to rename it.");
                    ui.label("Space plays or pauses. Arrow keys skip five seconds. I and O trim at the playhead. Enter times to extend a clip.");
                    ui.label("Click a timestamp to listen. The speaker button mutes a line in all clips from that call.");
                    ui.label("Edits save locally. The trash button clears all cached recordings and edits.");
                }
                Dialog::Clear => {ui.label("Remove cached audio, transcripts and edits. Keep original recordings and exported videos.");}
                Dialog::Pick => {ui.label("Replace the reel with up to five highest-ranked highlights. Your trims and captions will be kept.");}
                Dialog::Export => {
                    ui.label(format!("{}  ·  {}  ·  MP4 with waveform and captions",count(self.lib.session.reel.len(),"clip"),time(self.lib.length())));
                    ui.horizontal(|ui|{
                        ui.selectable_value(&mut self.lib.session.vertical,false,"Landscape  1920 × 1080");
                        ui.selectable_value(&mut self.lib.session.vertical,true,"Portrait  1080 × 1920");
                    });
                    ui.add(TextEdit::singleline(&mut self.lib.session.credit).hint_text("Channel credit (optional)").char_limit(45).margin(9).desired_width(f32::INFINITY));
                    ui.label("Listen for private details. Auto-mute can miss them. Caption edits leave audio unchanged.");
                    ui.checkbox(&mut self.reviewed,"I reviewed this reel and have permission to use the recordings.");
                }
            }
            ui.horizontal(|ui|{
                if ui.button(if d == Dialog::Guide { "Close" } else { "Cancel" }).clicked(){ui.close()}
                if !confirm.is_empty(){
                    let button = egui::Button::new(RichText::new(confirm).color(LIGHT_INK)).fill(ORANGE).corner_radius(8).min_size(vec2(155.,37.));
                    accept = ui.add_enabled(d != Dialog::Export || self.reviewed, button).clicked();
                }
            });
        });
        if response.should_close() || accept {
            self.dialog = None
        }
        if accept {
            match d {
                Dialog::Guide => {}
                Dialog::Clear => {
                    self.lib.clear()?;
                    self.player = Default::default();
                    self.current = None;
                    self.filter.clear();
                    self.search.clear();
                    self.results.clear();
                    self.notice.clear();
                    self.reel_tab = false;
                    self.sequence = false;
                }
                Dialog::Pick => {
                    self.lib.pick();
                    self.lib.save()?;
                    self.reel_tab = true;
                    self.select(self.lib.session.reel[0].clone(), false)?;
                }
                Dialog::Export => self.export()?,
            }
        }
        Ok(())
    }

    pub fn draw(&mut self, ctx: &egui::Context) -> Result<()> {
        let p = palette(ctx.theme() == egui::Theme::Dark);
        if self.dialog.is_none() && self.job.is_none() {
            let dropped: Vec<_> = ctx.input(|i| {
                i.raw
                    .dropped_files
                    .iter()
                    .filter_map(|f| f.path.clone())
                    .collect()
            });
            if !dropped.is_empty() {
                self.import(dropped, false)?
            }
        }
        egui::CentralPanel::default()
            .frame(Frame::new().fill(p.bg))
            .show(ctx, |ui| -> Result<()> {
                let w = ui.max_rect().width();
                let h = ui.max_rect().height();
                let bar = if h < 730. { 60. } else { 74. };
                let top = self.header(ui, w, bar)?;
                if self.lib.calls.is_empty() {
                    self.welcome(ui, rect(0., top, w, h - top))?
                } else {
                    let width = (w * 0.31).clamp(330., 430.);
                    self.footer(ui, rect(0., h - bar, w, bar))?;
                    self.list(ui, rect(0., top, width, h - top - bar))?;
                    self.editor(ui, rect(width, top, w - width, h - top - bar))?;
                }
                if ctx.input(|i| !i.raw.hovered_files.is_empty()) {
                    ui.painter()
                        .rect_filled(ui.max_rect().shrink(8.), 12, p.accent_bg);
                    center(ui, ui.max_rect(), "Drop calls to import", 32., p.ink, true);
                }
                Ok(())
            })
            .inner?;
        if let Some(d) = self.dialog {
            self.modal(ctx, d)?
        }
        Ok(())
    }
}
