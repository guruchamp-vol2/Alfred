// The wake phrase, "Hey Alfred": a port of WakeWord in voice/main.swift (keep the two in step). A greeting, then the
// name, at the start of something said (the text's start or after a sentence end). Near-misses the recogniser writes
// count too ("Jervis", "Alfred's", "Jar vis"). The name can be the user's own ("Hey Friday"); the greeting stays, so
// the name alone in a sentence never wakes it.

const GREETINGS: [&str; 5] = ["hey", "hi", "hay", "heya", "hiya"];
// Sensitivity High and Max: more ways the recogniser writes the greeting ("A Alfred", "Hei Alfred", "Okay Alfred").
const MORE_GREETINGS: [&str; 10] = ["hei", "hai", "he", "a", "ok", "okay", "yo", "hello", "high", "eh"];
const DEFAULT_NAMES: [&str; 1] = ["alfred"];
// Sensitivity Max, the default name only: what the recogniser often writes for a quick or quiet "Alfred".
const SOUNDALIKES: [&str; 12] = ["alfie", "alford", "alfredo", "elfred", "alfrid", "offred", "olfred", "alfried", "allfred", "elford", "alfreds", "alfread"];

pub struct WakeWord {
    names: Vec<String>,
    /// The chosen name ("Friday"); None for the default, Alfred.
    custom: Option<String>,
    /// Sensitivity: 0 normal, 1 high, 2 max (more near-misses count, and at max the name alone wakes it).
    level: u8,
}

impl Default for WakeWord {
    fn default() -> Self {
        WakeWord { names: DEFAULT_NAMES.map(String::from).to_vec(), custom: None, level: 0 }
    }
}

/// A word of the text, lowercased without apostrophes ("Alfred's" -> "jarviss"), and where it sits (byte offsets).
pub struct Token {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

pub struct Scan {
    pub rest: Option<String>,
    pub distance: Option<usize>,
}

impl WakeWord {
    pub fn custom(&self) -> Option<&str> {
        self.custom.as_deref()
    }

    /// Sets the name after the greeting; None, "" or Alfred goes back to Alfred. Letters only, 4 to 20 of them (the
    /// rule in sidecar/wakename.mjs); anything else is refused (returns false) and the name stays as it was.
    pub fn set_name(&mut self, raw: Option<&str>) -> bool {
        let w: String = raw.unwrap_or("").to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
        if w.is_empty() || DEFAULT_NAMES.contains(&w.as_str()) {
            *self = WakeWord { level: self.level, ..WakeWord::default() };
            return true;
        }
        let n = w.chars().count();
        if !(4..=20).contains(&n) {
            return false;
        }
        let mut cs = w.chars();
        self.custom = cs.next().map(|f| f.to_uppercase().chain(cs).collect());
        self.names = vec![w];
        true
    }

    /// Sensitivity: 0 normal, 1 high, 2 max (anything above is max).
    pub fn set_level(&mut self, level: u8) {
        self.level = level.min(2);
    }

    pub fn level(&self) -> u8 {
        self.level
    }

    /// Whether a heard word (within the allowed edits) is shaped like the name: the same first letter, and at most
    /// one letter short. The default, Alfred, follows the same rule as a name of the user's own.
    fn plausible(&self, heard: &str) -> bool {
        self.names.first().is_some_and(|n| heard.chars().next() == n.chars().next() && heard.chars().count() + 1 >= n.chars().count())
    }

    /// At max, the default name's usual mishearings count as the name.
    fn soundalike(&self, heard: &str) -> bool {
        self.level >= 2 && self.custom.is_none() && SOUNDALIKES.contains(&heard)
    }

    /// Edits allowed for the next word (one fewer for two words joined). A short name must be heard exactly ("Nova"
    /// mustn't take "Nora"); 6 or 7 letters (Alfred) allow one edit, longer ones two. High and max allow one more
    /// (a name under 6 letters still gets at most one).
    fn allowed_edits(&self) -> i64 {
        let n = self.names.first().map_or(0, |n| n.chars().count());
        let base = if n >= 8 {
            2
        } else if n >= 6 {
            1
        } else {
            0
        };
        base + if n >= 6 { i64::from(self.level.min(1)) } else { i64::from(self.level >= 2) }
    }

    fn greeting(&self, w: &str) -> bool {
        GREETINGS.contains(&w) || (self.level >= 1 && MORE_GREETINGS.contains(&w))
    }

