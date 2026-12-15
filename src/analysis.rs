use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Line {
    pub start: u64,
    pub end: u64,
    pub text: String,
    pub muted: bool,
}

impl Line {
    pub fn new(start: u64, end: u64, text: &str) -> Self {
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        let lower = text.to_lowercase();
        let numbers = lower
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| {
                matches!(
                    *w,
                    "zero"
                        | "one"
                        | "two"
                        | "three"
                        | "four"
                        | "five"
                        | "six"
                        | "seven"
                        | "eight"
                        | "nine"
                        | "ten"
                        | "eleven"
                        | "twelve"
                        | "thirteen"
                        | "fourteen"
                        | "fifteen"
                        | "sixteen"
                        | "seventeen"
                        | "eighteen"
                        | "nineteen"
                        | "twenty"
                        | "thirty"
                        | "forty"
                        | "fifty"
                        | "sixty"
                        | "seventy"
                        | "eighty"
                        | "ninety"
                )
            })
            .count();
        let muted = numbers >= 3
            || text.chars().filter(char::is_ascii_digit).count() >= 3
            || [
                "@",
                " dot com",
                ".com",
                "my name is",
                "my address",
                "my number is",
                "i live at",
                "my email",
                "the code is",
                "my account number",
            ]
            .iter()
            .any(|p| lower.contains(p));
        Self {
            start,
            end,
            text,
            muted,
        }
    }
}

fn time(s: &str) -> Option<u64> {
    let (clock, ms) = s.split_once([',', '.'])?;
    let mut parts = clock.rsplit(':');
    let sec = parts.next()?.parse::<u64>().ok()?;
    let min = parts.next()?.parse::<u64>().ok()?;
    let hr = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if hr > 999 || min >= 60 || sec >= 60 || ms.len() != 3 {
        return None;
    }
    Some((hr * 3600 + min * 60 + sec) * 1000 + ms.parse::<u64>().ok()?)
}

