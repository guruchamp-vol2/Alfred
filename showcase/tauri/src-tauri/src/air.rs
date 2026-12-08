//! The air mouse (the overlay's air.js): a hand in front of the camera moves the real pointer and clicks. The page
//! gives a spot in its own CSS px; this turns it into a screen position on the overlay's monitor and moves the
//! pointer there. Windows only for now (SetCursorPos and mouse_event; Windows marks the clicks as injected, so the
//! hands helper never takes them for the user's own). Elsewhere it says "not here", and the page goes back to drawing.
//! Also a fixed list of keys (media, volume, scrolling, desktops, lock) for gesture shortcuts, the away watch and the
//! phone link, and the air keyboard's one key at a time (air_type: a letter, digit or sign, space, backspace, enter).

use tauri::WebviewWindow;

/// What the page may ask for besides a move: a press, a release, a click, or a right click.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Button {
    Down,
    Up,
    Click,
    Right,
}

pub fn parse_button(b: Option<&str>) -> Result<Option<Button>, String> {
    match b {
        None => Ok(None),
        Some("down") => Ok(Some(Button::Down)),
        Some("up") => Ok(Some(Button::Up)),
        Some("click") => Ok(Some(Button::Click)),
        Some("right") => Ok(Some(Button::Right)),
        Some(other) => Err(format!("unknown button {other:?}")),
    }
}

/// A spot in the page (CSS px) to a pixel on the screen, kept inside the overlay.
pub fn to_screen(x: f64, y: f64, origin: (i32, i32), size: (u32, u32), scale: f64) -> (i32, i32) {
    let cx = if x.is_finite() { x } else { 0.0 };
    let cy = if y.is_finite() { y } else { 0.0 };
    let px = (cx * scale).round().clamp(0.0, size.0.saturating_sub(1) as f64) as i32;
    let py = (cy * scale).round().clamp(0.0, size.1.saturating_sub(1) as f64) as i32;
    (origin.0 + px, origin.1 + py)
}

#[tauri::command]
pub fn air_mouse(window: WebviewWindow, x: f64, y: f64, button: Option<String>) -> Result<(), String> {
    let button = parse_button(button.as_deref())?;
    #[cfg(target_os = "windows")]
    {
        let pos = window.inner_position().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let (sx, sy) = to_screen(x, y, (pos.x, pos.y), (size.width, size.height), scale);
        win_mouse::act(sx, sy, button)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, x, y, button);
        Err("the air mouse is not here yet".into())
    }
}

/// The few keys gestures, the away watch and the phone link may press: media keys, switching desktops, and locking the
/// computer. A fixed list: nothing else can be typed this way.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Key {
    PlayPause,
    Next,
    Prev,
    Stop,
    DesktopLeft,
    DesktopRight,
    Lock,
    VolumeUp,
    VolumeDown,
    Mute,
    ScrollUp,
    ScrollDown,
    // Windows themselves (hand tracking's Windows mode): Win+arrows, Win+Shift+arrows, and Alt+Tab in parts.
    SnapLeft,
    SnapRight,
    Maximize,
    Minimize,
    MonitorLeft,
    MonitorRight,
    AltDown,
    AltUp,
    Tab,
    ShiftTab,
    TaskView,
    // Win+Alt+R: Windows' Game Bar starts or stops recording the window in front (the screen recorder).
    Record,
    // A shortcut from the phone, "chord:ctrl+shift+t": up to four virtual keys, held in order, let go in reverse.
    Chord([u8; 4], u8),
}

/// One key's name in a chord → its Windows virtual-key code.
fn vk_of(name: &str) -> Option<u8> {
    Some(match name {
        "ctrl" => 0x11,
        "alt" => 0x12,
        "shift" => 0x10,
        "win" => 0x5B,
        "enter" => 0x0D,
        "tab" => 0x09,
        "esc" => 0x1B,
        "backspace" => 0x08,
        "delete" => 0x2E,
        "insert" => 0x2D,
        "space" => 0x20,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "end" => 0x23,
        "home" => 0x24,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        _ => {
            let b = name.as_bytes();
            match b {
                [c @ b'a'..=b'z'] => c - b'a' + 0x41,
                [c @ b'0'..=b'9'] => c - b'0' + 0x30,
                [b'f', rest @ ..] if !rest.is_empty() && rest.len() <= 2 => {
                    let n: u8 = std::str::from_utf8(rest).ok()?.parse().ok()?;
                    if (1..=12).contains(&n) {
                        0x70 + n - 1
                    } else {
                        return None;
                    }
                }
                _ => return None,
            }
        }
    })
}

