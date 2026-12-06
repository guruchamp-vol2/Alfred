//! The air mouse (the overlay's air.js): a hand in front of the camera moves the real pointer and clicks. The page
//! gives a spot in its own CSS px; this turns it into a screen position on the overlay's monitor and moves the
//! pointer there. Windows only for now (SetCursorPos and mouse_event; Windows marks the clicks as injected, so the
//! hands helper never takes them for the user's own). Elsewhere it says "not here", and the page goes back to drawing.
//! Also a fixed list of keys (media, desktops, lock) for gesture shortcuts, the away watch and the phone link.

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

#[cfg(target_os = "windows")]
mod win {
    use super::{Button, Key};

    #[link(name = "user32")]
    extern "system" {
        fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
        fn LockWorkStation() -> i32;
    }
    const KEYUP: u32 = 0x0002;
    const EXTENDED: u32 = 0x0001;

    pub fn press(key: Key) -> Result<(), String> {
        let tap = |keys: &[u8]| {
            for &k in keys {
                unsafe { keybd_event(k, 0, EXTENDED, 0) };
            }
            for &k in keys.iter().rev() {
                unsafe { keybd_event(k, 0, EXTENDED | KEYUP, 0) };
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
        for bad in ["", "a", "alt+f4", "enter", "PLAYPAUSE"] {
            assert!(parse_key(bad).is_err(), "{bad}");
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
