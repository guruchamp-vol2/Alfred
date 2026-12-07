// A voice print: a small summary of how a voice sounds, so the app can tell whose request it was (the sidecar's
// voiceprint.mjs compares it with prints recorded for each person). From the voiced parts of one request: 19
// mel-cepstral coefficients (MFCC 1..19) per 25 ms frame, then their averages and spreads, 38 numbers in all. Only
// those numbers leave this helper, never the sound. Plain arithmetic, no model, so it builds and tests anywhere.

const FRAME: usize = 400; // 25 ms at 16 kHz
const HOP: usize = 160; // 10 ms
const NFFT: usize = 512;
const MELS: usize = 26;
const CEPS: usize = 19; // coefficients 1..=19 (0 is loudness: left out)
const MIN_FRAMES: usize = 40; // under 0.4 s of voice: too little to tell anyone apart

fn hz_to_mel(f: f64) -> f64 { 2595.0 * (1.0 + f / 700.0).log10() }
fn mel_to_hz(m: f64) -> f64 { 700.0 * (10f64.powf(m / 2595.0) - 1.0) }

/// In-place radix-2 FFT on (re, im) of length NFFT.
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 { j ^= bit; bit >>= 1; }
        j |= bit;
        if i < j { re.swap(i, j); im.swap(i, j); }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f64::consts::PI / len as f64;
        for start in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (wr, wi) = ((ang * k as f64).cos(), (ang * k as f64).sin());
                let (a, b) = (start + k, start + k + len / 2);
                let (tr, ti) = (re[b] * wr - im[b] * wi, re[b] * wi + im[b] * wr);
                re[b] = re[a] - tr; im[b] = im[a] - ti;
                re[a] += tr; im[a] += ti;
            }
        }
        len <<= 1;
    }
}

/// Triangular mel filters over the FFT's bins, 20 Hz to 7600 Hz.
fn filters(rate: u32) -> Vec<Vec<(usize, f64)>> {
    let (lo, hi) = (hz_to_mel(20.0), hz_to_mel(7600.0f64.min(rate as f64 / 2.0)));
    let pts: Vec<f64> = (0..MELS + 2).map(|i| mel_to_hz(lo + (hi - lo) * i as f64 / (MELS + 1) as f64)).collect();
    let bin = |f: f64| f * NFFT as f64 / rate as f64;
    (0..MELS).map(|m| {
        let (l, c, r) = (bin(pts[m]), bin(pts[m + 1]), bin(pts[m + 2]));
        (0..=NFFT / 2).filter_map(|k| {
            let x = k as f64;
            let w = if x > l && x <= c { (x - l) / (c - l) } else if x > c && x < r { (r - x) / (r - c) } else { 0.0 };
            (w > 0.0).then_some((k, w))
        }).collect()
    }).collect()
}

