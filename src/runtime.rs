use anyhow::{Context, Result, ensure};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

#[derive(Clone)]
pub struct Job {
    pub home: PathBuf,
    pub cancelled: Arc<AtomicBool>,
    pub report: Arc<dyn Fn(&str) + Send + Sync>,
}

fn resource_path(bin: &Path, name: &str) -> PathBuf {
    if bin.ends_with("Contents/MacOS") {
        if name == "ffmpeg" {
            bin.join(name)
        } else {
            bin.with_file_name("Resources").join(name)
        }
    } else {
        bin.join("runtime").join(name)
    }
}

impl Job {
    pub fn check(&self) -> Result<()> {
        ensure!(!self.cancelled.load(Ordering::Relaxed), "Cancelled");
        Ok(())
    }

    fn resource(&self, name: &str) -> Result<PathBuf> {
        let exe = std::env::current_exe()?;
        let bin = exe.parent().context("Missing application directory")?;
        let bundled = resource_path(bin, name);
        if bundled.is_file() {
            return Ok(bundled);
        }
        #[cfg(debug_assertions)]
        {
            let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target/release/runtime")
                .join(name);
            if dev.is_file() {
                return Ok(dev);
            }
        }
        let previous = self.home.join(name);
        if previous.is_file() {
            return Ok(previous);
        }
        anyhow::bail!("Missing {name}. Extract the complete Baitreel package and reopen the app.")
    }

    pub fn model(&self) -> Result<PathBuf> {
        self.resource("ggml-base.en.bin")
    }

    pub fn ffmpeg(&self) -> Result<PathBuf> {
        self.resource(&format!("ffmpeg{}", std::env::consts::EXE_SUFFIX))
    }

    pub fn run(&self, cmd: &mut Command) -> Result<()> {
        self.check()?;
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut log = tempfile::tempfile()?;
        let mut child = cmd
            .stdin(Stdio::null())
            .stderr(log.try_clone()?)
            .spawn()
            .context("Could not start FFmpeg")?;
        loop {
            if let Some(status) = child.try_wait()? {
                if !status.success() {
                    use std::io::Seek;
                    log.rewind()?;
                    let mut bytes = Vec::new();
                    log.take(1500).read_to_end(&mut bytes)?;
                    anyhow::bail!("FFmpeg failed: {}", String::from_utf8_lossy(&bytes).trim());
                }
                return Ok(());
            }
            if let Err(e) = self.check() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locate_packaged_files() {
        let mac = Path::new("Baitreel.app/Contents/MacOS");
        assert_eq!(resource_path(mac, "ffmpeg"), mac.join("ffmpeg"));
        assert_eq!(
            resource_path(mac, "ggml-base.en.bin"),
            Path::new("Baitreel.app/Contents/Resources/ggml-base.en.bin")
        );
        for name in ["ffmpeg", "ffmpeg.exe", "ggml-base.en.bin"] {
            assert_eq!(
                resource_path(Path::new("Baitreel"), name),
                Path::new("Baitreel/runtime").join(name)
            );
        }
    }
}