pub fn subtitles(s: &str, duration: u64) -> Result<Vec<Line>> {
    let mut lines = Vec::new();
    for block in s.replace("\r\n", "\n").split("\n\n") {
        let mut rows = block.lines();
        let Some((a, b)) = rows.find_map(|r| r.split_once("-->")) else {
            continue;
        };
        let (Some(start), Some(end)) = (
            time(a.trim()),
            time(b.split_whitespace().next().unwrap_or("")),
        ) else {
            continue;
        };
        let mut tag = false;
        let text: String = rows
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .filter(|&c| match c {
                '<' => {
                    tag = true;
                    false
                }
                '>' => {
                    tag = false;
                    false
                }
                _ => !tag,
            })
            .collect();
        if start < end.min(duration) && !text.trim().is_empty() {
            lines.push(Line::new(start, end.min(duration), &text));
        }
    }
    ensure!(
        !lines.is_empty(),
        "No usable SRT or VTT cues inside this recording"
    );
    lines.sort_by_key(|l| l.start);
    Ok(lines)
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Moment {
    pub start: u64,
    pub end: u64,
    pub score: u32,
    pub title: String,
    pub quote: usize,
    pub original: (u64, u64),
}

const CUES: &[(&str, u32, &[&str])] = &[
    (
        "Caught on",
        38,
        &[
            "are you a robot",
            "you a bot",
            "you are a bot",
            "wasting my time",
            "waste my time",
            "playing with me",
            "prank",
            "scam bait",
            "scambait",
            "you're a scammer",
            "this is a scam",
        ],
    ),
    (
        "Losing patience",
        32,
        &[
            "shut up",
            "what the",
            "are you kidding",
            "are you crazy",
            "stop it",
            "no no",
            "oh my god",
            "listen to me",
            "why did you",
            "idiot",
            "damn",
            "hell",
            "stupid",
            "fuck",
            "fucking",
        ],
    ),
    (
        "Laugh break",
        30,
        &[
            "laugh",
            "laughing",
            "laughter",
            "laughs",
            "ha ha",
            "haha",
            "hilarious",
        ],
    ),
    (
        "Confusion",
        24,
        &[
            "what do you mean",
            "don't understand",
            "say again",
            "say that again",
            "sorry what",
            "not again",
            "what are you doing",
            "are you serious",
        ],
    ),
    (
        "The pitch",
        18,
        &[
            "gift card",
            "refund",
            "anydesk",
            "teamviewer",
            "bitcoin",
            "wire transfer",
            "verification code",
            "bank account",
            "do not hang up",
            "do not redeem",
            "remote access",
        ],
    ),
    (
        "Stalling",
        14,
        &[
            "hold on",
            "please hold",
            "one moment",
            "wait a minute",
            "just a second",
            "can you hear me",
            "hello hello",
        ],
    ),
];

pub fn highlights(lines: &[Line], duration: u64, peaks: &[u8]) -> Vec<Moment> {
    let mut ranked = Vec::new();
    let mut previous = String::new();
    for (i, line) in lines.iter().enumerate() {
        if line.muted {
            continue;
        }
        let words = line
            .text
            .to_lowercase()
            .split(|c: char| !c.is_alphanumeric() && c != '\'')
            .filter(|w| !w.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let (mut title, mut score) = ("Quick exchange", 0);
        for &(name, weight, phrases) in CUES {
            if phrases.iter().any(|phrase| {
                words.match_indices(phrase).any(|(start, _)| {
                    (start == 0 || words.as_bytes()[start - 1] == b' ')
                        && words
                            .as_bytes()
                            .get(start + phrase.len())
                            .is_none_or(|b| *b == b' ')
                })
            }) {
                if score == 0 {
                    title = name
                }
                score += weight;
            }
        }
        let tokens: Vec<_> = words.split_whitespace().collect();
        if previous == words || tokens.windows(2).any(|p| p[0] == p[1]) {
            if score == 0 {
                title = "On repeat"
            }
            score += 12;
        }
        previous = words;
        let mut turns = 0;
        for l in lines[i.saturating_sub(4)..].iter().take(9) {
            if l.start.abs_diff(line.start) < 7000 {
                turns += 1
            }
        }
        let peak = peaks
            .get((line.start / 100) as usize..)
            .unwrap_or_default()
            .iter()
            .take(25)
            .max()
            .copied()
            .unwrap_or(0);
        score += turns * 2
            + u32::from(peak) / 32
            + 10 * u32::from(line.text.contains('!'))
            + 4 * u32::from(line.text.contains('?'));
        let mut first = i;
        while first > 0 && i - first < 6 {
            let prev = &lines[first - 1];
            if line.start - prev.start > 14000 || lines[first].start.saturating_sub(prev.end) > 3000
            {
                break;
            }
            first -= 1;
        }
        let mut last = i;
        while last + 1 < lines.len() && last - i < 6 {
            let next = &lines[last + 1];
            if next.end.saturating_sub(line.end) > 14000
                || next.start.saturating_sub(lines[last].end) > 3000
            {
                break;
            }
            last += 1;
        }
        let before = if first == 0 {
            0
        } else {
            lines[first - 1].end.min(lines[first].start)
        };
        let after = lines
            .get(last + 1)
            .map_or(duration, |n| n.start.max(lines[last].end));
        let start = lines[first].start.saturating_sub(300).max(before);
        let end = (lines[last].end + 400).min(after).min(start + 60000);
        if end > start + 500 {
            ranked.push(Moment {
                start,
                end,
                score,
                title: title.into(),
                quote: i,
                original: (start, end),
            })
        }
    }
    ranked.sort_by_key(|m| std::cmp::Reverse(m.score));
    let mut picks: Vec<Moment> = Vec::new();
    for m in ranked {
        if picks.iter().all(|p| p.end <= m.start || m.end <= p.start) {
            picks.push(m);
            if picks.len() == 24 {
                break;
            }
        }
    }
    if picks.is_empty() {
        picks.push(Moment {
            start: 0,
            end: duration.min(25000),
            score: 0,
            title: "Opening".into(),
            quote: 0,
            original: (0, duration.min(25000)),
        })
    }
    picks
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_and_protect() {
        let v=subtitles("WEBVTT\r\n\r\n00:00.250 --> 00:02.000 align:left\r\n<b>My name is</b> Jeff\r\n\r\n2\r\n00:00:02,500 --> 00:00:06,000\r\nFive two six",4500).unwrap();
        assert_eq!(v[0].text, "My name is Jeff");
        assert_eq!(v[1].end, 4500);
        assert!(v.iter().all(|l| l.muted));
        assert!(subtitles("oops", 5000).is_err());
    }
    #[test]
    fn ordinary_greeting_is_not_anger() {
        let lines = [Line::new(0, 2000, "Hello")];
        assert_eq!(highlights(&lines, 2500, &[])[0].title, "Quick exchange");
    }
    #[test]
    fn rank_reactions_with_context() {
        let lines: Vec<_> = ["Hello", "Please hold", "Are you a robot?", "No!", "Goodbye"]
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let start = [0, 50000, 54000, 58000, 85000][i];
                Line::new(start, start + 2000, t)
            })
            .collect();
        let m = highlights(&lines, 90000, &[]);
        assert_eq!(m[0].quote, 2);
        assert!(m[0].start < 50000 && m[0].end >= 60000);
        assert_eq!(m.len(), 3);
    }
}
