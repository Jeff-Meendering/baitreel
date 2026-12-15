use crate::{
    analysis::Moment,
    media::{self, Call, Clip},
};
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct Key(pub String, pub usize);

#[derive(Serialize, Deserialize, Default)]
pub struct Session {
    pub reel: Vec<Key>,
    pub credit: String,
    pub vertical: bool,
}

pub struct Library {
    pub home: PathBuf,
    pub calls: BTreeMap<String, Call>,
    pub session: Session,
    pub ranked: Vec<Key>,
}

fn is_cache(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == "json" || e == "pcm")
        && path
            .file_stem()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.len() == 64 && n.bytes().all(|c| c.is_ascii_hexdigit()))
}

impl Library {
    pub fn open(home: PathBuf) -> Result<Self> {
        fs::create_dir_all(&home)?;
        let mut calls = BTreeMap::new();
        for entry in fs::read_dir(&home)? {
            let path = entry?.path();
            if is_cache(&path)
                && path.extension().is_some_and(|e| e == "json")
                && path.with_extension("pcm").is_file()
            {
                let call: Call = serde_json::from_slice(&fs::read(&path)?)?;
                ensure!(
                    path.file_stem().unwrap() == call.id.as_str(),
                    "Invalid recording metadata"
                );
                calls.insert(call.id.clone(), call);
            }
        }
        let state = home.join("session.json");
        let mut session: Session = if state.exists() {
            serde_json::from_slice(&fs::read(&state)?)?
        } else {
            Session::default()
        };
        session
            .reel
            .retain(|k| calls.get(&k.0).is_some_and(|c| k.1 < c.moments.len()));
        let mut lib = Self {
            home,
            calls,
            session,
            ranked: vec![],
        };
        lib.rank();
        if !state.exists() {
            lib.pick()
        }
        Ok(lib)
    }

    pub fn rank(&mut self) {
        self.ranked = self
            .calls
            .iter()
            .flat_map(|(id, c)| (0..c.moments.len()).map(move |i| Key(id.clone(), i)))
            .collect();
        self.ranked
            .sort_by_key(|k| std::cmp::Reverse(self.calls[&k.0].moments[k.1].score));
    }
    pub fn pick(&mut self) {
        self.session.reel = self.ranked.iter().take(5).cloned().collect();
    }
    pub fn length(&self) -> u64 {
        self.session
            .reel
            .iter()
            .map(|k| {
                let m = &self.calls[&k.0].moments[k.1];
                m.end - m.start
            })
            .sum()
    }
    pub fn clip(&self, k: &Key) -> Clip {
        let c = &self.calls[&k.0];
        let m = &c.moments[k.1];
        let lines = c
            .lines
            .iter()
            .filter(|l| l.start < m.end + 120 && l.end + 120 > m.start)
            .cloned()
            .collect();
        Clip {
            id: k.0.clone(),
            start: m.start,
            end: m.end,
            lines,
            title: m.title.clone(),
            demo: c.demo,
        }
    }
    pub fn custom(&mut self, id: String, index: usize) -> Result<Key> {
        let call = self.calls.get_mut(&id).unwrap();
        if let Some(i) = call
            .moments
            .iter()
            .position(|m| m.quote == index && m.score == 1000)
        {
            return Ok(Key(id, i));
        }
        let l = &call.lines[index];
        let start = l.start.saturating_sub(7000).min(call.duration - 500);
        let end = (l.end + 8000).min(call.duration).min(start + 120000);
        let i = call.moments.len();
        call.moments.push(Moment {
            start,
            end,
            score: 1000,
            title: "Custom clip".into(),
            quote: index,
            original: (start, end),
        });
        self.rank();
        self.save_call(&id)?;
        Ok(Key(id, i))
    }
    pub fn save_call(&self, id: &str) -> Result<()> {
        media::save(&self.home.join(format!("{id}.json")), &self.calls[id])
    }
    pub fn save(&self) -> Result<()> {
        media::save(&self.home.join("session.json"), &self.session)
    }
    pub fn clear(&mut self) -> Result<()> {
        for entry in fs::read_dir(&self.home)? {
            let path = entry?.path();
            if is_cache(&path) || path == self.home.join("session.json") {
                fs::remove_file(path)?
            }
        }
        self.calls.clear();
        self.ranked.clear();
        self.session = Session::default();
        Ok(())
    }
}