    fn name_match(&self, name: &str, allowed: i64) -> Option<usize> {
        if self.soundalike(name) {
            return Some(1);
        }
        let d = self.distance(name);
        ((d as i64) <= allowed && self.plausible(name)).then_some(d)
    }

    /// What was said after the phrase ("" if nothing yet), or None when the phrase isn't there.
    pub fn match_rest(&self, text: &str) -> Option<String> {
        self.scan(text).rest
    }

    /// The match, plus the closest name's edit distance after a greeting (None if no greeting).
    pub fn scan(&self, text: &str) -> Scan {
        let words = tokens(text);
        let mut closest: Option<usize> = None;
        // Max: the name alone, as the first word or two of something said ("Alfred, what's the time?").
        if self.level >= 2 {
            for (i, w) in words.iter().enumerate().take(2) {
                if let Some(d) = self.name_match(&w.word, self.allowed_edits()) {
                    let rest = text[w.end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: Some(d) };
                }
                if i == 0 && !self.greeting(&w.word) && !["um", "uh", "so", "the", "and", "okay", "ok"].contains(&w.word.as_str()) {
                    break;
                }
            }
        }
        for i in 0..words.len().saturating_sub(1) {
            let w = &words[i];
            if !self.greeting(&w.word) {
                continue;
            }
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..w.start];
            // Up to two stray words may come first ("um", "okay", a cough heard as "the"); live text rarely has a full stop.
            // High allows four; max finds the phrase anywhere.
            let at_start = self.level >= 2 || i <= if self.level >= 1 { 4 } else { 2 } || before.contains(['.', '?', '!']);
            // Only spaces or a comma between greeting and name ("Hey, Alfred").
            if !text[w.end..words[i + 1].start].chars().all(|c| c == ' ' || c == ',') {
                continue;
            }
            let mut candidates = vec![(words[i + 1].word.clone(), words[i + 1].end, self.allowed_edits())];
            // Split in two ("Jar vis"): joined, it must be a closer match.
            if i + 2 < words.len() {
                candidates.push((words[i + 1].word.clone() + &words[i + 2].word, words[i + 2].end, self.allowed_edits() - 1));
            }
            for (name, end, allowed) in candidates {
                let d = self.distance(&name);
                closest = Some(closest.map_or(d, |c| c.min(d)));
                if let (Some(d), true) = (self.name_match(&name, allowed), at_start) {
                    let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: Some(d) };
                }
            }
        }
        Scan { rest: None, distance: closest }
    }

    fn distance(&self, word: &str) -> usize {
        self.names.iter().map(|n| edits(word, n)).min().unwrap_or(usize::MAX)
    }
}

/// What follows the first n words of the text: the wake phrase as first heard, once a later reading of it no longer
/// matches ("Hey Jervis" revised to "Hey Jer vis"), so it still isn't sent as part of the request.
pub fn dropping(n: usize, text: &str) -> String {
    if n == 0 {
        return text.to_string();
    }
    let words = tokens(text);
    match words.get(n) {
        Some(w) => text[w.start..].trim().to_string(),
        None => String::new(),
    }
}

pub fn tokens(text: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let push = |s: usize, e: usize, out: &mut Vec<Token>| {
        let w: String = text[s..e].to_lowercase().chars().filter(|&c| c != '\'' && c != '\u{2019}').collect();
        if !w.is_empty() {
            out.push(Token { word: w, start: s, end: e });
        }
    };
    for (i, c) in text.char_indices() {
        let in_word = c.is_alphanumeric() || ((c == '\'' || c == '\u{2019}') && start.is_some());
        if in_word {
            start.get_or_insert(i);
        } else if let Some(s) = start.take() {
            push(s, i, &mut out);
        }
    }
    if let Some(s) = start {
        push(s, text.len(), &mut out);
    }
    out
}

