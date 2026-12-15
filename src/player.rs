use anyhow::{Context, Result};
use rodio::{OutputStream, OutputStreamBuilder, Sink, Source, buffer::SamplesBuffer};
use std::time::Duration;

#[derive(Default)]
pub struct Player {
    output: Option<OutputStream>,
    sink: Option<Sink>,
    samples: Option<SamplesBuffer>,
    duration: u64,
    pub bars: Vec<f32>,
    cursor: u64,
}

impl Player {
    pub fn load(&mut self, data: Vec<i16>) {
        self.stop();
        self.cursor = 0;
        self.bars = data
            .chunks(data.len().div_ceil(240).max(1))
            .map(|chunk| {
                let peak = chunk.iter().map(|x| x.unsigned_abs()).max().unwrap_or(0);
                (f32::from(peak) / 32768.).sqrt()
            })
            .collect();
        self.duration = (data.len() / 16) as u64;
        self.samples = (!data.is_empty()).then(|| {
            let floats: Vec<_> = data.into_iter().map(|v| f32::from(v) / 32768.).collect();
            SamplesBuffer::new(1, 16000, floats)
        });
    }

    pub fn time(&self) -> u64 {
        self.cursor
            + self
                .sink
                .as_ref()
                .map_or(0, |s| s.get_pos().as_millis() as u64)
    }

    pub fn playing(&self) -> bool {
        self.sink.is_some()
    }
    pub fn finished(&self) -> bool {
        self.sink.as_ref().is_some_and(Sink::empty)
    }

    pub fn stop(&mut self) {
        self.cursor = self.time();
        self.sink = None;
    }

    pub fn seek(&mut self, ms: u64, resume: bool) -> Result<()> {
        self.stop();
        self.cursor = ms.min(self.duration);
        if resume {
            self.play()?
        }
        Ok(())
    }

    pub fn play(&mut self) -> Result<()> {
        let Some(mut samples) = self.samples.clone() else {
            return Ok(());
        };
        if self.cursor >= self.duration {
            self.cursor = 0
        }
        if self.output.is_none() {
            self.output = Some(
                OutputStreamBuilder::open_default_stream().context("No audio output available")?,
            );
        }
        let sink = Sink::connect_new(self.output.as_ref().unwrap().mixer());
        samples
            .try_seek(Duration::from_millis(self.cursor))
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        sink.append(samples);
        self.sink = Some(sink);
        Ok(())
    }
}