/// "ctrl+shift+t" → the chord, or why not.
fn parse_chord(spec: &str) -> Result<Key, String> {
    let mut keys = [0u8; 4];
    let mut n = 0usize;
    for name in spec.split('+') {
        let vk = vk_of(name).ok_or_else(|| format!("unknown key {name:?}"))?;
        if n == 4 || keys[..n].contains(&vk) {
            return Err(format!("not a shortcut: {spec:?}"));
        }
        keys[n] = vk;
        n += 1;
    }
    Ok(Key::Chord(keys, n as u8))
}

pub fn parse_key(k: &str) -> Result<Key, String> {
    Ok(match k {
        "playpause" => Key::PlayPause,
        "next" => Key::Next,
        "prev" => Key::Prev,
        "stop" => Key::Stop,
        "desktop_left" => Key::DesktopLeft,
        "desktop_right" => Key::DesktopRight,
        "lock" => Key::Lock,
        "volume_up" => Key::VolumeUp,
        "volume_down" => Key::VolumeDown,
        "mute" => Key::Mute,
        "scroll_up" => Key::ScrollUp,
        "scroll_down" => Key::ScrollDown,
        "snap_left" => Key::SnapLeft,
        "snap_right" => Key::SnapRight,
        "maximize" => Key::Maximize,
        "minimize" => Key::Minimize,
        "monitor_left" => Key::MonitorLeft,
        "monitor_right" => Key::MonitorRight,
        "alt_down" => Key::AltDown,
        "alt_up" => Key::AltUp,
        "tab" => Key::Tab,
        "shift_tab" => Key::ShiftTab,
        "task_view" => Key::TaskView,
        "record" => Key::Record,
        other if other.starts_with("chord:") => return parse_chord(&other[6..]),
        other => return Err(format!("unknown key {other:?}")),
    })
}

/// Presses one of those keys (Windows only for now).
pub fn press(k: &str) -> Result<(), String> {
    let key = parse_key(k)?;
    #[cfg(target_os = "windows")]
    {
        win::press(key)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = key;
        Err("that key is not here yet".into())
    }
}

#[tauri::command]
pub fn air_key(key: String) -> Result<(), String> {
    press(&key)
}

/// One press of the air keyboard: a single printable character, or one of the named keys.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Typed {
    Char(char),
    Backspace,
    Enter,
    Tab,
}

pub fn parse_typed(t: &str) -> Result<Typed, String> {
    match t {
        "backspace" => return Ok(Typed::Backspace),
        "enter" => return Ok(Typed::Enter),
        "tab" => return Ok(Typed::Tab),
        "space" => return Ok(Typed::Char(' ')),
        _ => {}
    }
    let mut it = t.chars();
    match (it.next(), it.next()) {
        (Some(c), None) if !c.is_control() => Ok(Typed::Char(c)),
        _ => Err(format!("one key at a time, not {t:?}")),
    }
}

