use super::*;
use crate::export::pages;
use anyhow::ensure;

fn parse(s: &str) -> Option<u64> {
    let s = s.trim();
    let (min, seconds) = s.split_once(':').unwrap_or(("0", s));
    let n = min.parse::<u32>().ok()? as f64 * 60. + seconds.parse::<f64>().ok()?;
    (n.is_finite() && n >= 0.).then_some((n * 1000.).round() as u64)
}

impl Studio {
    fn waveform(&mut self, ui: &mut Ui, r: Rect, len: u64) -> Result<()> {
        let progress = (self.player.time() as f32 / len as f32).min(1.);
        let x = r.left() + progress * r.width();
        let step = r.width() / self.player.bars.len().max(1) as f32;
        for (i, peak) in self.player.bars.iter().enumerate() {
            let left = r.left() + i as f32 * step;
            let h = (r.height() * peak).max(3.);
            let color = if left < x {
                ORANGE
            } else {
                Color32::from_rgb(150, 153, 166)
            };
            ui.painter()
                .rect_filled(rect(left, r.center().y - h / 2., step * 0.64, h), 1, color);
        }
        ui.painter()
            .vline(x, r.y_range(), Stroke::new(2_f32, WHITE));
        let hit = ui
            .interact(r, ui.id().with("wave"), Sense::click_and_drag())
            .on_hover_cursor(egui::CursorIcon::PointingHand);
        if (hit.clicked() || hit.dragged() || hit.drag_stopped())
            && let Some(p) = hit.interact_pointer_pos()
        {
            let pos = ((p.x - r.left()) / r.width()).clamp(0., 1.);
            self.player
                .seek((pos * len as f32) as u64, self.player.playing())?;
        }
        Ok(())
    }

