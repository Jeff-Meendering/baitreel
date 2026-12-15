use super::{analysis::Line, export::Reel, media::*, runtime::Job};
use anyhow::Result;
use std::{fs, sync::Arc};

#[test]
fn preview_mutes_are_sample_accurate() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let id = "a".repeat(64);
    fs::write(dir.path().join(format!("{id}.pcm")), vec![1; 64000])?;
    let mut clip = Clip {
        id,
        start: 500,
        end: 2000,
        title: String::new(),
        demo: false,
        lines: vec![Line::new(900, 1100, "555")],
    };
    let samples = clip.samples(dir.path())?;
    assert_ne!(samples[4479], 0);
    assert!(samples[4480..11520].iter().all(|&x| x == 0));
    assert_ne!(samples[11520], 0);
    clip.id = "../".into();
    assert!(clip.samples(dir.path()).is_err());
    Ok(())
}

#[test]
#[ignore = "requires FFmpeg"]
fn compilation() -> Result<()> {
    whisper_rs::install_logging_hooks();
    let dir = tempfile::tempdir()?;
    let home =
        std::env::var_os("BAITREEL_TEST_DIR").map_or_else(|| dir.path().to_owned(), Into::into);
    let job = Job {
        home: home.clone(),
        cancelled: Arc::default(),
        report: Arc::new(|s| eprintln!("{s}")),
    };
    let mut clips = vec![];
    let mut model = None;
    for path in sample_calls(dir.path())? {
        let call = import(&job, &path, true, &mut model)?;
        assert!(!call.moments.is_empty());
        clips.push(Clip {
            id: call.id,
            start: 0,
            end: call.duration,
            lines: call.lines,
            title: "Losing patience".into(),
            demo: true,
        });
        if std::env::var_os("BAITREEL_TEST_MODEL").is_some() && model.is_none() {
            fs::remove_file(path.with_extension("srt"))?;
            let raw = import(&job, &path, false, &mut model)?;
            assert!(!raw.lines.is_empty());
        }
    }
    clips[0].lines[0].muted = true;
    let mut reel = Reel {
        clips,
        vertical: false,
        credit: "Sample channel".into(),
    };
    for name in ["wide.mp4", "short.mp4"] {
        let path = home.join(name);
        reel.render(&job, &path)?;
        assert!(path.metadata()?.len() > 10000);
        let decode = std::process::Command::new(job.ffmpeg()?)
            .args(["-v", "error", "-i"])
            .arg(&path)
            .args(["-t", "5", "-ar", "16000", "-ac", "1", "-f", "s16le", "-"])
            .output()?;
        assert!(decode.status.success());
        let samples: Vec<_> = decode
            .stdout
            .as_chunks::<2>()
            .0
            .iter()
            .map(|s| i16::from_le_bytes(*s).unsigned_abs())
            .collect();
        assert!(samples[8000..32000].iter().all(|v| *v < 10));
        assert!(samples[48000..64000].iter().any(|v| *v > 500));
        reel.vertical = true;
        reel.clips.truncate(1);
    }
    Ok(())
}

#[test]
fn native_editor_round_trip() -> Result<()> {
    use super::{Studio, analysis::highlights, library::Library};
    use eframe::egui::{Context, Event, Modifiers, PointerButton, RawInput, Rect, pos2, vec2};
    let dir = tempfile::tempdir()?;
    for ch in ['a', 'b'] {
        let id = ch.to_string().repeat(64);
        fs::write(dir.path().join(format!("{id}.pcm")), vec![1; 320000])?;
        let lines = vec![
            Line::new(200, 2500, "What are you doing?"),
            Line::new(2800, 4500, "Just a second!"),
        ];
        let call = Call {
            id: id.clone(),
            name: "Test".into(),
            duration: 10000,
            demo: true,
            moments: highlights(&lines, 10000, &[]),
            lines,
        };
        save(&dir.path().join(format!("{id}.json")), &call)?;
    }
    let ctx = Context::default();
    let mut studio = Studio::new(&ctx, Library::open(dir.path().into())?);
    let first = studio.current.clone().unwrap();
    let frame = |studio: &mut Studio, events| {
        let input = RawInput {
            screen_rect: Some(Rect::from_min_size(pos2(0., 0.), vec2(1220., 820.))),
            events,
            ..Default::default()
        };
        let _ = ctx.run(input, |ctx| studio.draw(ctx).unwrap());
    };
    let click = |studio: &mut Studio, x, y| {
        let pos = pos2(x, y);
        for pressed in [true, false] {
            frame(
                studio,
                vec![
                    Event::PointerMoved(pos),
                    Event::PointerButton {
                        pos,
                        button: PointerButton::Primary,
                        pressed,
                        modifiers: Modifiers::default(),
                    },
                ],
            );
        }
        frame(studio, vec![]);
    };
    frame(&mut studio, vec![]);
    frame(&mut studio, vec![]);
    for (x, name) in [(835., "Dark"), (763., "Light"), (799., "System")] {
        click(&mut studio, x, 37.);
        assert_eq!(fs::read_to_string(dir.path().join("appearance"))?, name);
        let reopened = Context::default();
        super::ui::init_theme(&reopened, dir.path());
        assert_eq!(
            ctx.options(|o| o.theme_preference),
            reopened.options(|o| o.theme_preference)
        );
        assert_eq!(
            ctx.theme(),
            if name == "Dark" {
                eframe::egui::Theme::Dark
            } else {
                eframe::egui::Theme::Light
            }
        );
    }
    click(&mut studio, 1160., 504.);
    assert!(studio.lib.calls[&first.0].lines[0].muted);
    click(&mut studio, 1100., 120.);
    assert_eq!(studio.lib.session.reel.len(), 1);
    click(&mut studio, 1100., 120.);
    assert_eq!(studio.lib.session.reel.len(), 2);
    click(&mut studio, 286., 110.);
    assert!(studio.reel_tab);
    click(&mut studio, 320., 230.);
    assert_eq!(studio.lib.session.reel[0], first);
    studio.player.seek(1000, false)?;
    click(&mut studio, 890., 380.);
    assert_eq!(studio.lib.clip(&first).start, 1000);
    click(&mut studio, 1100., 785.);
    assert!(studio.dialog == Some(super::Dialog::Export));
    assert!(!studio.reviewed);
    let mut restored = Library::open(dir.path().into())?;
    assert_eq!(restored.session.reel, studio.lib.session.reel);
    assert!(restored.calls[&first.0].lines[0].muted);
    let custom = restored.custom(first.0.clone(), 1)?;
    let samples = restored.clip(&custom).samples(dir.path())?;
    assert_eq!(samples[16000], 0);
    assert_ne!(samples[48000], 0);
    restored.clear()?;
    assert_eq!(fs::read_to_string(dir.path().join("appearance"))?, "System");
    assert_eq!(fs::read_dir(dir.path())?.count(), 1);
    Ok(())
}
