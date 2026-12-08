<div align="center">

<img src="docs/art/jarvis-orb.gif" width="180" alt="ALFRED, a glowing orb of light that ripples as it speaks">

<h1>Alfred V2</h1>

<p><strong>Talk to your computer like Alfred.</strong></p>

<p>It sees your screen and your desk, points, draws, clicks and calls tools, all grounded in your second brain.</p>

<p>
<img alt="Platforms" src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-desktop-1f883d?style=flat-square">
<img alt="Models" src="https://img.shields.io/badge/Gemini%20%C2%B7%20Claude%20%C2%B7%20ChatGPT%20%C2%B7%20local-models-d97757?style=flat-square">
<img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-0969da?style=flat-square">
</p>

<p><a href="#install">Install</a> · <a href="#whats-in-v2">What's in V2</a> · <a href="#build-it-yourself">Build it yourself</a> · <a href="#phone-link">Phone link</a> · <a href="#how-it-works">How it works</a> · <a href="#second-brain">Second brain</a> · <a href="#models">Models</a> · <a href="#safety">Safety</a></p>

</div>

## What's in V2

Alfred V2 combines [Jarvis](https://github.com/EricTechPro/jarvis) 0.2.12 with everything
[Roamies](https://github.com/KenKaiii/Roamies) added after Alfred forked from it (0.1.46 to 0.1.58), and adds a
camera that finds things on your desk.

| From | Features |
| ---- | -------- |
| **New in V2** | **Find lost things:** "Where are my keys?" Alfred takes one photo through your camera, says where they are ("by the mug, left of the laptop") and shows the photo with the spot labelled. Also: "what is this?" for something you hold up, reading letters and receipts out, saving a whiteboard into your notes, remembering where it last saw things, and a **phone link** over Discord or Telegram |
| Alfred | Second brain (your notes folder is its memory), Gemini Live speech to speech, the highlight key (hold and circle), Codex subagents, the loop guard, filling forms and docs from your notes |
| Roamies | Live conversation ("let's talk", hands free), rating replies (Good / Wrong) that teach it, pin it in one place, your own Fish voice, cheaper long Fish replies, a volume slider, tokens on Home, background agents that use your connections, hands on Linux (Hyprland), much faster web search, tray menu and Windows fixes |

## Install

You don't need to read or build any code to use Alfred. Pick your system:

### Windows 10 or 11

1. Open the [latest release](https://github.com/guruchamp-vol2/Alfred/releases/latest) and download
   **`Alfred-windows-x64-setup.exe`**.
2. Run it. Windows may say "Windows protected your PC" because the installer isn't signed with a paid
   certificate: click **More info**, then **Run anyway**.
3. Alfred installs for your user only (no admin prompt) and opens by itself.

Or paste this into PowerShell, which does the same three steps:

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/guruchamp-vol2/Alfred/main/get.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
```

### macOS (Apple silicon or Intel)

1. From the [latest release](https://github.com/guruchamp-vol2/Alfred/releases/latest), download
   **`Alfred-macos-arm64.dmg`** (M1 or newer) or **`Alfred-macos-x64.dmg`** (Intel).
2. Open it and drag Alfred into Applications.
3. Open Alfred from Applications. If macOS says it can't check the developer, right-click Alfred, pick **Open**, then
   **Open** again.

Or in Terminal: `curl -fsSL https://raw.githubusercontent.com/guruchamp-vol2/Alfred/main/get.sh | bash`

### Linux (beta)

Download **`Alfred-linux-x64.AppImage`**, `.deb` or `.rpm` from the
[latest release](https://github.com/guruchamp-vol2/Alfred/releases/latest), or run the same `get.sh` line as on macOS.
AppImages need FUSE 2 (`libfuse2`). Hand control works on Hyprland only; see [Linux (Hyprland)](#linux-hyprland).

### The first time it opens

A short setup guide walks you through it:

1. **Pick a look and size** for Alfred on your screen.
2. **Give it a brain:** choose an AI. Gemini works with a free key from
   [Google AI Studio](https://aistudio.google.com/apikey); Claude and ChatGPT use your subscription; Ollama or LM
   Studio run a model on your own computer.
3. **Choose how it replies** (voice or text) and whether it listens for "Hey Alfred".
4. **Allow what it asks for** when your system prompts: the microphone, and on macOS screen recording and
   accessibility, so it can see your screen and click for you.

Then hold **Ctrl + Alt** and talk, or say "Hey Alfred". Right-click the tray icon (Windows, Linux) or the menu bar icon
(macOS) for the panel and settings. To remove Alfred, uninstall it like any other app; your notes and settings stay
in the `Alfred` folder in your home folder until you delete it.

## Build it yourself

Only needed if you want to change the code. Every step below is a command you paste in a terminal.

1. **Install the tools** (once):
   - [Git](https://git-scm.com/downloads) (on Windows it includes **Git Bash**, which you use for every step below)
   - [Node.js 22 or newer](https://nodejs.org/)
   - [Rust](https://rustup.rs/)
   - Your system's [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/): on Windows the Visual Studio
     Build Tools with "Desktop development with C++"; on macOS the Xcode Command Line Tools
     (`xcode-select --install`)
   - The Tauri command: `cargo install tauri-cli --version "^2" --locked`
2. **Get the code:**

   ```bash
   git clone https://github.com/guruchamp-vol2/Alfred.git
   cd Alfred/showcase/tauri
   ```

3. **Install and test the agent part:**

   ```bash
   (cd sidecar && npm ci && npm test)
   ```

4. **Build:**

   ```bash
   ./build.sh            # an installer for this system
   ./build.sh dev        # or: a quick debug build to try changes
   ```

5. **Find the result** in `showcase/tauri/src-tauri/target/release/bundle/`: `nsis/` holds the Windows installer,
   `dmg/` or `macos/` the Mac app, `appimage/`, `deb/` and `rpm/` the Linux ones. Run it like a downloaded one.

The first build takes a while (Rust compiles everything once). Your own build has no in-app updates: those are
signed with the project's private key. For how the pieces fit together, read [AGENTS.md](AGENTS.md); to send a
change, [CONTRIBUTING.md](CONTRIBUTING.md).

## How it works

```md
# how-it-works.md

1. Hold ⌃ + ⌥ (Ctrl + Alt) and talk, or say "let's talk"
2. Alfred reads your notes
3. It answers out loud
4. It points, draws or clicks, or looks through the camera
```

<p align="center"><img src="docs/art/jarvis-shows-you-how.gif" width="49%" alt="Alfred rings the button to click"> <img src="docs/art/jarvis-explains.gif" width="49%" alt="Alfred sketches an answer on screen"></p>

## The panel and tray menu

- **Noir butler theme** (the default): everything in black, ivory and brass, and ALFRED drops the odd film-noir line.
  **Classic cyan** is under Appearance → Theme. The colours live in `showcase/jarvis/theme.js`, which turns every teal
  colour noir as it's used (stylesheets, canvas drawing, the LED palette), so new code needs nothing of its own
- **Search settings:** type in the box at the top of the panel's sidebar ("drums", "phone", "recap") and only the
  matching settings show, from every page, each with **Open page**
- **Quick actions** on Home: one click for hand tracking, air drums and piano, practice, a recap of your day, a
  screenshot, a health check and your phone
- **Camera & hands** and **Phone** have pages of their own; the less used hand settings are folded under
  **More hand settings**
- **Tray menu** (right-click Alfred's icon): **Quick** (the same actions) and **Settings** (opens the panel straight on
  a page), as well as Ask, Show and Open Panel

## Find lost things

1. Turn on **Use the camera** on the panel's **Camera & hands** page. Your computer asks for camera access once.
2. Ask "where's my phone?" or "have you seen my keys?"
3. Alfred takes one photo, finds the thing, tells you where it is from your side of the desk and labels it on the photo
4. If it can't see it, it says so instead of guessing

The camera stays off until you turn it on. Its light comes on for about a second, only when you ask. The photo goes
to the model you picked, like a screenshot does, and is saved only if you ask Alfred to keep it in your notes.

The same camera also answers:

- "What is this?" for something you hold up
- "Read this to me" for a letter, receipt or label
- "Save this whiteboard to my notes": the text becomes a note in your notes folder, with the photo beside it if you
  want (needs Allow file edits and commands)
- "Where did I last see my keys?": turn on **Remember where things are** and Alfred keeps one line of words per thing
  it finds, never the photo, for 30 days. Turning it off forgets them
- "Scan this page": hold a page up to the camera. Alfred cleans it up (greys, white paper, dark ink) and saves it as a
  PDF in **Documents › Alfred scans** (needs Allow file edits and commands). It doesn't straighten a page held at a
  slant, so hold it flat and fill the picture

### Hands in the air

Turn on **Hand tracking** (**Camera & hands** page), then say "start hand tracking" or press **Start**.
Your hand is tracked on your computer by Google's MediaPipe. No picture leaves it. The first start downloads the
hand model (8 MB) once.

- **Draw:** pinch thumb and index finger to draw, and open your hand to stop. Make a fist over a shape to move it,
  pinch with both hands to resize or turn it, and wave an open hand to wipe everything. Say "clean it up" to turn
  sketches into neat lines, circles, rectangles and triangles, or "undo"
- **Mouse** (Windows): your index finger moves the pointer. A quick pinch clicks, a held pinch drags, thumb to middle
  finger right-clicks, and a fist pauses the pointer
- **3D:** draw a square, triangle or circle and it becomes a cube, pyramid or ball. Pinch a shape to turn it, make a
  fist to move it, and pinch with both hands to resize it. You can also say "add a torus" or "make it 3D"
- **Gestures** (Windows): hold a thumbs up to answer yes to Alfred's Allow prompt (thumbs down for no), swipe left or
  right to change desktop, and hold an open palm still to stop Alfred talking (or play and pause your music). Pinch
  and move your hand up or down to change the volume; make a fist and move it to scroll
- **Custom gestures:** ask "make the peace sign mute" or "rock sign takes a screenshot". Gestures: peace sign, pointing
  up, rock sign (index and pinky), open palm, thumbs up or down, swipe left or right. Actions: play or pause, next,
  previous, volume up or down, mute, change desktop, lock, screenshot (saved in Pictures › Alfred screenshots), show
  my list, stop talking. **Reset** on the Camera & hands page puts them back
- **Keys** (Windows): a keyboard appears on screen. Point at a key and pinch to type it into the app in front. ⇧
  makes the next letter a capital, ⌫ deletes and ↵ is Enter
- **Sketch to diagram:** draw a rough sketch, then say "turn my sketch into a diagram". Alfred looks at it and draws a
  neat version
- **Pens and pages:** point at a pen on the right edge and hold: pen, highlighter, glow, rainbow, eraser, or fill
  (pinch inside a closed shape). Swipe an open hand sideways for the next or last page; say "save my pages as a PDF"
  (Documents › Alfred whiteboards). "Turn my writing into text" swaps your handwriting for typed words
- **3D extras:** let go of a shape over another and it stacks on top; hold a peace sign over one to copy it; say
  "turn on physics" and shapes fall, pile up and can be thrown; "save my 3D shapes" writes a `.obj` model
  (Documents › Alfred 3D) that 3D Viewer, Blender or a 3D printer's slicer opens
- **Keys, better** (Windows): glide across the letters for a whole word (swipe typing); suggestions above the keyboard
  finish a word or swap a swiped one. Hand feel › Air keyboard › Big and curved for larger keys
- **Write** (Windows): write words in the air in the box; pause and Alfred reads them and types them
- **Spell** (Windows): fingerspelling. Hold a sign-language letter still to type it (A B C D F I L O U V W Y for now;
  letters that need motion, like J and Z, and ones that look alike to a camera aren't there yet). Thumbs up is a
  space, thumbs down deletes
- **Piano and Drums:** two octaves of keys (tap a finger down over one) or a five-piece kit (strike down at a drum)
- **What's this?** point at something in front of the camera and ask; Alfred sees where your finger points

**Hand feel** (Camera & hands page, under Hand tracking; the less used ones are under **More hand settings**) fits it to you. **Fit my reach** (8 seconds: move your hand around
the edges of where it's comfortable) makes small moves cover the whole screen, and **Learn my pinch** (6 seconds)
makes pinches catch every time. **Practice** is a one-minute tutorial, and **Gesture tester** shows live what the
camera reads from each hand. Also: Pointer (follows your hand, or **Trackpad**: moves by how far you move, a fist
lifts), Speed, Smoothing, Hold time, Which hand, a **Rest zone** (drop your hand low to pause), Only the nearest hands
(ignores people behind you), Click sounds, Magnetic targets (Alfred's own buttons and keys, not other apps'), Dwell
click (hold still to click) and **Wake with a palm** (hold up an open palm to start; keeps the camera on). Or just say
it: "the pointer is too fast", "only use my right hand", "use it like a trackpad". Tips appear when you're too close,
too far or it's too dark.

While it runs you see a small camera picture in the bottom right corner (green when it sees your hand), a cheat sheet
of the gestures in the top left, a label by your hand showing the gesture it sees, and a ring that fills while you hold
one. To switch modes, point at a mode on the bar along the top and hold still for a second.

While drawing, say "draw in red", "make it thick", "make the last one blue" or "label it kitchen". Colours: teal,
red, coral, orange, amber, yellow, lime, green, sky, blue, lilac, purple, pink and white.

Hold up both open hands for a second to stop. It also stops after two minutes with no hand in view. The camera
light stays on while it runs.

To keep a drawing, say "save my drawing" or press **Save** on the Camera & hands page, even just after it stops. It's saved
as a picture in your Pictures folder, under **Alfred drawings**. **Open folder** opens that folder. Say "save my
drawing to my notes" to put it in your second brain's **Drawings** folder instead.

### Watch while I work

Turn on **Watch while I work** (**Camera & hands** page). The camera looks for your face twice a second,
on your computer, and no picture is kept or sent.

- **Away:** after a minute without you, Alfred pauses what's playing and plays it again when you're back. You can
  pick **Lock** (locks the computer) or **Nothing** instead
- **Posture:** if you lean in or slump for three minutes, Alfred says so (at most every 20 minutes)
- **Breaks:** a reminder after 30, 60, 90 or 120 minutes at the desk. Five minutes away starts the count again
- **Privacy guard:** when a second face looks at your screen for three seconds, Alfred can quietly minimise the window
  in front (**Hide window**) or lock the computer (**Lock PC**). Off by default. It can't tell who the faces are: it
  only counts them

### Mic boost

If Alfred only hears you when you speak up, pick **+6**, **+12** or **+18 dB** under **Mic boost** on the panel's
Listening page (Windows, Linux). Also check the input volume in your computer's sound settings.

### Wake sensitivity

With the wake word on, **Wake sensitivity** (Listening page, Windows and Linux) sets how easily "Hey Alfred" wakes
it. **Normal** wants a clear "Hey Alfred". **High** also takes "Okay Alfred", "A Alfred", a near-miss and quieter
speech. **Max** also takes "Alfred" on its own at the start and common mishearings ("Hey Travis"), and finds the phrase
anywhere in what you say, so it may wake by mistake now and then.

While a live conversation is on, the wake word waits: the conversation listens after every reply by itself.

### More voice

- **Your own wake word:** say "change your wake word to Friday" (or **Change** next to Wake word name). One word, 4 to
  20 letters
- **Words I mishear:** "you keep hearing Travis when I say Alfred". From then on that word is fixed in everything you
  say. Ask "what words do you fix?" to see the list; **Clear** on the Listening page forgets them
- **Whisper mode:** "whisper mode" or "night mode". Replies are spoken at a third of the volume and kept short.
  **At night** turns it on from 10 pm to 7 am (Speaking page)
- **Translation:** "translate everything I say into Spanish". Alfred speaks the translation of each thing you say,
  and translates replies in Spanish back, until you say "stop translating"
- **Meeting notes:** "take meeting notes" (or **Start** under Routines). Alfred records the microphone and writes it
  out on your computer every 30 seconds into a note: your notes folder's **Meetings** folder, or **Documents ›
  Alfred meetings**. Say "stop the meeting notes" and Alfred sums it up (decisions and action items) at the top of the
  note. It only hears what your mic hears: on a call with headphones, only your side

**Whose voice** (Windows and Linux; Listening page › Voices and languages): press **Learn my voice** and talk to
Alfred normally five times; ask "learn Mum's voice" for someone else. After that Alfred knows who's asking, and
**Only my voice can make changes** lets other voices chat but not edit files, run commands or send things. It works
from a small print of how a voice sounds (no AI model, nothing recorded), so it tells a few people at one computer
apart; it isn't proof of who someone is.

**Your language:** speak or type Spanish, French, German, Italian, Portuguese, Dutch or Polish and Alfred answers in it
(the speech model hears 25 European languages). **Answer in the language I speak** turns it off.

## Smarter

On the panel's **Abilities** page, under **Routines › Smarter**:

- **Learns as it goes:** what you tell Alfred about yourself is remembered during a conversation (every few requests
  or after a quiet spell), not only when it ends. Corrections ("I told you to…", "that's not what I asked") become
  lessons, from your phone too
- **Checks its work:** after a task with several steps, Alfred confirms it worked before saying it's done, and a
  background agent checks its result against your request once before it finishes. An agent that goes quiet is told
  to try another way before it's stopped
- **Plan first** (off by default): before a task that changes things in several steps, Alfred shows its plan and
  waits for your go
- **Pick the model by how hard it is** (needs Hybrid models): quick chat on the fast model, code, research and
  multi-step work on your heaviest
- **See "this":** "what's wrong with this?" or "summarise this page" and Alfred looks at the window in front itself
- **Project memory:** say "remember for my Alfred project that…" and those notes come up whenever that project's
  window is in front (or after "I'm working on my history essay")
- **Daily recap:** pick a time and Alfred sums up your day (asked, done, open, due tomorrow), on your phone too
- **Routine ideas** (needs Screen time): now and then, an idea from your habits, like opening your morning apps
  when you say "start my day"

## Study, focus and typing

- **Dictation anywhere** (Windows; a tile on Home and **Quick › Start Dictation** in the tray): while it's on,
  whatever you say with the talk keys is typed into the app in front. Say "comma", "full stop", "question mark" or
  "new line" for punctuation, and "stop dictation" to end it
- **Homework mode** (Routines › Study and focus): Alfred teaches step by step instead of handing over answers, from a
  question, your screen or a photo of a worksheet
- **Flashcards:** "make flashcards from my biology notes", then "quiz me on biology". Cards you know come back less
  often, ones you miss come back tomorrow
- **Pomodoro and focus stats:** "pomodoro on my essay" gives 25 minutes of focus, a 5-minute break (15 after every
  fourth) and a nudge when the break's over. "How much did I focus this week?" shows your total, a small chart and
  your streak
- **Update my apps** (Windows): Alfred checks which apps have updates with winget and installs them after you say yes
- **Window control by hand** (hand tracking › Windows): swing a fist to snap the window left or right, swipe an open
  hand sideways for the other monitor or up and down to maximise or minimise, hold ✌️ and move to switch apps, and
  hold ☝️ for every window at once
- **Battery saver** (General): lighter animation and slower camera checks while unplugged (or always)

## Everyday helpers

Just ask; most also have a tile on Home.

- **Live captions** (Windows, voice control on): subtitles for anything playing on your computer, worked out here
- **Text on screen:** "copy the text from this picture" (drag a box around it), "read what's in this window",
  "translate what's on my screen into English", using Windows' own text recognition
- **Read it to me:** your clipboard, the window in front, or a text file, read aloud a part at a time
- **Screen recorder:** "record my screen" and "stop recording" (Windows Game Bar; saved in Videos › Captures)
- **Alarms** that ring loudly ("wake me at 7 on weekdays"; "snooze" or "stop"), **cooking timers** on screen,
  several at once ("pasta 10 minutes, oven 25"), **habits** with reminders and streaks ("remind me to drink water 8
  times a day"), a **sleep timer** that fades the music out, and **background sounds** (rain, ocean, café, fire,
  white, pink or brown noise)
- **Birthdays:** "Mum's birthday is 14 March", and you're told the day before and on the day
- **Disk cleanup:** the biggest files and duplicate copies, moved to the Recycle Bin only after you pick them
- **Wi-Fi doctor:** a speed test, the lag and the Wi-Fi signal, with fixes; **Bluetooth** on, off and "connect my
  headphones"
- **QR codes:** "show this link as a QR code" to open it on your phone; **passwords:** "make me a strong password"
  (copied to your clipboard, never shown or kept)
- **News** on topics you pick (in the morning briefing too), **live sports scores** for teams you follow, **rain
  alerts** for your city, and **receipts:** show a receipt and Alfred records what you spent
- **Typing trainer** (a tile on Home), a **language buddy** ("let's practise Spanish, I'm a beginner") and
  **story mode** ("tell me an interactive mystery")

## Calendar, email and a slow computer

On **Abilities › Routines › Calendar and email**:

- **Calendar:** paste your calendar's private iCal link (Google Calendar: Settings › your calendar › "Secret address in
  iCal format"; Outlook: Settings › Calendar › Shared calendars › Publish, the ICS link). Then ask "what's on today?",
  "when's my next meeting?" or "am I free Friday?". **Meeting alerts** give you a word 10 minutes before each meeting,
  with its join link (Meet, Zoom, Teams…), on your phone too. Tomorrow's events are in the daily recap. Read only
- **Email:** your address and an app password (Gmail: myaccount.google.com/apppasswords; Yahoo, iCloud, Fastmail and
  most others work too; Outlook.com doesn't allow app passwords any more). Ask "any new email?", "find the email from
  Sam" or "draft a reply saying Friday works". Nothing is marked read, and Alfred never sends: replies are saved in
  your Drafts for you to check and send
- **Is my computer slow?** (also a tile on Home): Alfred checks the processor and memory and what's using them, free
  disk space, days since a restart, apps that start with Windows and the battery's health, and tells you what to fix

## Your desk

These live on the panel's **Abilities** page, under **Routines**. Each one is off until you turn it on, and
everything stays on your computer.

- **Health check:** press **Check everything**, or ask "is everything working?". Alfred checks sign-in, voice, the
  microphone, the wake word, the camera, the phone link, the internet, disk space and app control, then says what's
  wrong and how to fix it
- **Screen time:** which app was in front, and for how long (app names and minutes only, no window titles or web
  addresses; time away from the keyboard isn't counted; kept 30 days in `Data/screentime.json`). Ask "what was my
  screen time today?", "yesterday" or "this week". **Clear screen time** forgets it
- **Reminders for a moment:** "remind me to log my hours when I open Chrome", "remind me to drink water when I'm back
  at my desk" (after five minutes away, or when the camera sees you come back). Each one goes off once, out loud and
  on your phone if the phone link is on
- **Clipboard history:** the last 50 texts you copied, in memory only, so they're gone when Alfred quits. Things that
  look like passwords, keys or tokens are never kept. Ask "what did I copy earlier about the invoice?" or "copy the
  second one back"
- **Tidy my Downloads:** loose files go into Pictures, Documents, Videos, Music, Archives, Installers, Code and Other
  folders. You say yes to the plan first. Nothing is deleted or overwritten, files from the last five minutes and
  downloads still going stay put, and "undo the tidy" puts everything back. Works on any folder you name
- **Strict focus:** during a focus block, a distracting window is minimised straight away instead of a nudge
- **Briefing weather:** with the morning briefing on, set your city and the briefing ends with today's weather

## Fun and extras

- **Pet mode** (Routines › Your desk): Alfred gets hungry and bored as the hours go by, shows it, and says so now and
  then. **Feed me** and **Play with me** (or just say "here's a cookie") cheer it up
- **Your own look** (Appearance): pick a picture (a face works best) and Alfred wears it, dithered in its colours, still
  blinking and bouncing. Or draw a face in the air and say "use my drawing as your look"
- **Dance to music** (Appearance, Windows, voice control on): Alfred bounces to the beat of whatever plays on your
  computer. It listens to the speakers for the beat only; nothing is recorded
- **Daily fun fact:** a fact or a joke the first time Alfred starts each day
- **Fruit slicer** (a hand tracking mode, and a tile on Home): swipe your fingertip fast through the fruit; three
  missed and it's over, and never slice a bomb

- **Games:** "flip a coin", "roll two dice", "pick a number to 100", "pick pizza or sushi". The results come from real
  randomness, not the model. **Rock paper scissors:** say your move, or start hand tracking and show a fist, an open
  hand or a peace sign to the camera
- **Quiz:** "quiz me on capitals" or "quiz me from my notes". Alfred asks, you answer, and it keeps the score
- **Drawing game:** "give me something to draw" (Alfred picks a word and times you while you draw in the air, then
  scores it), or "guess what I'm drawing"
- **Chess:** "play chess" or "teach me chess", and a board comes up in the panel (or tap Chess on Home): click a
  piece, then where it goes. A coach rates every move (great, mistake, blunder), says why ("your
  knight on e5 can be taken for free") and what was better; "hint" and "undo" too. Eight short lessons end in a
  puzzle each. Before the first lesson you play 3 diagnostic games, uncoached ("next game" for the next; each stops
  after 30 of your moves); a report then sets the level and orders the lessons weakest first ("chess diagnostic"
  plays them again). The rules and moves come from a built-in engine, not the model. The same saved game works from your
  phone (send `chess new`, then moves like `e4`, answered at once with a picture of the board) and in a terminal: "play chess in a terminal"
  opens one and adds an `alfred-chess` command (on Windows, in `%LOCALAPPDATA%\Microsoft\WindowsApps`, which is on
  PATH). From the repo: `node showcase/tauri/sidecar/chess-cli.mjs`
- **Outfits:** "put on a crown and glasses". One hat (crown, top hat, party hat, Santa hat or cap) plus glasses, a
  bow tie, headphones and a halo, all at once; "take off the hat" or "take it all off". Or tap them on
  the Appearance page
- **Music:** "play lofi on Spotify" opens Spotify's search and starts the top result. "Pause", "next song", "turn it
  up" work with whatever is playing (Spotify, a browser tab, Media Player). "Play it on YouTube" uses YouTube instead
- **Ambient mode** (Routines): after five minutes away from the keyboard, a quiet clock with the date and your next
  reminder shows at the top of the screen, gone as soon as you're back
- **Settings backup:** **Back up settings** (General › Help) saves your settings to **Documents › Alfred backups**,
  without keys, passwords or your phone pairing. **Restore settings** brings back the newest one

## Phone link

Message Alfred from your phone through your own Discord or Telegram bot. Turn on **Phone link** on the panel's **Phone**
page and pick the app.

**Discord**

1. At [discord.com/developers](https://discord.com/developers/applications), click **New Application**, open **Bot**,
   click **Reset Token** and copy it
2. In Alfred, click **Add token** and paste it. Alfred opens a page to add the bot to a server of yours (make one with
   **+** in Discord if you have none); Discord only lets you message bots you share a server with
3. In Discord, open the bot's profile (click it in the server's member list), click **Message** and send the 6-digit
   code Alfred shows (it works for 10 minutes). From then on you just DM the bot

The bot only reads its direct messages, so it needs no permissions and no privileged intents.

**Telegram**

1. Message [@BotFather](https://t.me/BotFather), send `/newbot` and copy the token it gives you
2. In Alfred, click **Add token** and paste it, then send your bot the 6-digit code

Each message runs as a background agent on your computer (files, the web, your connections, never the screen), and
its answer comes back in the chat. Alfred ignores every other chat, takes at most 20 messages an hour, and anything
risky waits for your yes at the computer. Send `status` to see what's running and `unpair` to stop it.

**Files and commands**

- Send a photo or file and it's saved in **Downloads/Alfred inbox** on your computer. Add a question ("what is
  this?") and an agent looks at it
- `send ~/Documents/notes.pdf` sends a file from your computer to the chat. Files with keys or passwords are refused,
  and the limit is 10 MB on Discord and 25 MB on Telegram
- At the computer, say "send the report to my phone"
- `screenshot` sends your screen, `lock` locks the computer, and `pause`, `play`, `next` and `previous` control your
  music
- `files essay last week` finds files by name in your usual folders; `send 2` sends one. `find my pc` makes the
  computer ring loudly with a message on screen until you send `stop`
- `live` (or `live 120`) shows your screen updating every few seconds for a minute, in one message; `stop live`
  ends it
- With Full control: `tap` sends your screen with a grid (A1 to H6); reply `C4` to click there (`double C4`, `right C4`),
  `zoom C4` for a closer grid of that spot, `type <text>` to type, and `scroll up` or `scroll down`. After each click
  you get the screen again
- Files an agent makes for you come back with its answer (up to three)

Alfred can't control the phone itself. Discord and Telegram bots can only send and receive messages.

- Voice messages are written out on your computer (by the same speech model as talking to Alfred), then handled like
  a typed message
- `clip` sends what's on your clipboard, `copy: some text` puts text on it, `battery` says how charged it is
- `alert battery 20`, `alert charged 90`, `alert download` and `alert closed chrome` message you once it happens;
  `alerts` lists them and `alerts off` clears them. At the computer, say "tell my phone when the download finishes"

**Full control from your phone (off by default)**

On the panel's **Phone** page, click **Set PIN** and pick 4 to 8 digits. Full control turns on:

- Agents from your phone can see your screen and use your apps, not only files, commands and the web
- When one needs a yes, your phone gets the question. Reply `yes 1234` (your PIN) to allow it, or `no`. On Telegram
  Alfred deletes the message with your PIN; on Discord, delete it yourself
- `sleep 1234`, `restart 1234` and `shutdown 1234` (restart and shutdown wait a minute; `cancel` stops them)
- Three wrong PINs in a row turn full control off until you turn it on again at the computer

Anyone who gets into your Discord or Telegram account and knows your PIN could control your computer. Turn on
two-factor sign-in for that account.

**Booting up**

- Turn on **Open at Login** and **Tell my phone when I start**: when the computer turns on or wakes from sleep, your
  phone gets a message and Alfred is ready for commands
- **Keep awake** (or `awake` from the phone) stops the computer from sleeping so your phone can reach it; `awake off`
  lets it sleep again
- A computer that's asleep or off can't hear messages. `wake` shows its network address for a Wake-on-LAN app on your
  phone. That works on the same network, best over a cable, and only if the computer supports it

## Second brain

Your notes folder is the memory.

```
your-notes/
├── AGENTS.md
├── _context/
│   └── index.md
├── _raw/
├── _research/
├── projects/
│   └── index.md
└── .agents/
```

- Every chat starts with your `AGENTS.md`
- `_raw` is read-only: Alfred cites it and never edits it

## Shortcuts

```md
# shortcuts.md

talk       ⌃ + ⌥        Ctrl + Alt
highlight  ⌃ + ⌘        (Mac: hold and circle)
type       ⌥ + ⌘        Ctrl + Shift
show       ⌃ + ⌥ + S    Ctrl + Shift + S
area       ⌃ + ⌥ + A    Ctrl + Shift + A
```

## Models

```md
# models.md

- Gemini    free key, AI Studio
- Claude    subscription
- ChatGPT   subscription
- Local     Ollama, LM Studio
```

- Free Gemini key: [AI Studio](https://aistudio.google.com/apikey)
- Local models need vision, tool calls and **32k+ context**. Finding things needs a model that sees pictures

## Safety

Risky things start off. Defaults:

```jsonc
// Change them in the panel. Fixed rules can't be turned off.
{
  "allowActions": false, // file edits, commands, app control
  "skipAllow":    false, // risky steps ask you first
  "camera":       false, // look_through_camera
  "cameraMemory": false, // where things were, as words
  "airHands":     false, // hand tracking (needs the camera)
  "airFeel":      {},    // how hand tracking feels: reach, pinch, pointer, speed, holds, hand, wake with a palm
  "watch":        false, // watch while I work: away, posture, breaks (needs the camera)
  "phone":        false, // the phone link (Discord or Telegram)
  "phoneFull":    false, // full control from the phone, approved with a PIN (needs a PIN set)
  "rawReadOnly":  true,  // fixed: _raw is never written
  "telemetry":    false  // fixed: nothing goes to the developer
}
```

- Data goes only to the model you pick ([PRIVACY.md](PRIVACY.md))

## Updates

This copy updates itself from its own releases (github.com/guruchamp-vol2/Alfred), signed with its own key, so
upstream Alfred releases can never replace it. **Check for Updates** in the panel's header finds a newer one and
installs it. To publish one:

1. Once: add the private key as a GitHub Actions secret named `TAURI_SIGNING_PRIVATE_KEY` (the contents of
   `~/.tauri/jarvis-updater.key`, which never goes in the repo; it has no password, so leave
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` empty). Keep the file safe: losing it means installed copies can't update.
2. Bump the version in `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, commit, and push a matching tag
   (`git tag v0.3.1 && git push origin v0.3.1`). The release workflow builds, signs and writes `latest.json`;
   publish the draft release and every installed copy sees the update.

## Settings

- Starters to copy into `~/Alfred/Data/settings.json` (keys stay in the keychain): [Classic](docs/settings.classic.example.json), [Live](docs/settings.live.example.json)

## Linux (Hyprland)

With the bundled hands helper on Hyprland, Alfred also reads windows, clicks and types in other apps, and asks about
an area. The helper needs Hyprland, AT-SPI, `ydotool`, `wtype`, `wl-clipboard`, ImageMagick, `grim` and `slurp`;
[`src-tauri/hands-linux/README.md`](showcase/tauri/src-tauri/hands-linux/README.md) lists them.

---

## Credits

- Based on [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai
- Agent: Ken Kai's [gg-framework](https://github.com/KenKaiii/gg-framework)
- Modified by Eric Tech, 2026-11-22: renamed, second brain, updater off ([Jarvis](https://github.com/EricTechPro/jarvis))
- Modified 2026-12-05 (Alfred V2): merged Roamies 0.1.46 to 0.1.58 into Jarvis 0.2.12, added the camera
- Modified 2026-12-06: camera reading, saving and memory, the phone link (Discord, Telegram), hand tracking
- License: [AGPL-3.0](LICENSE). Share source if you ship changes
- Other licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

<sub>Art by Ken Kai. Not affiliated with Marvel, Disney or Valve.</sub>