/// The air keyboard: types one key into whatever has the keyboard focus, as a real key press would.
#[tauri::command]
pub fn air_type(key: String) -> Result<(), String> {
    let typed = parse_typed(&key)?;
    #[cfg(target_os = "windows")]
    {
        win::typed(typed)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = typed;
        Err("the air keyboard is not here yet".into())
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::{Key, Typed};

    #[link(name = "user32")]
    extern "system" {
        fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
        fn LockWorkStation() -> i32;
        fn mouse_event(flags: u32, dx: u32, dy: u32, data: u32, extra: usize);
        fn SendInput(n: u32, inputs: *const Input, size: i32) -> u32;
    }
    const KEYUP: u32 = 0x0002;
    const EXTENDED: u32 = 0x0001;
    const WHEEL: u32 = 0x0800;
    const UNICODE: u32 = 0x0004;

    // INPUT with its KEYBDINPUT, padded to the size of the union's biggest member (MOUSEINPUT) on 64-bit Windows.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct KeybdInput {
        vk: u16,
        scan: u16,
        flags: u32,
        time: u32,
        extra: usize,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Input {
        kind: u32,
        ki: KeybdInput,
        pad: [u8; 8],
    }

    pub fn typed(t: Typed) -> Result<(), String> {
        let tap = |vk: u8| unsafe {
            keybd_event(vk, 0, 0, 0);
            keybd_event(vk, 0, KEYUP, 0);
        };
        match t {
            Typed::Backspace => tap(0x08),
            Typed::Enter => tap(0x0D),
            Typed::Tab => tap(0x09),
            Typed::Char(c) => {
                let mut units = [0u16; 2];
                let mut inputs = Vec::new();
                for &u in c.encode_utf16(&mut units).iter() {
                    for flags in [UNICODE, UNICODE | KEYUP] {
                        inputs.push(Input { kind: 1, ki: KeybdInput { vk: 0, scan: u, flags, time: 0, extra: 0 }, pad: [0; 8] });
                    }
                }
                let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<Input>() as i32) };
                if sent as usize != inputs.len() {
                    return Err("Windows didn't take the key".into());
                }
            }
        }
        Ok(())
    }

    pub fn press(key: Key) -> Result<(), String> {
        // Arrows, the Windows key and media keys are "extended" keys; Alt, Shift and Tab aren't (an extended Alt is
        // the right one, AltGr on some layouts).
        let flag = |k: u8| if matches!(k, 0x21..=0x28 | 0x2D | 0x2E | 0x5B | 0xAD..=0xB3) { EXTENDED } else { 0 };
        let tap = |keys: &[u8]| {
            for &k in keys {
                unsafe { keybd_event(k, 0, flag(k), 0) };
            }
            for &k in keys.iter().rev() {
                unsafe { keybd_event(k, 0, flag(k) | KEYUP, 0) };
            }
        };
        match key {
            Key::PlayPause => tap(&[0xB3]),
            Key::Next => tap(&[0xB0]),
            Key::Prev => tap(&[0xB1]),
            Key::Stop => tap(&[0xB2]),
            // Ctrl+Win+Left/Right: Windows' own shortcut for the desktop beside this one.
            Key::DesktopLeft => tap(&[0x11, 0x5B, 0x25]),
            Key::DesktopRight => tap(&[0x11, 0x5B, 0x27]),
            Key::Lock => {
                if unsafe { LockWorkStation() } == 0 {
                    return Err("couldn't lock the computer".into());
                }
            }
            Key::VolumeUp => tap(&[0xAF]),
            Key::VolumeDown => tap(&[0xAE]),
            Key::Mute => tap(&[0xAD]),
            // One notch of the wheel (120), where the pointer is.
            Key::ScrollUp => unsafe { mouse_event(WHEEL, 0, 0, 120, 0) },
            Key::ScrollDown => unsafe { mouse_event(WHEEL, 0, 0, (-120i32) as u32, 0) },
            Key::SnapLeft => tap(&[0x5B, 0x25]),
            Key::SnapRight => tap(&[0x5B, 0x27]),
            Key::Maximize => tap(&[0x5B, 0x26]),
            Key::Minimize => tap(&[0x5B, 0x28]),
            Key::MonitorLeft => tap(&[0x5B, 0x10, 0x25]),
            Key::MonitorRight => tap(&[0x5B, 0x10, 0x27]),
            // Alt held while Tab steps through the windows; let go to pick (the app switcher).
            Key::AltDown => unsafe { keybd_event(0x12, 0, 0, 0) },
            Key::AltUp => unsafe { keybd_event(0x12, 0, KEYUP, 0) },
            Key::Tab => tap(&[0x09]),
            Key::ShiftTab => tap(&[0x10, 0x09]),
            Key::TaskView => tap(&[0x5B, 0x09]),
            Key::Record => tap(&[0x5B, 0x12, 0x52]),
            Key::Chord(keys, n) => tap(&keys[..n as usize]),
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod win_mouse {
    use super::Button;

    #[link(name = "user32")]
    extern "system" {
        fn SetCursorPos(x: i32, y: i32) -> i32;
        fn mouse_event(flags: u32, dx: u32, dy: u32, data: u32, extra: usize);
    }
    const LEFTDOWN: u32 = 0x0002;
    const LEFTUP: u32 = 0x0004;
    const RIGHTDOWN: u32 = 0x0008;
    const RIGHTUP: u32 = 0x0010;

    pub fn act(x: i32, y: i32, button: Option<Button>) -> Result<(), String> {
        if unsafe { SetCursorPos(x, y) } == 0 {
            return Err("couldn't move the pointer".into());
        }
        let flags: &[u32] = match button {
            None => &[],
            Some(Button::Down) => &[LEFTDOWN],
            Some(Button::Up) => &[LEFTUP],
            Some(Button::Click) => &[LEFTDOWN, LEFTUP],
            Some(Button::Right) => &[RIGHTDOWN, RIGHTUP],
        };
        for f in flags {
            unsafe { mouse_event(*f, 0, 0, 0, 0) };
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buttons() {
        assert_eq!(parse_button(None), Ok(None));
        assert_eq!(parse_button(Some("click")), Ok(Some(Button::Click)));
        assert_eq!(parse_button(Some("right")), Ok(Some(Button::Right)));
        assert!(parse_button(Some("middle")).is_err());
        assert!(parse_button(Some("")).is_err());
    }

    #[test]
    fn keys_are_a_fixed_list() {
        assert_eq!(parse_key("playpause"), Ok(Key::PlayPause));
        assert_eq!(parse_key("desktop_right"), Ok(Key::DesktopRight));
        assert_eq!(parse_key("lock"), Ok(Key::Lock));
        assert_eq!(parse_key("chord:ctrl+c"), Ok(Key::Chord([0x11, 0x43, 0, 0], 2)));
        assert_eq!(parse_key("chord:ctrl+shift+t"), Ok(Key::Chord([0x11, 0x10, 0x54, 0], 3)));
        assert_eq!(parse_key("chord:enter"), Ok(Key::Chord([0x0D, 0, 0, 0], 1)));
        assert_eq!(parse_key("chord:alt+f4"), Ok(Key::Chord([0x12, 0x73, 0, 0], 2)));
        assert_eq!(parse_key("chord:pagedown"), Ok(Key::Chord([0x22, 0, 0, 0], 1)));
        assert_eq!(parse_key("chord:7"), Ok(Key::Chord([0x37, 0, 0, 0], 1)));
        for bad in ["chord:", "chord:ctrl+ctrl", "chord:f13", "chord:ctrl+alt+shift+win+a", "chord:hello", "chord:ctrl+"] {
            assert!(parse_key(bad).is_err(), "{bad}");
        }
        assert_eq!(parse_key("volume_up"), Ok(Key::VolumeUp));
        assert_eq!(parse_key("scroll_down"), Ok(Key::ScrollDown));
        assert_eq!(parse_key("snap_left"), Ok(Key::SnapLeft));
        assert_eq!(parse_key("monitor_right"), Ok(Key::MonitorRight));
        assert_eq!(parse_key("alt_down"), Ok(Key::AltDown));
        assert_eq!(parse_key("task_view"), Ok(Key::TaskView));
        assert_eq!(parse_key("record"), Ok(Key::Record));
        assert!(parse_key("alt_f4").is_err(), "closing windows isn't a key here");
        for bad in ["", "a", "alt+f4", "enter", "PLAYPAUSE", "volume"] {
            assert!(parse_key(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_air_keyboard_types_one_key() {
        assert_eq!(parse_typed("a"), Ok(Typed::Char('a')));
        assert_eq!(parse_typed("Q"), Ok(Typed::Char('Q')));
        assert_eq!(parse_typed("é"), Ok(Typed::Char('é')));
        assert_eq!(parse_typed("space"), Ok(Typed::Char(' ')));
        assert_eq!(parse_typed("backspace"), Ok(Typed::Backspace));
        assert_eq!(parse_typed("enter"), Ok(Typed::Enter));
        for bad in ["", "ab", "hello", "alt+f4"] {
            assert!(parse_typed(bad).is_err(), "{bad:?}");
        }
        for c in [7u8, 10, 13, 27] {
            assert!(parse_typed(&char::from(c).to_string()).is_err(), "control {c}");
        }
    }

    #[test]
    fn spots_stay_on_the_overlay() {
        // 150% scale, overlay on a second monitor at (1920, 0), 2560x1440 px.
        assert_eq!(to_screen(100.0, 50.0, (1920, 0), (2560, 1440), 1.5), (2070, 75));
        assert_eq!(to_screen(-40.0, 99999.0, (1920, 0), (2560, 1440), 1.5), (1920, 1439));
        assert_eq!(to_screen(f64::NAN, f64::INFINITY, (0, 0), (100, 100), 1.0), (0, 0));
    }
}