/// The print of one request's sound (mono samples at `rate`), or None when too little of it is voice.
pub fn voice_print(audio: &[f32], rate: u32) -> Option<Vec<f32>> {
    if audio.len() < FRAME * 2 || rate < 8000 { return None; }
    // Frames, with their loudness; only the loud ones (voice, not pauses) count.
    let n = (audio.len() - FRAME) / HOP + 1;
    let rms: Vec<f64> = (0..n).map(|i| {
        let f = &audio[i * HOP..i * HOP + FRAME];
        (f.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / FRAME as f64).sqrt()
    }).collect();
    let mut sorted = rms.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let loud = sorted[(sorted.len() * 9 / 10).min(sorted.len() - 1)];
    if loud < 1e-4 { return None; }
    let gate = loud * 0.25;
    let fb = filters(rate);
    let hamming: Vec<f64> = (0..FRAME).map(|i| 0.54 - 0.46 * (2.0 * std::f64::consts::PI * i as f64 / (FRAME - 1) as f64).cos()).collect();
    let mut rows: Vec<[f64; CEPS]> = Vec::new();
    for i in 0..n {
        if rms[i] < gate { continue; }
        let f = &audio[i * HOP..i * HOP + FRAME];
        let (mut re, mut im) = (vec![0.0f64; NFFT], vec![0.0f64; NFFT]);
        for k in 0..FRAME {
            let pre = f[k] as f64 - if k > 0 { 0.97 * f[k - 1] as f64 } else { 0.0 };
            re[k] = pre * hamming[k];
        }
        fft(&mut re, &mut im);
        let power: Vec<f64> = (0..=NFFT / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
        let logmel: Vec<f64> = fb.iter().map(|w| (w.iter().map(|&(k, g)| power[k] * g).sum::<f64>() + 1e-10).ln()).collect();
        let mut c = [0.0f64; CEPS];
        for (q, slot) in c.iter_mut().enumerate() {
            let q = q + 1;
            *slot = logmel.iter().enumerate().map(|(m, &v)| v * (std::f64::consts::PI * q as f64 * (m as f64 + 0.5) / MELS as f64).cos()).sum::<f64>()
                * (2.0 / MELS as f64).sqrt();
        }
        rows.push(c);
    }
    if rows.len() < MIN_FRAMES { return None; }
    let count = rows.len() as f64;
    let mut out = Vec::with_capacity(CEPS * 2);
    for q in 0..CEPS {
        let mean = rows.iter().map(|r| r[q]).sum::<f64>() / count;
        out.push(mean);
    }
    for q in 0..CEPS {
        let mean = out[q];
        let var = rows.iter().map(|r| (r[q] - mean).powi(2)).sum::<f64>() / count;
        out.push(var.sqrt());
    }
    Some(out.into_iter().map(|v| ((v * 1000.0).round() / 1000.0) as f32).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A buzzy "voice": a few harmonics of `f0`, shaped by one resonance (a vowel), with a little vibrato.
    fn voice(f0: f64, formant: f64, secs: f64) -> Vec<f32> {
        let n = (16000.0 * secs) as usize;
        (0..n).map(|i| {
            let t = i as f64 / 16000.0;
            let f = f0 * (1.0 + 0.01 * (2.0 * std::f64::consts::PI * 5.0 * t).sin());
            let mut s = 0.0;
            for h in 1..20 {
                let fh = f * h as f64;
                let gain = 1.0 / (1.0 + ((fh - formant) / 300.0).powi(2));
                s += gain * (2.0 * std::f64::consts::PI * fh * t).sin() / h as f64;
            }
            (s * 0.2) as f32
        }).collect()
    }
    fn dist(a: &[f32], b: &[f32]) -> f64 { a.iter().zip(b).map(|(x, y)| ((x - y) as f64).powi(2)).sum::<f64>().sqrt() }

    #[test]
    fn silence_and_short_sounds_have_no_print() {
        assert_eq!(voice_print(&vec![0.0; 32000], 16000), None);
        assert_eq!(voice_print(&voice(120.0, 700.0, 0.2), 16000), None, "under 0.4 s of voice");
    }

    #[test]
    fn a_print_is_38_numbers() {
        let p = voice_print(&voice(120.0, 700.0, 1.5), 16000).expect("a print");
        assert_eq!(p.len(), 38);
        assert!(p.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn the_same_voice_is_closer_than_another() {
        let a1 = voice_print(&voice(115.0, 650.0, 1.5), 16000).unwrap();
        let a2 = voice_print(&voice(118.0, 670.0, 2.0), 16000).unwrap();
        let b = voice_print(&voice(220.0, 1100.0, 1.5), 16000).unwrap();
        assert!(dist(&a1, &a2) < dist(&a1, &b), "{} vs {}", dist(&a1, &a2), dist(&a1, &b));
    }

    #[test]
    fn the_fft_finds_a_tone() {
        let (mut re, mut im) = (vec![0.0; NFFT], vec![0.0; NFFT]);
        for (i, r) in re.iter_mut().enumerate() { *r = (2.0 * std::f64::consts::PI * 32.0 * i as f64 / NFFT as f64).sin(); }
        fft(&mut re, &mut im);
        let mag: Vec<f64> = (0..NFFT / 2).map(|k| re[k].hypot(im[k])).collect();
        let peak = mag.iter().enumerate().max_by(|a, b| a.1.partial_cmp(b.1).unwrap()).unwrap().0;
        assert_eq!(peak, 32);
    }
}