    pub(super) fn editor(&mut self, ui: &mut Ui, r: Rect) -> Result<()> {
        let Some(k) = self.current.clone() else {
            return Ok(());
        };
        let p = palette(ui.visuals().dark_mode);
        let margin = (r.width() * 0.044).min(54.);
        let x = r.left() + margin;
        let y = r.top() + if r.height() < 550. { 12. } else { 21. };
        let w = r.width() - margin * 2.;
        let mut edited = false;
        let mut reload = false;
        let call = self.lib.calls.get_mut(&k.0).unwrap();
        let m = &mut call.moments[k.1];
        let (start, end, original) = (m.start, m.end, m.original);
        let len = end - start;
        let now = start + self.player.time();
        let title = ui.place(
            rect(x, y, w - 170., 31.),
            TextEdit::singleline(&mut m.title)
                .font(font(26., true))
                .id_salt(("title", &k.0, k.1))
                .frame(false)
                .char_limit(28)
                .hint_text("Clip title"),
        );
        edited |= title.changed();
        let info = format!(
            "{}{} – {} of {}  ·  {}",
            if call.demo { "Sample  ·  " } else { "" },
            time(start),
            time(end),
            time(call.duration),
            call.name
        );
        label(
            ui,
            rect(x, y + 33., w - 170., 22.),
            info,
            15.,
            p.muted,
            false,
        );
        let included = self.lib.session.reel.iter().position(|key| key == &k);
        let (text, bg) = if included.is_some() {
            (format!("{}  In reel", ico::CHECK), p.control)
        } else {
            (format!("{}  Add to reel", ico::PLUS), ORANGE)
        };
        if button(ui, rect(x + w - 143., y + 6., 143., 40.), text, bg)
            .on_hover_text(if included.is_some() {
                "Remove from reel"
            } else {
                "Add to reel"
            })
            .clicked()
        {
            self.sequence = false;
            if let Some(i) = included {
                self.lib.session.reel.remove(i);
            } else {
                self.lib.session.reel.push(k.clone());
            }
            self.lib.save()?;
        }
        let stage = rect(x, y + 67., w, (r.height() * 0.397).clamp(173., 340.));
        ui.painter().rect_filled(
            stage,
            16,
            if ui.visuals().dark_mode {
                Color32::from_rgb(12, 13, 16)
            } else {
                Color32::from_rgb(25, 26, 32)
            },
        );
        let wave_h = stage.height() * 0.29;
        let wave = rect(x + 23., stage.bottom() - wave_h - 71., w - 46., wave_h);
        let c = &self.lib.calls[&k.0];
        let current = c.lines.iter().find(|l| l.start <= now && now < l.end);
        let caption = if let Some(line) = current {
            let parts = pages(
                if line.muted { "[ muted ]" } else { &line.text },
                if self.lib.session.vertical { 43 } else { 68 },
            );
            let at = ((now - line.start) * parts.len() as u64 / (line.end - line.start)) as usize;
            parts.get(at).cloned().unwrap_or_default()
        } else if self.player.time() == 0 {
            c.lines
                .iter()
                .find(|l| l.start >= start && l.start < end)
                .map_or(String::new(), |l| {
                    if l.muted {
                        "[ muted ]".into()
                    } else {
                        l.text.clone()
                    }
                })
        } else {
            String::new()
        };
        let area = rect(
            x + 20.,
            stage.top() + 4.,
            w - 40.,
            wave.top() - stage.top() - 7.,
        );
        let mut job = egui::text::LayoutJob::simple(
            caption,
            font((stage.height() * 0.11).clamp(18., 31.), true),
            WHITE,
            area.width(),
        );
        job.halign = egui::Align::Center;
        job.wrap.max_rows = if area.height() < 70. { 2 } else { 3 };
        let galley = ui.painter().layout_job(job);
        ui.painter().with_clip_rect(area).galley(
            pos2(area.center().x, area.center().y - galley.size().y / 2.),
            galley,
            WHITE,
        );
        self.waveform(ui, wave, len)?;
        let b = stage.bottom() - 55.;
        let ctx = ui.ctx().clone();
        let key = |k| {
            self.dialog.is_none() && !ctx.wants_keyboard_input() && ctx.input(|i| i.key_pressed(k))
        };
        let play = if self.player.playing() {
            ico::PAUSE
        } else {
            ico::PLAY
        };
        let play_hit = button(ui, rect(x + 18., b, 41., 40.), play, ORANGE)
            .on_hover_text("Play or pause   Space")
            .clicked();
        if play_hit || key(Key::Space) {
            if self.player.playing() {
                self.player.stop()
            } else {
                self.player.play()?
            }
        }
        if key(Key::ArrowLeft) {
            self.player.seek(
                self.player.time().saturating_sub(5000),
                self.player.playing(),
            )?
        }
        if key(Key::ArrowRight) {
            self.player.seek(
                (self.player.time() + 5000).min(len - 1),
                self.player.playing(),
            )?
        }
        label(
            ui,
            rect(x + 72., b, w - 375., 40.),
            format!("{}  /  {}", time(self.player.time()), time(len)),
            15.,
            WHITE,
            false,
        );
        let mut timing = None;
        for (i, label_text, shortcut) in [(0, "In", Key::I), (1, "Out", Key::O)] {
            let left = x + w - 310. + i as f32 * 125.;
            let hint = if i == 0 {
                "Start at playhead   I"
            } else {
                "End at playhead   O"
            };
            let hit = ui
                .place(
                    rect(left, b + 3., 35., 34.),
                    egui::Button::new(RichText::new(label_text).color(WHITE)).frame(false),
                )
                .on_hover_text(hint);
            if hit.clicked() || key(shortcut) {
                timing = Some(if i == 0 { (now, end) } else { (start, now) });
            }
            let field = TextEdit::singleline(&mut self.trim[i])
                .id_salt(("trim", i, &k.0, k.1))
                .font(font(15., false))
                .text_color(WHITE)
                .frame(false)
                .horizontal_align(egui::Align::Center);
            let area = rect(left + 37., b + 4., 84., 32.);
            ui.painter()
                .rect_filled(area, 6, Color32::from_rgb(52, 54, 63));
            if ui.place(area, field).lost_focus() {
                timing = Some((
                    parse(&self.trim[0]).unwrap_or(end),
                    parse(&self.trim[1]).unwrap_or(start),
                ));
            }
        }
        if ui
            .place(
                rect(x + w - 51., b + 3., 34., 34.),
                egui::Button::new(
                    RichText::new(ico::ARROW_COUNTER_CLOCKWISE)
                        .size(19.)
                        .color(WHITE),
                )
                .frame(false),
            )
            .on_hover_text("Reset timing")
            .clicked()
        {
            timing = Some(original)
        }
        if let Some((a, b)) = timing {
            self.trim = [precise(start), precise(end)];
            let call = self.lib.calls.get_mut(&k.0).unwrap();
            ensure!(
                b <= call.duration && (500..=120000).contains(&b.saturating_sub(a)),
                "Use m:ss.s within the recording. Clips must be 0.5 to 120 seconds."
            );
            let m = &mut call.moments[k.1];
            m.start = a;
            m.end = b;
            edited = true;
            reload = true;
        }
        let top = stage.bottom() + 8.;
        label(ui, rect(x, top, 185., 38.), "Transcript", 20., p.ink, true);
        let call = self.lib.calls.get_mut(&k.0).unwrap();
        let lines: Vec<_> = call
            .lines
            .iter_mut()
            .enumerate()
            .filter(|(_, l)| l.start < end && l.end > start)
            .collect();
        let muted = lines.iter().filter(|(_, l)| l.muted).count();
        let tip = if muted > 0 {
            format!(
                "{} muted  ·  Click speaker to restore",
                count(muted, "line")
            )
        } else {
            "Edit captions or mute audio".into()
        };
        ui.painter().text(
            pos2(x + w, top + 19.),
            Align2::RIGHT_CENTER,
            tip,
            font(14., false),
            if muted > 0 { p.accent_text } else { p.muted },
        );
        let mut child = ui.new_child(UiBuilder::new().max_rect(rect(
            x,
            top + 45.,
            w,
            (r.bottom() - top - 58.).max(55.),
        )));
        child.spacing_mut().item_spacing.y = 1.;
        let mut seek = None;
        egui::ScrollArea::vertical()
            .id_salt(("lines", &k.0, k.1))
            .show(&mut child, |ui| {
                if lines.is_empty() {
                    ui.label("No speech detected here. You can still trim and listen.");
                }
                for (i, l) in lines {
                    let (row, _) =
                        ui.allocate_exact_size(vec2(ui.available_width(), 48.), Sense::hover());
                    if now >= l.start && now < l.end {
                        ui.painter().rect_filled(row, 6, p.accent_bg);
                        if self.player.playing() && !ui.ctx().wants_keyboard_input() {
                            ui.scroll_to_rect(row, None)
                        }
                    }
                    ui.painter()
                        .hline(row.x_range(), row.top(), Stroke::new(1_f32, p.line));
                    if button(
                        ui,
                        rect(row.left(), row.top() + 7., 69., 34.),
                        time(l.start),
                        CLEAR,
                    )
                    .clicked()
                    {
                        seek = Some(l.start.saturating_sub(start))
                    }
                    let field = TextEdit::singleline(&mut l.text)
                        .font(font(16., false))
                        .text_color(if l.muted { p.muted } else { p.ink })
                        .frame(false)
                        .id_salt(("line", &k.0, i));
                    edited |= ui
                        .place(
                            rect(row.left() + 76., row.top() + 5., row.width() - 124., 38.),
                            field,
                        )
                        .changed();
                    let (symbol, fill, hint) = if l.muted {
                        (
                            ico::SPEAKER_SIMPLE_SLASH,
                            p.accent_bg,
                            "Unmute audio and caption",
                        )
                    } else {
                        (
                            ico::SPEAKER_SIMPLE_HIGH,
                            CLEAR,
                            "Mute audio and hide caption",
                        )
                    };
                    if button(
                        ui,
                        rect(row.right() - 40., row.top() + 7., 36., 34.),
                        symbol,
                        fill,
                    )
                    .on_hover_text(hint)
                    .clicked()
                    {
                        l.muted = !l.muted;
                        edited = true;
                        reload = true;
                    }
                }
            });
        if edited {
            self.lib.save_call(&k.0)?;
            self.refresh_search();
        }
        if reload {
            self.select(k, false)?
        }
        if let Some(t) = seek {
            self.player.seek(t, true)?
        }
        Ok(())
    }
}
