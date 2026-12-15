use crate::{media::Clip, runtime::Job};
use anyhow::{Result, ensure};
use std::{
    fmt::Write as _,
    fs::{self, File},
    io::Write,
    path::Path,
    process::Command,
};

pub struct Reel {
    pub clips: Vec<Clip>,
    pub vertical: bool,
    pub credit: String,
}

fn timestamp(ms: u64) -> String {
    format!(
        "{}:{:02}:{:02}.{:02}",
        ms / 3600000,
        ms / 60000 % 60,
        ms / 1000 % 60,
        ms / 10 % 100
    )
}

fn clean(s: &str) -> String {
    s.replace(['{', '}', '\\'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn pages(s: &str, limit: usize) -> Vec<String> {
    let mut result = Vec::new();
    let mut page = String::new();
    for word in clean(s).split_whitespace() {
        let chars: Vec<_> = word.chars().collect();
        for part in chars.chunks(limit / 2) {
            if page.chars().count() + 1 + part.len() > limit {
                result.push(std::mem::take(&mut page));
            }
            if !page.is_empty() {
                page.push(' ')
            }
            page.extend(part);
        }
    }
    if !page.is_empty() {
        result.push(page)
    }
    result
}

impl Reel {
    pub fn render(&self, job: &Job, path: &Path) -> Result<()> {
        ensure!(!self.clips.is_empty(), "Add a clip first");
        let dir = tempfile::tempdir_in(&job.home)?;
        let output = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
        let (w, h, size, limit) = if self.vertical {
            (1080, 1920, 82, 43)
        } else {
            (1920, 1080, 85, 68)
        };
        let mut ass = format!("[Script Info]
ScriptType: v4.00+
PlayResX: {w}
PlayResY: {h}
WrapStyle: 0
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,Atkinson Hyperlegible,{size},&H00F5FAFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,85,85,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");
        let mut pcm = File::create(dir.path().join("reel.pcm"))?;
        let mut offset = 0;
        for (i, clip) in self.clips.iter().enumerate() {
            job.check()?;
            (job.report)(&format!("Preparing clip {} of {}", i + 1, self.clips.len()));
            let samples = clip.samples(&job.home)?;
            pcm.write_all(
                &samples
                    .into_iter()
                    .flat_map(i16::to_le_bytes)
                    .collect::<Vec<_>>(),
            )?;
            let total = offset + clip.end - clip.start;
            let mut event = |start, end, position: String, text: &str| {
                writeln!(
                    ass,
                    "Dialogue: 0,{},{},Main,,0,0,0,,{{{}}}{}",
                    timestamp(start),
                    timestamp(end),
                    position,
                    text
                )
                .unwrap();
            };
            let label = format!(
                "{:02}  /  {:02}     {}{}",
                i + 1,
                self.clips.len(),
                if clip.demo { "SAMPLE   ·   " } else { "" },
                clean(&clip.title).to_uppercase()
            );
            event(
                offset,
                total,
                format!("\\pos({},{})\\fs40\\fsp3\\c&H5074FF&", w / 2, h * 17 / 100),
                &label,
            );
            event(
                offset,
                total,
                format!("\\pos({},{})\\fs35\\c&HBBB4B2&", w / 2, h * 84 / 100),
                &clean(&self.credit),
            );
            let mut until = clip.start;
            for line in &clip.lines {
                let start = line.start.max(until);
                let end = line.end.min(clip.end);
                if end <= start {
                    continue;
                }
                until = end;
                let parts = pages(if line.muted { "[ muted ]" } else { &line.text }, limit);
                let count = parts.len() as u64;
                let at = |j: u64| offset + start - clip.start + (end - start) * j / count;
                for (j, caption) in parts.iter().enumerate() {
                    event(
                        at(j as u64),
                        at(j as u64 + 1),
                        format!("\\pos({},{})", w / 2, h * 59 / 100),
                        caption,
                    );
                }
            }
            offset = total;
        }
        drop(pcm);
        fs::write(dir.path().join("captions.ass"), ass)?;
        fs::create_dir(dir.path().join("fonts"))?;
        fs::write(
            dir.path().join("fonts/font.ttf"),
            include_bytes!("../assets/AtkinsonHyperlegible-Bold.ttf"),
        )?;
        let graph = format!(
            "[0:a]asplit[a][wave];[wave]showwaves=s=640x110:mode=cline:n=1:scale=sqrt:colors=0xff7047,format=rgba,scale={}:150[scope];color=c=0x18191f:s={w}x{h}:r=25[bg];[bg][scope]overlay=(W-w)/2:H*0.35-h/2:shortest=1,ass=captions.ass:fontsdir=fonts[v]",
            w * 3 / 4
        );
        let ffmpeg = job.ffmpeg()?;
        (job.report)("Encoding video");
        job.run(
            Command::new(ffmpeg)
                .current_dir(dir.path())
                .args([
                    "-v",
                    "error",
                    "-y",
                    "-f",
                    "s16le",
                    "-ar",
                    "16000",
                    "-ac",
                    "1",
                    "-i",
                    "reel.pcm",
                    "-filter_complex",
                    &graph,
                    "-map",
                    "[v]",
                    "-map",
                    "[a]",
                    "-c:v",
                    "libx264",
                    "-crf",
                    "19",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-ar",
                    "48000",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "128k",
                    "-movflags",
                    "+faststart",
                    "-f",
                    "mp4",
                ])
                .arg(output.path()),
        )?;
        job.check()?;
        output.persist(path)?;
        Ok(())
    }
}
