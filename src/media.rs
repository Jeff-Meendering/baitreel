use crate::{
    analysis::{Line, Moment, highlights, subtitles},
    runtime::Job,
};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::Command,
};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

const PER_MS: usize = 16;
const BYTES: u64 = 32;

#[derive(Serialize, Deserialize)]
pub struct Call {
    pub id: String,
    pub name: String,
    pub duration: u64,
    pub lines: Vec<Line>,
    pub moments: Vec<Moment>,
    pub demo: bool,
}

pub fn sample_calls(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for (name, audio, text) in [
        (
            "Open a window",
            include_bytes!("../assets/sample0.ogg").as_slice(),
            include_str!("../assets/sample0.srt"),
        ),
        (
            "Birthday cake",
            include_bytes!("../assets/sample1.ogg").as_slice(),
            include_str!("../assets/sample1.srt"),
        ),
        (
            "Please hold",
            include_bytes!("../assets/sample2.ogg").as_slice(),
            include_str!("../assets/sample2.srt"),
        ),
    ] {
        let path = dir.join(name).with_extension("ogg");
        fs::write(&path, audio)?;
        fs::write(path.with_extension("srt"), text)?;
        paths.push(path);
    }
    Ok(paths)
}

pub fn audio(path: &Path, start: u64, end: u64) -> Result<Vec<i16>> {
    let mut file = File::open(path).context("Cached audio missing. Reimport the recording.")?;
    ensure!(
        end > start && end - start <= 300000 && end <= file.metadata()?.len() / BYTES,
        "Invalid audio range"
    );
    file.seek(SeekFrom::Start(start * BYTES))?;
    let mut data = vec![0; ((end - start) * BYTES) as usize];
    file.read_exact(&mut data)?;
    Ok(data
        .as_chunks::<2>()
        .0
        .iter()
        .map(|s| i16::from_le_bytes([s[0], s[1]]))
        .collect())
}

fn transcribe(job: &Job, model: &WhisperContext, path: &Path, duration: u64) -> Result<Vec<Line>> {
    let mut state = model.create_state()?;
    let mut lines = Vec::new();
    let mut start = 0;
    while start < duration {
        job.check()?;
        (job.report)(&format!("Transcribing · {}%", start * 100 / duration));
        let end = (start + 120000).min(duration);
        let pcm = audio(path, start, end)?;
        let samples: Vec<_> = pcm.iter().map(|&v| f32::from(v) / 32768.).collect();
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        params.set_language(Some("en"));
        params.set_n_threads(
            std::thread::available_parallelism().map_or(4, |v| v.get().min(8)) as i32,
        );
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_print_special(false);
        params.set_token_timestamps(true);
        params.set_max_len(68);
        params.set_split_on_word(true);
        params.set_no_context(true);
        state.full(params, &samples)?;
        for segment in state.as_iter() {
            let a = start + segment.start_timestamp().max(0) as u64 * 10;
            let b = (start + segment.end_timestamp().max(0) as u64 * 10).min(end);
            let line = Line::new(a, b, &segment.to_string());
            if b > a && !line.text.is_empty() {
                lines.push(line)
            }
        }
        start = end;
    }
    Ok(lines)
}

