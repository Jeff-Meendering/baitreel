use super::*;
use crate::library::Key as ClipKey;

enum Action {
    Select(ClipKey),
    Create(String, usize),
    Move(usize, usize),
    Remove(usize),
}

fn shorten(text: &str, width: f32) -> String {
    let n = (width / 7.6) as usize;
    let mut chars = text.chars();
    let mut s = chars.by_ref().take(n).collect::<String>();
    if chars.next().is_some() {
        s.push('…')
    }
    s
}

impl Studio {
    pub(crate) fn refresh_search(&mut self) {
        self.results.clear();
        let query = self.search.trim().to_lowercase();
        if query.is_empty() {
            return;
        }
        for call in self
            .lib
            .calls
            .values()
            .filter(|c| self.filter.is_empty() || c.id == self.filter)
        {
            for (i, line) in call.lines.iter().enumerate() {
                if line.text.to_lowercase().contains(&query) {
                    self.results.push((call.id.clone(), i));
                }
            }
        }
    }

    pub(super) fn list(&mut self, ui: &mut Ui, r: Rect) -> Result<()> {
        let p = palette(ui.visuals().dark_mode);
        let w = r.width();
        let mut y = r.top() + 17.;
        ui.painter().rect_filled(r, 0, p.paper);
        ui.painter()
            .vline(r.right(), r.y_range(), Stroke::new(1_f32, p.line));
        ui.painter()
            .rect_filled(rect(18., y, w - 36., 42.), 10, p.track);
        let half = (w - 44.) / 2.;
        for (reel, title, n) in [
            (false, "Highlights", self.lib.ranked.len()),
            (true, "My reel", self.lib.session.reel.len()),
        ] {
            let area = rect(if reel { 22. + half } else { 22. }, y + 4., half, 34.);
            let fill = if self.reel_tab == reel {
                p.control
            } else {
                CLEAR
            };
            if button(ui, area, format!("{title}   {n}"), fill).clicked() {
                self.reel_tab = reel;
                if reel
                    && !self.lib.session.reel.is_empty()
                    && !self
                        .current
                        .as_ref()
                        .is_some_and(|k| self.lib.session.reel.contains(k))
                {
                    self.select(self.lib.session.reel[0].clone(), false)?;
                }
            }
        }
        y += 55.;
        if !self.reel_tab {
            let changed = ui
                .place(
                    rect(19., y, w - 38., 37.),
                    TextEdit::singleline(&mut self.search)
                        .hint_text(format!(
                            "{}   Search all transcripts",
                            ico::MAGNIFYING_GLASS
                        ))
                        .margin(8)
                        .id_salt("search"),
                )
                .changed();
            let previous = self.filter.clone();
            y += 46.;
            let name = self
                .lib
                .calls
                .get(&self.filter)
                .map_or("All calls", |c| &c.name);
            ui.scope_builder(
                UiBuilder::new().max_rect(rect(19., y, w - 38., 35.)),
                |ui| {
                    egui::ComboBox::from_id_salt("calls")
                        .selected_text(shorten(name, w - 100.))
                        .width(w - 38.)
                        .show_ui(ui, |ui| {
                            ui.selectable_value(&mut self.filter, String::new(), "All calls");
                            for c in self.lib.calls.values() {
                                ui.selectable_value(
                                    &mut self.filter,
                                    c.id.clone(),
                                    shorten(&c.name, w - 80.),
                                );
                            }
                        });
                },
            );
            if changed || self.filter != previous {
                self.refresh_search();
            }
            y += 44.;
        }
        let mut action = None;
        let mut child =
            ui.new_child(UiBuilder::new().max_rect(rect(9., y, w - 18., r.bottom() - y - 5.)));
        child.spacing_mut().item_spacing.y = 4.;
        if !self.reel_tab && !self.search.trim().is_empty() {
            if self.results.is_empty() {
                child.label("No matches in the transcript.");
            }
            egui::ScrollArea::vertical()
                .id_salt(("results", &self.search, &self.filter))
                .show_rows(&mut child, 98., self.results.len(), |ui, range| {
                    for ix in range {
                        let (id, i) = &self.results[ix];
                        let c = &self.lib.calls[id];
                        let line = &c.lines[*i];
                        let (row, hit) =
                            ui.allocate_exact_size(vec2(ui.available_width(), 98.), Sense::click());
                        if hit.hovered() {
                            ui.painter().rect_filled(row, 10, p.accent_bg);
                        }
                        let area = row.shrink(12.);
                        label(
                            ui,
                            rect(area.left(), area.top(), area.width(), 20.),
                            format!("{}  ·  {}", time(line.start), c.name),
                            14.,
                            p.muted,
                            false,
                        );
                        label(
                            ui,
                            rect(area.left(), area.top() + 25., area.width(), 21.),
                            shorten(&line.text, area.width()),
                            16.,
                            p.ink,
                            false,
                        );
                        label(
                            ui,
                            rect(area.left(), area.top() + 52., area.width(), 20.),
                            format!("{}  Make clip", ico::PLUS),
                            15.,
                            p.accent_text,
                            true,
                        );
                        if hit
                            .on_hover_cursor(egui::CursorIcon::PointingHand)
                            .on_hover_text(&line.text)
                            .clicked()
                        {
                            action = Some(Action::Create(c.id.clone(), *i))
                        }
                    }
                });
        } else {
            let items: Vec<_> = if self.reel_tab {
                self.lib.session.reel.iter().collect()
            } else {
                self.lib
                    .ranked
                    .iter()
                    .filter(|k| self.filter.is_empty() || self.filter == k.0)
                    .collect()
            };
            if items.is_empty() {
                child.label("Select a highlight to add it to your reel.");
            }
            egui::ScrollArea::vertical()
                .id_salt(("moments", self.reel_tab, &self.filter))
                .show_rows(&mut child, 108., items.len(), |ui, range| {
                    for i in range {
                        let k = items[i];
                        let c = &self.lib.calls[&k.0];
                        let m = &c.moments[k.1];
                        let (row, hit) = ui
                            .allocate_exact_size(vec2(ui.available_width(), 108.), Sense::click());
                        let selected = Some(k) == self.current.as_ref();
                        if selected || hit.hovered() {
                            ui.painter().rect_filled(
                                row,
                                12,
                                if selected { p.accent_bg } else { p.bg },
                            );
                        }
                        if selected {
                            ui.painter().rect_stroke(
                                row,
                                12,
                                Stroke::new(1_f32, p.selection),
                                StrokeKind::Inside,
                            );
                        }
                        let x = row.left() + 15.;
                        let y = row.top() + 10.;
                        let width = row.width() - 30.;
                        let prefix = if self.reel_tab {
                            format!("{:02}   ", i + 1)
                        } else if self.lib.session.reel.contains(k) {
                            format!("{}  ", ico::CHECK)
                        } else {
                            String::new()
                        };
                        label(
                            ui,
                            rect(x, y, width - 52., 24.),
                            format!("{prefix}{}", m.title),
                            16.,
                            p.ink,
                            true,
                        );
                        label(
                            ui,
                            rect(x + width - 42., y, 46., 24.),
                            time(m.end - m.start),
                            14.,
                            p.muted,
                            false,
                        );
                        let quote = c.lines.get(m.quote).map_or("Listen to recording", |l| {
                            if l.muted { "[ muted ]" } else { &l.text }
                        });
                        label(
                            ui,
                            rect(x, y + 32., width, 22.),
                            shorten(quote, width),
                            16.,
                            p.ink,
                            false,
                        );
                        let max = if self.reel_tab { width - 97. } else { width };
                        label(
                            ui,
                            rect(x, y + 63., max, 24.),
                            format!("{}  ·  {}", time(m.start), c.name),
                            14.,
                            p.muted,
                            false,
                        );
                        if hit
                            .on_hover_cursor(egui::CursorIcon::PointingHand)
                            .clicked()
                        {
                            action = Some(Action::Select(k.clone()))
                        }
                        if self.reel_tab {
                            for (idx, symbol, hint) in [
                                (0, ico::CARET_UP, "Earlier"),
                                (1, ico::CARET_DOWN, "Later"),
                                (2, ico::X, "Remove from reel"),
                            ] {
                                if (idx == 0 && i == 0) || (idx == 1 && i + 1 == items.len()) {
                                    continue;
                                }
                                if button(
                                    ui,
                                    rect(x + width - 91. + 32. * idx as f32, y + 60., 30., 30.),
                                    symbol,
                                    CLEAR,
                                )
                                .on_hover_text(hint)
                                .clicked()
                                {
                                    action = Some(match idx {
                                        0 => Action::Move(i, i - 1),
                                        1 => Action::Move(i, i + 1),
                                        _ => Action::Remove(i),
                                    });
                                }
                            }
                        }
                    }
                });
        }
        match action {
            Some(Action::Create(id, i)) => {
                let k = self.lib.custom(id, i)?;
                self.search.clear();
                self.select(k, false)?;
            }
            Some(Action::Select(k)) => self.select(k, false)?,
            Some(Action::Move(i, j)) => {
                self.lib.session.reel.swap(i, j);
                self.lib.save()?;
            }
            Some(Action::Remove(i)) => {
                let removed = self.lib.session.reel.remove(i);
                self.lib.save()?;
                if self.current.as_ref() == Some(&removed) && !self.lib.session.reel.is_empty() {
                    self.select(
                        self.lib.session.reel[i.min(self.lib.session.reel.len() - 1)].clone(),
                        false,
                    )?;
                }
            }
            None => {}
        }
        Ok(())
    }
}
