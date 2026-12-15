use super::*;
use egui::{Theme, ThemePreference};
use std::{fs, path::Path};

pub(super) struct Palette {
    pub bg: Color32,
    pub paper: Color32,
    pub ink: Color32,
    pub muted: Color32,
    pub line: Color32,
    pub accent_bg: Color32,
    pub accent_text: Color32,
    pub control: Color32,
    pub track: Color32,
    pub selection: Color32,
}

const LIGHT: Palette = Palette {
    bg: Color32::from_rgb(248, 247, 243),
    paper: Color32::from_rgb(255, 254, 250),
    ink: Color32::from_rgb(33, 34, 31),
    muted: Color32::from_rgb(101, 102, 97),
    line: Color32::from_rgb(226, 225, 219),
    accent_bg: Color32::from_rgb(255, 239, 229),
    accent_text: Color32::from_rgb(178, 59, 20),
    control: WHITE,
    track: Color32::from_rgb(237, 236, 231),
    selection: Color32::from_rgb(255, 178, 145),
};

const DARK: Palette = Palette {
    bg: Color32::from_rgb(23, 24, 27),
    paper: Color32::from_rgb(31, 32, 36),
    ink: Color32::from_rgb(248, 246, 241),
    muted: Color32::from_rgb(186, 185, 184),
    line: Color32::from_rgb(61, 62, 68),
    accent_bg: Color32::from_rgb(67, 43, 35),
    accent_text: Color32::from_rgb(255, 158, 118),
    control: Color32::from_rgb(47, 48, 54),
    track: Color32::from_rgb(20, 21, 24),
    selection: Color32::from_rgb(182, 88, 54),
};

pub(super) fn palette(dark: bool) -> &'static Palette {
    if dark { &DARK } else { &LIGHT }
}

const CHOICES: [(ThemePreference, &str, &str); 3] = [
    (ThemePreference::Light, ico::SUN, "Light"),
    (ThemePreference::System, ico::MONITOR, "System"),
    (ThemePreference::Dark, ico::MOON, "Dark"),
];

pub(crate) fn init_theme(ctx: &egui::Context, home: &Path) {
    let saved = fs::read_to_string(home.join("appearance")).unwrap_or_default();
    let pref = CHOICES
        .iter()
        .find(|(_, _, name)| *name == saved.trim())
        .map_or(ThemePreference::System, |c| c.0);
    ctx.options_mut(|o| o.fallback_theme = Theme::Light);
    ctx.set_theme(pref);
    for theme in [Theme::Light, Theme::Dark] {
        let p = palette(theme == Theme::Dark);
        ctx.style_mut_of(theme, |s| {
            let v = &mut s.visuals;
            v.override_text_color = Some(p.ink);
            v.panel_fill = p.bg;
            v.window_fill = p.paper;
            v.selection.bg_fill = p.selection;
            v.selection.stroke = Stroke::new(1_f32, p.ink);
            v.widgets.inactive.bg_fill = p.control;
            v.widgets.inactive.weak_bg_fill = p.control;
            v.widgets.hovered.weak_bg_fill = p.accent_bg;
            v.widgets.noninteractive.bg_stroke = Stroke::new(1_f32, p.line);
            v.extreme_bg_color = p.control;
            s.text_styles
                .insert(egui::TextStyle::Body, font(16., false));
            s.text_styles
                .insert(egui::TextStyle::Button, font(15., true));
            s.spacing.interact_size.y = 32.;
            s.spacing.item_spacing = vec2(9., 7.);
        });
    }
}

pub(super) fn picker(ui: &mut Ui, area: Rect, home: &Path) -> Result<()> {
    let p = palette(ui.visuals().dark_mode);
    ui.painter().rect_filled(area, 10, p.track);
    let current = ui.ctx().options(|o| o.theme_preference);
    for (i, (choice, symbol, name)) in CHOICES.iter().enumerate() {
        let r = rect(area.left() + 4. + 36. * i as f32, area.top() + 4., 36., 30.);
        let fill = if *choice == current { p.control } else { CLEAR };
        if button(ui, r, *symbol, fill)
            .on_hover_text(format!("{name} theme"))
            .clicked()
        {
            ui.ctx().set_theme(*choice);
            fs::write(home.join("appearance"), name)?;
        }
    }
    Ok(())
}