fn edits(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() || b.is_empty() {
        return a.len().max(b.len());
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = prev.clone();
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases from `voice --test-wake` (voice/main.swift).
    fn check(w: &WakeWord, text: &str, want: Option<&str>) {
        assert_eq!(w.match_rest(text).as_deref(), want, "{text:?}");
    }

    #[test]
    fn the_phrase_and_its_near_misses() {
        let w = WakeWord::default();
        for (text, want) in [
            ("Hey Alfred", Some("")),
            ("Hey Alfred, open Safari.", Some("open Safari.")),
            ("hey alfred open safari", Some("open safari")),
            ("Hey, Alfred.", Some("")),
            ("Hi Alfred what time is it?", Some("what time is it?")),
            ("Hey Alfrid, open Notes", Some("open Notes")),
            ("Hey Alfred's, open Notes", Some("open Notes")),
            ("Hey Alfre", Some("")),
            ("Hey Al fred, hello", Some("hello")),
            ("Hey Alf", None),
            ("That's it. Hey Alfred, open Mail", Some("open Mail")),
            ("HEY ALFRED! What's on today?", Some("What's on today?")),
            ("Hey Alfred\u{2019} open notes", Some("open notes")),
            ("Hey Elford", None),
            ("Hey Offred", None),
            ("Hey Harvey", None),
            ("Hey alf is ready", None),
            ("Alfred is great", None),
            ("I told him hey Alfred", None),
            ("Um hey Alfred, open Mail", Some("open Mail")),
            ("Okay, hi Alfred", Some("")),
            ("The hey Alfrid what time is it", Some("what time is it")),
            ("So I said hey Alfred", None),
            ("Hey there", None),
            ("Hey", None),
            ("Hey. Alfred", None),
            ("", None),
        ] {
            check(&w, text, want);
        }
    }

    #[test]
    fn dropping_takes_the_first_words_off() {
        assert_eq!(dropping(2, "Hey Jervis, what time is it?"), "what time is it?");
        assert_eq!(dropping(2, "Hey Jervis"), "");
        assert_eq!(dropping(3, "Um hey Jervis open Mail"), "open Mail");
        assert_eq!(dropping(0, "open Mail"), "open Mail");
    }

    #[test]
    fn a_name_of_the_users_own() {
        let mut w = WakeWord::default();
        assert!(!w.set_name(Some("Bob")));
        assert!(!w.set_name(Some("a really very long name for this")));
        assert!(w.set_name(Some("Friday")));
        assert_eq!(w.custom(), Some("Friday"));
        for (text, want) in [
            ("Hey Friday", Some("")),
            ("Hey Friday, open Safari.", Some("open Safari.")),
            ("hi friday what time is it", Some("what time is it")),
            ("Hey Fryday, open Notes", Some("open Notes")),
            ("Hey Fri day, hello", Some("hello")),
            ("Hey Monday", None),
            ("Hey Alfred", None),
            ("Friday is great", None),
            ("I told him hey Friday", None),
        ] {
            check(&w, text, want);
        }
        assert!(w.set_name(Some("Nova")));
        check(&w, "Hey Nova, play music", Some("play music"));
        check(&w, "Hey Nora", None);
        assert!(w.set_name(Some("Alfred")), "the default's own name");
        assert_eq!(w.custom(), None);
        assert!(w.set_name(Some("")));
        assert_eq!(w.custom(), None);
        check(&w, "Hey Alfred, open Mail", Some("open Mail"));
        check(&w, "Hey Friday", None);
        assert!(w.set_name(None));
    }

    #[test]
    fn sensitivity() {
        let mut w = WakeWord::default();
        // Normal: the strict rules above.
        for t in ["A Alfred", "Okay Alfred", "Alfred, open Mail", "Hey Elford", "Hey Alvrid"] {
            check(&w, t, None);
        }
        // High: more greetings, one more edit, the phrase a little later.
        w.set_level(1);
        check(&w, "A Alfred, open Mail", Some("open Mail"));
        check(&w, "Okay Alfred", Some(""));
        check(&w, "Hey Alvrid", Some(""));
        check(&w, "um so like hey Alfred", Some(""));
        check(&w, "Alfred, open Mail", None);
        check(&w, "Hey Elford", None);
        // Max: the name alone at the start, the usual mishearings, the phrase anywhere.
        w.set_level(9);
        assert_eq!(w.level(), 2);
        check(&w, "Alfred, open Mail", Some("open Mail"));
        check(&w, "Um Alfred what time is it", Some("what time is it"));
        check(&w, "Hey Elford, open Mail", Some("open Mail"));
        check(&w, "Alfie, what's up", Some("what's up"));
        check(&w, "So I said hey Alfred", Some(""));
        check(&w, "Hey Alfred", Some(""));
        // Still not just anything.
        check(&w, "Hey there", None);
        check(&w, "Open the mail app", None);
        check(&w, "I like Harvard", None);
        // A name of their own keeps the level, and gets no soundalikes of Alfred.
        assert!(w.set_name(Some("Friday")));
        check(&w, "Friday, lights", Some("lights"));
        check(&w, "Elford, lights", None);
        assert!(w.set_name(None));
        assert_eq!(w.level(), 2, "the level stays when the name changes");
    }
}
