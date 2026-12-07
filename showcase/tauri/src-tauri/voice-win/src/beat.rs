// The beat of whatever is playing, so Alfred can dance to it: the speakers' sound (Windows lets an app listen to
// its own output, "loopback"), low notes only (the kick drum and bass carry the beat), and a beat whenever that
// gets suddenly louder than the last second's average. Only {"type":"beat","s":strength} leaves this helper; the
// sound itself is never kept or sent. BeatWatch is plain arithmetic, so it's tested anywhere.

/// Beats from a stream of mono samples.
pub struct BeatWatch {
    rate: f32,
    low: f32,         // the one-pole low-pass's state
    acc: f32,         // energy in the window so far
    n: usize,         // samples in the window so far
    win: usize,       // samples per window (about 23 ms)
    hist: Vec<f32>,   // the last second's window energies
    since: f32,       // seconds since the last beat
    prev: f32,        // the window before's energy
}

impl BeatWatch {
    pub fn new(rate: u32) -> Self {
        let rate = rate.max(8000) as f32;
        BeatWatch { rate, low: 0.0, acc: 0.0, n: 0, win: (rate * 0.023) as usize, hist: Vec::new(), since: 1.0, prev: 0.0 }
    }
    /// Feeds samples; returns the strength (0..1) of each beat they ended on.
    pub fn push(&mut self, samples: &[f32]) -> Vec<f32> {
        let mut out = Vec::new();
        let a = 1.0 - (-2.0 * std::f32::consts::PI * 150.0 / self.rate).exp(); // under ~150 Hz
        let hist_len = (1.0 / 0.023) as usize;
        for &s in samples {
            self.low += a * (s - self.low);
            self.acc += self.low * self.low;
            self.n += 1;
            if self.n < self.win { continue; }
            let e = self.acc / self.n as f32;
            self.acc = 0.0;
            self.n = 0;
            self.since += 0.023;
            let avg = if self.hist.is_empty() { e } else { self.hist.iter().sum::<f32>() / self.hist.len() as f32 };
            let prev = std::mem::replace(&mut self.prev, e);
            self.hist.push(e);
            if self.hist.len() > hist_len { self.hist.remove(0); }
            // Louder than the last second by half again and a sudden rise (a hit, not a steady hum's ripple), not
            // silence, and not within 0.28 s of the last (about 214 bpm).
            if self.hist.len() >= hist_len / 2 && e > avg * 1.5 && e > prev * 1.8 && e > 1e-5 && self.since >= 0.28 {
                self.since = 0.0;
                out.push(((e / avg.max(1e-9) - 1.0) / 3.0).clamp(0.15, 1.0));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Music-ish: a kick (a short low thump) every `period` seconds over quiet high hats.
    fn music(period: f32, secs: f32) -> Vec<f32> {
        let rate = 44100.0;
        (0..(rate * secs) as usize).map(|i| {
            let t = i as f32 / rate;
            let since = t % period;
            let kick = if since < 0.08 { (2.0 * std::f32::consts::PI * 60.0 * t).sin() * (1.0 - since / 0.08) * 0.8 } else { 0.0 };
            let hat = (2.0 * std::f32::consts::PI * 8000.0 * t).sin() * 0.05;
            kick + hat
        }).collect()
    }

    #[test]
    fn finds_the_beat_of_120_bpm() {
        let mut w = BeatWatch::new(44100);
        let beats = w.push(&music(0.5, 8.0));
        // About 16 beats in 8 seconds (the first half second just learns the level).
        assert!((13..=17).contains(&beats.len()), "{} beats", beats.len());
        assert!(beats.iter().all(|&s| (0.15..=1.0).contains(&s)));
    }

    #[test]
    fn silence_and_steady_noise_have_no_beat() {
        let mut w = BeatWatch::new(44100);
        assert!(w.push(&vec![0.0; 44100 * 3]).is_empty());
        let hum: Vec<f32> = (0..44100 * 3).map(|i| (i as f32 * 0.01).sin() * 0.3).collect();
        assert!(w.push(&hum).len() <= 1, "a steady hum isn't a beat");
    }

    #[test]
    fn never_faster_than_the_limit() {
        let mut w = BeatWatch::new(44100);
        assert!(w.push(&music(0.1, 4.0)).len() <= 15, "beats closer than 0.28 s are one");
    }
}
