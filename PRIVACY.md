# Privacy

Effective date: 10 November 2026

Alfred is an open-source desktop app, a modified version of Roamies by Ken Kai. This page says, in plain words, what
data Alfred handles and where it goes.

## The short version

- The developer runs no servers and collects nothing from you.
- There is no analytics or telemetry.
- Data leaves your computer only to services you choose to use, listed below.

## What leaves your computer, and where it goes

**The AI provider you sign in to** (Anthropic via Claude Code, OpenAI/ChatGPT, or a provider you add with an API
key) receives:

- your messages and the conversation so far
- a "live state" block: the date and time, your time zone, the name or title of the app and window in front,
  and the facts and commitments Alfred has saved in memory
- screenshots or window text, when Alfred looks at your screen to answer
- a camera photo, when the camera is on and you ask Alfred to look (find something, say what you hold up, or read
  or save what's written on it: look_through_camera)

**Fish Audio** or **Google** (Gemini), whichever you pick as the voice, receives the text of each reply to speak it, only if spoken replies are on. It uses your own key for that service (for Gemini, the Gemini key you added for the AI is used unless you save a separate one for the voice).

**Discord** or **Telegram**, whichever you pick for the Phone link (off by default), carries the messages between
your phone and your own bot: what you send it and the answers Alfred sends back. Alfred connects out to their servers
to get them; it opens no port on your computer.

**GitHub** is used to download a skill when you ask Alfred to install one
(the link you gave, or the page it found for it).

**Hugging Face** is used once, on Windows and Linux, to download the speech model.

**Wikipedia** is used to fetch photos for photo cards, and websites' `favicon.ico` is fetched for source cards.

**Websites** that you or the agent open or fetch (for example with its `web_fetch` tool) receive the usual
request a browser would send.

**Search engines**: when the agent searches the web (its `web_search` tool) on a model from Anthropic, Anthropic
runs the search. On other providers, or when that search fails, the search words go to DuckDuckGo and, if it
doesn't answer, to Brave, Bing or Google.

**Connected apps and services (MCP servers)**: only the ones you ask Alfred to connect, and only after you say yes.
When the agent uses one, it receives what that call needs (for example the text of an issue to create, or the
words to search for), plus any key you gave it. A remote server is run by that service; one that runs on your
computer can reach the internet like any program. Alfred itself never sends your conversation, memory or files
to them on its own.

Each provider's own privacy policy applies to what is sent to it.

## Speech, microphone and screen

- **macOS:** speech is turned into text on your Mac by Apple's on-device recognizer. On Macs where on-device
  recognition isn't available, Apple's recognizer may use Apple's servers, under Apple's terms.
- **Windows and Linux:** speech is turned into text on your computer (Parakeet).
- The microphone is used only while you hold the talk keys (or, on Linux with Wayland, from your talk shortcut
  until you press it again or pause).
- **Wake word (macOS, off by default):** when you turn it on, the microphone stays open so Alfred can hear
  "Hey Alfred", and macOS shows its microphone dot the whole time. That audio is turned into text only on your Mac
  (it never starts on a Mac that would need Apple's servers). Nothing is kept or sent anywhere until you say the phrase;
  the log notes only when it heard speech and how close that came to the phrase, never what was said.
- **Memory sync (off by default):** if you choose a sync folder, Alfred writes your reminders, commitments and
  remembered facts to `Alfred Sync/<random id>.json` in it, so your other computer can read them. Everything in that
  folder is encrypted (AES-256-GCM) with a key made from a passphrase you type on each computer; the key is kept in
  your Keychain (macOS), with DPAPI (Windows) or in your keyring (Linux), and the passphrase itself isn't stored. Your
  sync service sees only encrypted files and random file names. Conversations, sign-ins and keys are never written
  there. Stop syncing in the panel to remove the key from this computer; the folder copy stays until you delete it.
- The screen is captured only when Alfred answers something about your screen, or when you mark an area. On Linux
  with Wayland it's taken through your desktop's screenshot portal; the copy the portal saves is deleted right away.
- **Camera (off by default):** with Use the Camera on (General page), Alfred takes one photo only when you ask it to
  look (find something, say what you hold up, read or save what's written on it). The camera opens for about a
  second and closes again. The photo goes to the AI service you picked and may show on a card on your screen. It's
  saved to disk only when you ask Alfred to keep it in your notes, through the same file permissions as any file.
- **Remember where things are (off by default, needs the camera):** when Alfred finds a thing, it keeps one line of
  words about where ("keys: by the mug"), never the picture, in `Data/sightings.json` for 30 days. Turning it off
  deletes them all.
- **See "this" (on by default; Abilities › Routines › Smarter):** when you say something like "what's wrong with this?" or
  "summarise this page", Alfred takes a screenshot of the window in front and sends it with your request to the AI
  service, the same as when you ask it to look. It isn't saved. Turn it off and Alfred only looks when asked.
- **Dance to music (off by default, Windows):** the voice helper listens to your speakers' output and works out
  only the beat (when the low notes get suddenly louder); the sound is never kept or sent anywhere.
- **Live captions (off by default, Windows):** the voice helper listens to your speakers' output and the speech
  model turns it into text on your computer; the captions show on screen and are never kept or sent.
- **Text on screen, reading aloud, the QR code and passwords** all work on your computer (Windows' own text
  recognition reads the screen). Text you ask about goes to the AI service as part of your request. A password Alfred
  makes is put on your clipboard only: it isn't shown to the AI service, logged or kept in clipboard history.
- **Information from outside services, only when used:** sports scores from ESPN's public scoreboards (the league),
  rain alerts from Open-Meteo (your city's name once, then its coordinates every 15 minutes while alerts are on), and
  the Wi-Fi doctor's speed test from Cloudflare. None of them gets anything about you beyond the request itself.
- **Calendar and email (off until you add them):** the calendar's private link and the email app password are kept
  with your other keys, never in a settings file. The calendar is downloaded from that link (at most every 10
  minutes) and read on your computer. Mail is read straight from your mail server (opened read-only; nothing is
  marked read) only when you ask, and what Alfred reads goes to the AI service to answer you, as any request does.
  The one change it can make is saving a draft in your Drafts folder; it never sends email.
- **Is my computer slow?** reads process names, processor and memory use, disk space, startup app counts and the
  battery report on your computer; the findings go to the AI service only to explain them to you.
- **Daily recap (off by default):** at the time you pick, Alfred sums up your day from what you asked it today,
  your list and screen time (if on), and sends that summary to your paired phone chat too.
- **Hand tracking (off by default, needs the camera):** while it runs, the camera stays on (its light too) and each
  frame is read on your computer by Google's MediaPipe, inside Alfred. No frame is saved or sent anywhere, and the
  AI service sees only what you draw if you ask Alfred about it (as shapes and positions). The hand model (8 MB) is
  downloaded once from Google's storage (`storage.googleapis.com`), checked against a fixed fingerprint, and kept in
  Alfred's web cache. MediaPipe also tries to send usage counts to Google; Alfred blocks that. It stops when you hold
  up both open hands, ask, or show no hand for two minutes. A drawing is saved to disk only when you ask, as a new
  picture in `Pictures/Alfred drawings`, or in your notes' `Drawings` folder if you ask (never the camera's picture).
  Two things do send a picture to the AI service, and only when you use them: **air writing** sends a picture of the
  words you wrote in the air (white lines on black, never the camera's picture) so they can be read and typed, and
  **"what's this?" while pointing** sends one camera picture with your fingertip marked. Whiteboard pages are saved
  only when you ask, as a PDF in `Documents/Alfred whiteboards`, and 3D shapes as a `.obj` file in
  `Documents/Alfred 3D`. Your hand settings (your reach and pinch, as a few numbers, never a picture) are kept in
  `settings.json`. **Wake with a palm** (off by default) keeps the camera on while hand tracking is otherwise off,
  checking a few frames a second for an open palm, on your computer only; the camera light stays on meanwhile.
- **Watch while I work (off by default, needs the camera):** a small camera picture is read twice a second on your
  computer by MediaPipe's face detector, only to tell whether you're there and how you sit. No picture is saved or
  sent, and no AI service sees it. The face model (230 KB) is downloaded once from Google's storage and checked like
  the hand model. To pause and resume your music, Alfred asks Windows' media controls; it never reads what's playing.
- **Phone link (off by default):** you make your own Discord or Telegram bot and pair one direct-message chat with a
  one-time code. Its token
  is kept in your Keychain (macOS), with DPAPI (Windows) or in your keyring (Linux). Messages from any other chat
  are ignored. Each message from your phone runs as a background agent (no screen); anything it needs a yes for
  waits for you at the computer. Remove the bot in the panel to delete the token. Files you send from the phone are
  saved in `Downloads/Alfred inbox` and never opened or run. Files go from the computer to the phone only when you
  ask (`send <file>`, "send it to my phone", or with an agent's answer), only to the paired chat, and never files
  with keys or passwords. `files <words>` sends the names, sizes and folders of matching files (from your usual folders, never secret or
  system ones) to the chat, and a file only when you pick it. `screenshot`, `live` (a picture every few seconds, for up to three minutes) and `tap` (a picture
  with a grid) send pictures of your screen to the chat, through Discord's or Telegram's servers. Voice messages are written out on your computer by the speech model; the sound file stays in
  `Downloads/Alfred inbox`. `clip` sends your clipboard's text to the chat only when you ask.
- **Full control from the phone (off by default, needs a PIN):** agents from your phone may then see the screen and use
  apps, and their questions go to your phone. Your PIN is kept only as a salted hash in your Keychain, DPAPI or
  keyring, never in settings or logs. Three wrong PINs turn full control off.

## What's stored on your computer

Everything lives in one **Alfred** folder in your home folder (`~/Alfred`, on Windows `%USERPROFILE%\Alfred`)
and stays on your computer:

| File or folder           | What's in it                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `Data/settings.json`     | your settings                                                                       |
| `Data/memory.json`       | facts Alfred learned and your commitments                                          |
| `Data/sessions/`         | conversations (the newest 60 are kept)                                              |
| `Data/logs/`             | activity logs: tool names, timings, errors and short snippets of tool results (such as a line of window or page text); text you type into apps or files is reduced to its length; kept 7 days. The app's own logs (`sidekick.log`, `sidekick-voice.log`, `sidekick-guide.log`) are here too |
| `Data/usage.jsonl`       | token counts and timings only, never content                                       |
| `Data/jobs.json`         | your scheduled jobs (never synced to another computer)                             |
| `Data/screentime.json`   | screen time, if you turn it on: app names, seconds per day and when each app was first in front that day, kept 30 days |
| `Data/projects.json`     | project memory: each project's name, the words that show its window is open, and the notes you or Alfred keep |
| `Data/triggers.json`     | reminders waiting for a moment ("when I open Chrome"), until they go off           |
| `Data/wordfixes.json`    | words the speech model mishears and what you meant                                 |
| `Data/flashcards.json`   | your flashcard decks and how well you know each card |
| `Data/focus-stats.json`  | minutes focused per day (from focus blocks), kept 120 days |
| `Data/alarms.json`, `habits.json`, `birthdays.json`, `expenses.json` | your alarms, habits and their daily counts, birthdays, and recorded receipts (shop, date, total, category) |
| `Data/pet.json`          | pet mode: food and fun levels and how often it was fed and played with |
| `Data/skin.json`         | your own look: 48×48 brightness numbers made from the picture you picked (the picture itself isn't kept) |
| `Data/voices.json`       | voice prints of the voices you taught Alfred: 38 numbers per sample about how the voice sounds, never the sound itself |
| `Data/mcp.json`          | your connections; their keys and tokens are kept with your other keys, not here   |
| `Data/models/`           | the speech model, on Linux (on Windows it's in `%LOCALAPPDATA%\Alfred\models`)    |
| `Skills/`                | the skills Alfred learned or you installed, one folder each with its `SKILL.md`   |
| `Agents/`                | what background agents made                                                         |

**Meeting notes** record your microphone only while they run (the mic is in use, like a call). The sound is written
out by the speech model on your computer 30 seconds at a time and then dropped; only the words are kept, in a note in
your notes folder or Documents. When you ask for a summary, the transcript goes to the model you picked.

**Clipboard history** (off until you turn it on) is kept in memory only: never written to disk, never sent
anywhere unless you ask Alfred about it, and gone when you turn it off or quit. Text that looks like a password,
key or token is skipped. **Tidy** writes a `Alfred tidy log.json` in the tidied folder so undo knows where each
file came from.

Your AI sign-ins are in `~/.gg/auth.json` (on Windows, `%USERPROFILE%\.gg\auth.json`), shared with GG Coder.

Older versions kept Alfred' data in `~/.gg/sidekick` and `~/.gg/sidekick.json`. The first launch after
updating copies it into `~/Alfred/Data` and leaves the old copy where it was, with a `MOVED.txt` note. You can
delete the old copy once you're happy everything came across.

**Save Diagnostics** (the panel's General page under Help, or the tray icon's menu) writes one `jarvis-diagnostics-….log` file to
your Downloads folder, only when you ask. It holds the logs above, your system and screen details, your microphones and
permission states, and your settings. Keys, tokens, email addresses, names, your home folder and user name are removed
first. Nothing is uploaded: it stays on your computer unless you choose to send it (for example by attaching it to a
GitHub issue).

Your Fish Audio key, your Gemini voice key and the keys for your connections are kept in the macOS Keychain, encrypted with DPAPI on Windows, or in your desktop's keyring
(through the Secret Service) on Linux.

You can see what Alfred remembers on the panel's **Memory** page, and remove it with **Forget** or
**Forget Everything**. Learned skills, connections and scheduled jobs are on the **Abilities** page, under its
**Skills**, **Connections** and **Routines** tabs, each with **Remove**.

## Deleting everything

Follow the [Uninstall](README.md#uninstall) steps in the README.

## Children

Alfred isn't made for children under 13 (or the minimum age in their country), and it doesn't ask about age.
Parents should supervise any use by children.

## Changes

Changes to this notice are made in this file on GitHub, so its history shows what changed and when.

## Questions

[Open an issue](https://github.com/guruchamp-vol2/Alfred/issues).