pub fn import(
    job: &Job,
    source: &Path,
    demo: bool,
    model: &mut Option<WhisperContext>,
) -> Result<Call> {
    let transcript = ["srt", "vtt"]
        .map(|e| source.with_extension(e))
        .into_iter()
        .find(|p| p.is_file());
    let name = source
        .file_stem()
        .context("Missing file name")?
        .to_string_lossy()
        .into_owned();
    let mut digest = Sha256::new();
    if demo {
        digest.update(format!("demo-{name}"))
    } else {
        digest.update(source.canonicalize()?.as_os_str().as_encoded_bytes());
        for f in std::iter::once(source).chain(transcript.as_deref()) {
            let info = f.metadata()?;
            digest.update(info.len().to_le_bytes());
            digest.update(
                info.modified()?
                    .duration_since(std::time::UNIX_EPOCH)?
                    .as_nanos()
                    .to_le_bytes(),
            );
        }
    }
    let id = format!("{:x}", digest.finalize());
    let cache = job.home.join(format!("{id}.pcm"));
    let metadata = cache.with_extension("json");
    if cache.is_file() && metadata.is_file() {
        return Ok(serde_json::from_reader(File::open(metadata)?)?);
    }
    let pcm = tempfile::NamedTempFile::new_in(&job.home)?;
    let ffmpeg = job.ffmpeg()?;
    (job.report)("Decoding audio");
    job.run(
        Command::new(ffmpeg)
            .args(["-v", "error", "-y", "-protocol_whitelist", "file", "-i"])
            .arg(source)
            .args(["-map", "0:a:0", "-ar", "16000", "-ac", "1", "-f", "s16le"])
            .arg(pcm.path()),
    )?;
    let duration = pcm.as_file().metadata()?.len() / BYTES;
    ensure!(
        duration >= 1000,
        "This recording has less than one second of audio"
    );
    let lines = if let Some(path) = transcript {
        subtitles(
            &fs::read_to_string(&path).context("Use UTF-8 subtitles")?,
            duration,
        )?
    } else {
        if model.is_none() {
            let path = job.model()?;
            *model = Some(WhisperContext::new_with_params(
                &path,
                WhisperContextParameters::default(),
            )?);
        }
        transcribe(job, model.as_ref().unwrap(), pcm.path(), duration)?
    };
    job.check()?;
    let mut peaks = Vec::new();
    for start in (0..duration).step_by(60000) {
        let data = audio(pcm.path(), start, (start + 60000).min(duration))?;
        peaks.extend(
            data.chunks(PER_MS * 100).map(|chunk| {
                (chunk.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0) / 129) as u8
            }),
        );
    }
    let moments = highlights(&lines, duration, &peaks);
    let call = Call {
        id,
        name,
        lines,
        duration,
        moments,
        demo,
    };
    pcm.persist(cache)?;
    save(&metadata, &call)?;
    Ok(call)
}

pub fn save(path: &Path, value: &impl Serialize) -> Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    file.write_all(&serde_json::to_vec(value)?)?;
    file.persist(path)?;
    Ok(())
}

pub struct Clip {
    pub id: String,
    pub start: u64,
    pub end: u64,
    pub lines: Vec<Line>,
    pub title: String,
    pub demo: bool,
}

impl Clip {
    pub fn samples(&self, home: &Path) -> Result<Vec<i16>> {
        ensure!(
            self.id.len() == 64 && self.id.bytes().all(|c| c.is_ascii_hexdigit()),
            "Invalid recording"
        );
        ensure!(
            self.end.saturating_sub(self.start) >= 500 && self.end - self.start <= 120000,
            "Clips must be 0.5 to 120 seconds"
        );
        let mut data = audio(&home.join(format!("{}.pcm", self.id)), self.start, self.end)?;
        for line in self.lines.iter().filter(|l| l.muted) {
            let index = |t: u64| (t.clamp(self.start, self.end) - self.start) as usize * PER_MS;
            let a = index(line.start.saturating_sub(120));
            let b = index(line.end.saturating_add(120));
            if b > a {
                data[a..b].fill(0)
            }
        }
        let peak = data
            .iter()
            .map(|v| v.unsigned_abs())
            .max()
            .unwrap_or(0)
            .max(1);
        let gain = (29000. / f32::from(peak)).min(5.);
        let last = data.len() - 1;
        for (i, v) in data.iter_mut().enumerate() {
            let fade = (i.min(last - i) as f32 / 160.).min(1.);
            *v = (f32::from(*v) * gain * fade) as i16;
        }
        Ok(data)
    }
}
