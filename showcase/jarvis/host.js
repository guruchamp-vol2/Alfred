// Tauri host bridge. The shell calls __jarvisPtr(x, y) with the real cursor each frame and
// __jarvisHost(msg) with messages from the sidekick's brain (the gg-agent sidecar).
// The page answers through set_hot (click-through; set_hit_rects on Linux), set_typing (keyboard focus) and sidecar_send.
// A no-op outside Tauri.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) return;
  const send = (msg) => invoke('sidecar_send', { msg }).catch(() => {});
  const typing = (on) => invoke('set_typing', { on }).catch(() => {});
  // Drawings (ink.js) talk to the sidecar (started, waits done, buttons, closed cards) and arm the shell's click watch.
  if (Alfred.ink) { Alfred.ink.send = send; Alfred.ink.invoke = (cmd, args) => invoke(cmd, args).catch(() => {}); }
  // The agents' corner (agent-home.js): Stop, Allow, file tiles and Open folder go to the sidecar.
  if (Alfred.agentHome) Alfred.agentHome.send = send;
  window.__jarvisClick = (x, y) => Alfred.ink?.click(x, y);

  window.__jarvisSafe = (s) => Alfred.setSafe?.(s);
  // macOS: the voice helper can draw the cursor-form sidekick while it just follows the cursor (agent.js nativeStep,
  // voice/buddy.swift). Not available (Windows, helper not running): the page keeps drawing it.
  let buddyOff = /Mac/.test(navigator.platform) ? 0 : Infinity;
  const buddyGone = (ms) => { buddyOff = performance.now() + ms; Alfred.buddy.onEvent?.({ state: 'gone' }); };
  Alfred.buddy = {
    onEvent: null,
    available: () => performance.now() > buddyOff,
    show: (msg) => invoke('buddy', { msg: { ...msg, on: true } }).then((ok) => { if (!ok) buddyGone(10000); }, () => buddyGone(60000)),
    hide: () => invoke('buddy', { msg: { on: false } }).catch(() => {}),
  };
  window.__jarvisBuddy = (m) => { Alfred.wake?.(); Alfred.buddy.onEvent?.(m); };
  // handsBusy: Alfred is acting in another app (it may take the real cursor), so clicks always go through.
  let hot = null, cursor = null, handsBusy = false;
  // A pinned Alfred: the request last applied, so a screen size or scale change puts it back on the right corner.
  let pinAsk = null;
  // Linux ("x11" or "wayland", set by the shell): clicks are let through by region instead (below).
  const LINUX = !!window.JARVIS_LINUX;
  const setHot = (h) => { if (!LINUX && h !== hot) { hot = h; invoke('set_hot', { hot: h }).catch(() => { hot = null; }); } };
  window.__jarvisPtr = (x, y, t) => {
    if (!window.Alfred?.ptr) return;
    cursor = [x, y];
    Alfred.ink?.ptr(x, y);
    Alfred.askBar?.ptr(x, y);
    const h = Alfred.ptr(x, y, t);
    setHot(h && !handsBusy && !Alfred.game);
  };
  // The shell only sends the cursor when it moves, but what's under a resting cursor can change (an Allow button
  // grows into place there while a reply is spoken): look again a few times a second, or a click on it goes to the
  // app below until the mouse moves. Linux sends its click areas on a timer of its own (below).
  if (!LINUX) setInterval(() => { if (cursor && window.Alfred?.ptr) setHot(Alfred.ptr(cursor[0], cursor[1]) && !handsBusy && !Alfred.game); }, 120);
  // macOS: a fullscreen game is in front (fullscreen.rs). It holds the cursor, so every click is its own and the
  // Sidekick stops following the cursor (agent.js).
  window.__jarvisGame = (on) => { if (!window.Alfred) return; Alfred.game = !!on; if (on) setHot(false); };

  // Linux: click-through by region. On Wayland the cursor can't be followed over other apps, so instead of flipping
  // the whole window as the cursor comes and goes, the page says which rectangles take clicks (Alfred, its
  // bubbles, cards and buttons) and the shell makes them the window's input shape. X11 sessions work the same way.
  if (LINUX) {
    let sent = '', sentAt = 0;
    setInterval(() => {
      if (!window.Alfred?.hitTest) return;
      // Acting in another app: let every click through (the pet can sit where the click lands).
      if (handsBusy) {
        if (sent !== '') {
          sent = ''; sentAt = performance.now();
          invoke('set_hit_rects', { rects: [] }).catch(() => { sent = null; });
        }
        return;
      }
      const rects = [];
      const grown = (r) => rects.push(Math.floor(r[0]) - 8, Math.floor(r[1]) - 8, Math.ceil(r[2]) + 16, Math.ceil(r[3]) + 16);
      for (const r of Alfred.inkRects?.() ?? []) grown(r);
      const card = Alfred.panelRect?.();
      if (card) grown(card);
      const bar = Alfred.askBarRect?.();
      if (bar) grown(bar);
      for (const r of Alfred.homeRects?.() ?? []) grown(r);
      const capsule = Alfred.notchTakes?.() ? Alfred.notchRect?.() : null;
      if (capsule) grown(capsule);
      // Sampled a little past the canvas: hit areas can reach beyond what's drawn.
      const box = Alfred.hitBox();
      if (box) rects.push(...Alfred.hitRects(Alfred.hitTest, [box[0] - 48, box[1] - 48, box[2] + 96, box[3] + 96]));
      const key = rects.join(','), now = performance.now();
      // Sent when it changes, and again every couple of seconds in case the window's shape was reset under it.
      if (key === sent && now - sentAt < 2000) return;
      sent = key; sentAt = now;
      invoke('set_hit_rects', { rects }).catch(() => { sent = ''; });
    }, 120);
  }

  let agent = null;
  const getAgent = () => (agent ??= Alfred.tiles?.find((t) => t.creature?.agent)?.creature.agent ?? null);

  // ---------- typing: an input bubble, or the field beside the cursor ----------
  // The bubble (API keys, Allow/Decline, the area follow-up): a real (invisible) input collects keys, so paste, IME
  // and key repeat all just work. Type to ask (m.bar) shows its own field beside the cursor instead (ask-bar.js).
  const field = document.createElement('input');
  Object.assign(field.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
  // Its name is its look's (the sidecar's LOOKS).
  const NAMES = { jarvis: 'ALFRED', glayos: 'GlayOS', ultren: 'Ultren', sarah: 'Sarah', adrian: 'Adrian', rita: 'Rita X' };
  field.setAttribute('aria-label', 'Message for Alfred');
  field.autocomplete = 'off'; field.spellcheck = false;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(field));
  if (document.body) document.body.appendChild(field);

  let ask = null;
  const bar = Alfred.askBar;
  const focusField = () => { typing(true); setTimeout(() => (ask?.bar ? bar.focus() : field.focus()), 30); ask?.h.focus(true); };
  // Enter sends and Esc closes, in the bubble's hidden input and in the field (where Shift+Enter adds a line).
  const askKey = (e, text, lines = false) => {
    if (e.key === 'Enter' && !e.isComposing && !(lines && e.shiftKey)) { e.preventDefault(); finishAsk(text); }
    else if (e.key === 'Escape') { e.preventDefault(); finishAsk(null); }
  };
  const finishAsk = (text) => {
    if (!ask) return;
    const { id, h, label } = ask;
    const ask0 = ask;
    ask = null;
    if (label != null) field.setAttribute('aria-label', label);
    field.blur(); field.value = '';
    typing(false);
    h.close();
    if (id) send({ type: 'answer', id, text });
    // A typed request: the capsule comes out now, not when the brain gets round to starting the turn.
    if (id && text && ask0?.bar && notchOn()) N().begin();
  };
  const openAsk = (m) => {
    const a = getAgent();
    if (!a) return;
    if (ask) finishAsk(null);
    if (m.bar && bar && !m.mask && !m.choices) {
      // What it's saying stays up while you type: only what's sent interrupts it.
      ask = { id: m.id, bar: true, h: { close: () => bar.close(), focus() {} }, choices: null, sel: -1, label: null };
      bar.open({
        placeholder: m.prompt || m.placeholder || '', value: m.value || '', label: field.getAttribute('aria-label'), cursor,
        onKey: (e) => askKey(e, bar.value, true), onPress: focusField, onLeft: () => finishAsk(null),
      });
      focusField();
      return;
    }
    endTalk();
    field.value = '';
    field.type = m.mask ? 'password' : 'text';
    // The question goes in the placeholder, so the bubble reads "Paste your API key…" until you type.
    const question = m.prompt || m.placeholder || '';
    // A yes/no: Allow answers yes, any other button no. The field only takes keys then (Y, N, Tab, arrows, Enter).
    const choices = Array.isArray(m.choices) && m.choices.length ? m.choices.map(String) : null;
    const h = capR() && choices && !m.mask
      ? N().prompt(question, choices, (i) => finishAsk(i === 0 ? 'yes' : null))
      : a.prompt({ placeholder: question, mask: m.mask, onPress: focusField, choices, onChoose: (i) => finishAsk(i === 0 ? 'yes' : null) });
    ask = { id: m.id, h, choices, sel: -1, label: null };
    if (choices) { ask.label = field.getAttribute('aria-label'); field.setAttribute('aria-label', `${question} Press Y to allow or N to decline.`); }
    focusField();
  };
  // The bubble draws the caret where the field has it, so moving back to fix a word shows where typing goes.
  const syncField = () => ask && !ask.bar && !ask.choices && ask.h.set(field.value, field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd);
  field.addEventListener('input', syncField);
  field.addEventListener('select', syncField);
  field.addEventListener('keyup', syncField);
  field.addEventListener('keydown', (e) => {
    if (!ask || ask.bar) return;
    if (ask.choices) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      const n = ask.choices.length, key = e.key.toLowerCase();
      if (key === 'y') finishAsk('yes');
      else if (key === 'n' || key === 'escape') finishAsk(null);
      else if (key === 'tab' || key === 'arrowright' || key === 'arrowleft') {
        const back = key === 'arrowleft' || (key === 'tab' && e.shiftKey);
        ask.sel = ask.sel < 0 ? (back ? n - 1 : 0) : (ask.sel + (back ? n - 1 : 1)) % n;
        ask.h.select(ask.sel);
      } else if ((key === 'enter' || key === ' ') && ask.sel >= 0) finishAsk(ask.sel === 0 ? 'yes' : null);
      return;
    }
    setTimeout(syncField, 0); // arrows, Home and End move the caret without an input event
    askKey(e, field.value);
  });
  field.addEventListener('blur', () => ask?.h.focus(false));

  // ---------- agent events -> body language ----------
  let speech = null, thought = null, nextMood = null, listen = null, heard = null, responding = false;
  // waveTurn: a spoken question whose "thinking" shows as dots beside the cursor (macOS), so the Sidekick
  // shows no thought cloud of its own. research: this turn's answer broke down into points, so it goes on the card.
  let hearing = false; // a voice take is open (the mic is on), so Esc can cancel it
  let waveTurn = false, research = false, heardText = false, spoken = '', fromWeb = false, listenTake = 0;
  // agentish: they asked for an agent, so the agents' corner hatches one instead of the thought cloud.
  let agentish = false;
  // An answer that turns into points (or cites sources) reads better on the card than in a bubble.
  const LISTY = /\n\s*(?:[-*•]|\d+[.)])\s+\S|\n\s*sources?\s*:/i;
  const panel = () => {
    const p = Alfred.panel;
    if (p && !p.onLink) p.onLink = (url) => send({ type: 'open_link', url });
    return p;
  };
  // The card opens just past the cursor and the Sidekick beside it.
  const near = () => (cursor ? { cursor, buddy: getAgent()?.pos } : null);
  const webStatus = (anim) => (anim.variant === 'fetch' && anim.detail ? `Reading ${anim.detail}` : 'Searching the web');
  const jobs = [];
  let current = null;
  const MOODS = { hype: 'happy', wave: 'happy', upset: 'annoyed', remind: 'concerned', motivate: 'determined' };
  // Notch mode (notch.js): the turn plays in the capsule at the notch instead of beside the cursor.
  const notchOn = () => !!Alfred.notch?.enabled;
  // One place per setting: in notch mode everything (state and replies) is in the capsule.
  const capR = notchOn;
  const N = () => Alfred.notch;
  // With the capsule on, an Alfred still out by the cursor from before goes, so the two never show together (#165).
  const sendAlfredAway = () => { const a = getAgent(); if (a?.visible && !responding) a.hide(); };
  if (Alfred.notch) Alfred.notch._busy = () => responding;
  const toolWords = (anim) => {
    if (anim.tool === 'web') return webStatus(anim);
    const w = [anim.label, anim.detail].filter(Boolean).join(' ');
    return w ? w[0].toUpperCase() + w.slice(1) : 'Working';
  };
  const endTalk = () => { speech?.end(); thought?.end(); speech = thought = null; };
  // Auto-listen: a spoken question answered with a question. Once the bubble has typed it out and the voice has said
  // it, and a short pause, the mic opens hands-free. Anything the user does first drops it.
  let autoListen = null;
  const dropAutoListen = () => { if (autoListen) { clearInterval(autoListen.t); autoListen = null; } };
  function waitThenListen(l) {
    dropAutoListen();
    const t0 = Date.now(), me = { quietAt: 0 };
    me.t = setInterval(() => {
      if (autoListen !== me) return;
      if (Date.now() - t0 > 90_000 || ask) return dropAutoListen();
      const done = !getAgent()?.typing() && (Alfred.voiceOut ? Alfred.voiceOut.finished(l.speech) : true);
      if (!done) { me.quietAt = 0; return; }
      me.quietAt ||= Date.now();
      if (Date.now() - me.quietAt < 400) return;
      dropAutoListen();
      send({ type: 'auto_listen', turn: l.turn });
    }, 100);
    autoListen = me;
  }

  // Wake word: once a reply has been typed out and said, the sidecar may listen for "Hey Alfred" again.
  let saidWatch = null;
  function reportSaid(rid) {
    clearInterval(saidWatch);
    const t0 = Date.now();
    saidWatch = setInterval(() => {
      const done = !getAgent()?.typing() && (Alfred.voiceOut ? Alfred.voiceOut.finished(rid) : true);
      if (!done && Date.now() - t0 < 90_000) return;
      clearInterval(saidWatch); saidWatch = null;
      send({ type: 'reply_said' });
    }, 200);
  }

  async function playTools() {
    if (current) return;
    while (jobs.length) {
      // Falling behind (lots of quick parallel calls): skip ones that already finished.
      while (jobs.length > 2 && jobs[0].result !== undefined) jobs.shift();
      const job = jobs.shift(), a = getAgent();
      if (!a) break;
      current = job;
      job.h = a.tool(job.anim.tool, { variant: job.anim.variant, label: job.anim.label, detail: job.anim.detail, live: true, rect: job.target, rectName: job.targetName });
      if (job.image) job.h.state.image = job.image;
      if (job.result !== undefined) job.h.done(!job.result);
      await job.h.closed;
      current = null;
    }
    // Every queued tool has finished but the turn is still going: keep a quiet thinking tag up until the next thing.
    if (responding && !notchOn() && !speech && !thought && !listen?.open && !research && !agentish && !Alfred.ink?.playing) {
      thought = getAgent()?.think('', { stream: true, quiet: true }) ?? null;
    }
  }
  const settle = (id, isError) => {
    const job = current?.id === id ? current : jobs.find((j) => j.id === id);
    if (!job) return;
    job.result = isError;
    job.h?.done(!isError);
  };

  // While a drawing plays, the rest of the answer (its last line, the end of the turn) waits for it, so the reply's
  // bubble doesn't ride along on the drawing cursor. Drawings themselves, and a new request or an error, never wait.
  let deferred = null;
  const PASS = new Set(['draw', 'ink_clear', 'ink_stale', 'start', 'error', 'tool_target', 'tool_image', 'list_items']);
  function onAgent(e) {
    if (e.type === 'start' || e.type === 'error') flushDeferred();
    // Notch mode: the words and the end of the turn go to the capsule, never held behind a drawing.
    if (capR() && (e.type === 'text' || e.type === 'done') && !deferred) { agentEvent(e); return; }
    if (deferred && !PASS.has(e.type)) { deferred.push(e); return; }
    if (!PASS.has(e.type) && ['text', 'done', 'emote', 'trail'].includes(e.type) && Alfred.ink?.playing) {
      deferred = [e];
      // Never held for good, even if a drawing gets stuck.
      Promise.race([Alfred.ink.whenIdle(), new Promise((r) => setTimeout(r, 150_000))]).then(flushDeferred);
      return;
    }
    agentEvent(e);
  }
  function flushDeferred() { const q = deferred; deferred = null; for (const e of q ?? []) agentEvent(e); }
  function agentEvent(e) {
    const a = getAgent();
    if (!a) return;
    switch (e.type) {
      case 'start':
        dropAutoListen();
        // A new request: no tool of an earlier one is still running, whatever was missed (a cut-off call). Its tag
        // ends instead of staying up, with this request's tags queued behind it.
        for (const j of [current, ...jobs]) if (j && j.result === undefined) { j.result = false; j.h?.done(true); }
        // Nor is it still working in another app, even if that work's end was missed.
        a.hand?.end();
        responding = true;
        a.working?.(true);
        Alfred.voiceOut?.warm?.();
        heard = null;
        research = false; fromWeb = false; spoken = '';
        agentish = !!e.agentish;
        if (agentish) {
          const p = a.visible ? [a.pos.x, a.pos.y - a.pos.r - 28] : cursor ? [cursor[0] + 30, cursor[1] + 26] : [innerWidth / 2, innerHeight / 3];
          Alfred.agentHome?.hatch(p);
        } else if (notchOn()) N().begin();
        else if (!listen?.open && !waveTurn) thought = a.think('', { stream: true });
        break;
      case 'thinking':
        if (notchOn()) { if (!research && !agentish) N().think(e.text); break; }
        if (speech || listen?.open || research || agentish || (waveTurn && !a.visible)) break;
        if (!thought) thought = a.think('', { stream: true, quiet: true });
        thought.append(e.text);
        break;
      case 'text': {
        if (listen?.open) break;
        if (research) {
          if (research === 'looking') { research = 'writing'; panel()?.status('Writing it up'); }
          panel()?.append(e.text);
          break;
        }
        if (capR()) {
          // An answer that turns into points moves to the card, as it does from the bubble.
          if (LISTY.test(spoken + e.text)) {
            const so = (spoken + e.text).replace(/^\s+/, '');
            spoken = ''; research = 'writing';
            N().reset(); N().tool('Writing it up');
            panel()?.open({ status: 'Writing it up', near: near() }).append(so);
            break;
          }
          nextMood = null;
          spoken += e.text;
          N().text(e.text);
          break;
        }
        if (speech && LISTY.test(spoken + e.text)) {
          // Move what's been said so far onto the card and carry on there.
          const so = (spoken + e.text).replace(/^\s+/, '');
          speech.end(); a.hush(); speech = null; spoken = '';
          research = 'writing';
          panel()?.open({ status: 'Writing it up', near: near() }).append(so);
          break;
        }
        let text = e.text;
        if (!speech) {
          // A fresh bubble never starts with the space that joins a follow-up turn.
          text = text.replace(/^\s+/, '');
          if (!text) break;
          // say() morphs an open thought cloud into the speech bubble, so drop the thought handle.
          thought = null;
          speech = a.say('', { stream: true, mood: nextMood, ghost: !!Alfred.convoSpoken });
          nextMood = null;
        }
        speech.append(text);
        spoken += text;
        break;
      }
      case 'tool':
        if (listen?.open) break;
        // Tools with nothing to show (listing commitments) don't interrupt the bubble.
        if (!e.anim) break;
        if (notchOn()) {
          if (e.anim.tool === 'web') { fromWeb = true; if (research) { research = 'looking'; panel()?.status(webStatus(e.anim)); break; } }
          N().tool(toolWords(e.anim));
          break;
        }
        endTalk();
        // The web: just the task tag ("searching the web"), and the answer is said in the bubble. The card is for an
        // answer that breaks down into points (LISTY), not every lookup; one already open this turn says what it checks.
        if (e.anim.tool === 'web') {
          fromWeb = true;
          if (research) { research = 'looking'; panel()?.status(webStatus(e.anim)); break; }
        }
        jobs.push({ id: e.id, anim: e.anim }); playTools();
        break;
      case 'tool_end':
        settle(e.id, e.isError);
        break;
      // A drawing's next segment (beats with their places already on screen), or clearing what's drawn.
      case 'draw':
        endTalk();
        if (notchOn()) N().yieldTo('Showing you');
        Alfred.ink?.play(e);
        break;
      case 'ink_clear': Alfred.ink?.clear(e); break;
      case 'ink_stale': Alfred.ink?.stale(); break;
      // A drawn list's items after the user added or edited one on the card.
      case 'list_items': Alfred.ink?.listItems?.(e.part, e.items); break;
      case 'tool_target': {
        // The real window being captured, in global screen points → this overlay's coordinates.
        const job = current?.id === e.id ? current : jobs.find((j) => j.id === e.id);
        if (!job || !e.window?.bounds) break;
        const [x, y, w, h] = e.window.bounds, o = Alfred.origin ?? { x: 0, y: 0 };
        const rect = [x - o.x, y - o.y, x - o.x + w, y - o.y + h];
        job.target = rect; job.targetName = e.window.app;
        job.h?.target(rect, e.window.app);
        break;
      }
      case 'tool_image': {
        // The shot it actually took: the screenshot prints it into its frame and onto the photo it carries back.
        const job = current?.id === e.id ? current : jobs.find((j) => j.id === e.id);
        if (!job || !e.src) break;
        const img = new Image();
        img.onload = () => { job.image = img; if (job.h?.state) job.h.state.image = img; };
        img.src = e.src;
        break;
      }
      // The parts of a "do this, then that" request, ticking off.
      case 'trail': a.cards?.trail(e); break;
      case 'emote':
        nextMood = MOODS[e.action] ?? null;
        if (!capR()) a.act(e.action);
        break;
      case 'done': {
        responding = false;
        a.working?.(false);
        // The answer went to the research card, not the bubble: nothing in the bubble to rate.
        const inBubble = !research;
        if (agentish) { agentish = false; Alfred.agentHome?.hatchOff(); }
        if (research) panel()?.end(fromWeb ? 'From the web' : 'Answer');
        research = waveTurn = false;
        endTalk();
        // A request that did something can be rated: Was this right? Yes / No under the reply (the sidecar learns from
        // it), in the capsule or, beside the cursor, in the bubble.
        const onRate = e.rate ? (good) => send({ type: 'feedback', good }) : null;
        if (notchOn()) N().done({ speech: e.speech, ...(onRate ? { rate: onRate } : {}) });
        else if (onRate && inBubble) a.rate?.(onRate);
        if (e.listen) waitThenListen(e.listen);
        reportSaid(e.speech);
        break;
      }
      case 'error':
        dropAutoListen();
        responding = false;
        a.working?.(false);
        if (agentish) { agentish = false; Alfred.agentHome?.hatchOff(); }
        if (research) panel()?.fail(e.message);
        research = waveTurn = false;
        endTalk();
        reportSaid(e.speech);
        for (const j of [current, ...jobs]) if (j && j.result === undefined) settle(j.id, true);
        if (capR()) N().fail(e.message);
        else if (notchOn()) N().close();
        else a.say(e.message, { mood: 'concerned', tone: 'error' });
        break;
    }
  }

  // ---------- voice (⌃⌥) ----------
  function onVoice(m) {
    // Windows: the pen trail while the talk keys are held (pen.js).
    if (m.type === 'ink') { Alfred.pen?.(m); return; }
    // The beat of the music playing (voice-win beat.rs): Alfred dances.
    if (m.type === 'caption') { Alfred.extras?.caption(m.text); return; } // live captions
    if (m.type === 'beat') { for (const t of Alfred.tiles ?? []) t.creature.dance?.(m.s); return; }
    const a = getAgent();
    if (!a) return;
    if ((m.type === 'state' && m.state !== 'listening') || m.type === 'final') hearing = false;
    if (m.type === 'state' && m.state === 'listening') {
      hearing = true;
      dropAutoListen();
      if (ask) finishAsk(null);
      endTalk();
      heard = null;
      // Kept up (#199): talking again, or Auto-listen opening the mic, leaves the card to read.
      if (!Alfred.keepReplies) panel()?.close();
      listenTake++;
      // Notch mode: the capsule listens (the cursor pill is switched off then, voice/wave.swift).
      if (notchOn()) {
        waveTurn = false;
        thought?.end(); thought = null;
        if (a.visible) a.hide();
        N().listen();
        Alfred.sfx?.play('listen');
        return;
      }
      // macOS: the listening shows as voice bars beside the cursor, so the sidekick steps away until it answers.
      if (m.wave) {
        waveTurn = true;
        thought?.end(); thought = null;
        if (a.visible) a.hide();
        Alfred.sfx?.play('listen');
        return;
      }
      listen = a.listen({ placeholder: m.mode === 'handsfree' ? 'Listening… tap again to send' : 'Listening…' });
    // In a live conversation (Alfred.convo) what they say isn't written out: it's a conversation, not dictation.
    } else if (m.type === 'partial') { if (!Alfred.convo) { listen?.set(m.text); if (notchOn()) N().heard(m.text); } }
    else if (m.type === 'level') { listen?.level(m.v); if (notchOn()) N().level(m.v); }
    else if (m.type === 'state' && m.state === 'processing') listen?.processing();
    else if (m.type === 'final') {
      heardText = true;
      if (notchOn()) { if (!Alfred.convo) N().heard(m.text); N().think(); }
      // Keep what was heard on screen until the agent starts thinking.
      if (listen) { (Alfred.convo ? listen : listen.set(m.text)).processing(); heard = listen; listen = null; }
      Alfred.sfx?.play('heard');
    } else if (m.type === 'state' && m.state === 'idle') {
      // Nothing was heard (or it was cancelled): no answer is coming for that talk.
      if (m.cancelled || !heardText) { waveTurn = false; if (notchOn() && !responding && !ask) N().close(); }
      // Heard, but no turn ever started (or it never ended): don't leave 'Thinking' up for good.
      // Only for this take: a newer one (talking again within the 20 s) keeps its capsule.
      else if (notchOn()) { const take = listenTake; setTimeout(() => { if (take === listenTake && !responding && !ask && Alfred.notch?.active) N().close(); }, 20000); }
      heardText = false;
      listen?.close(); listen = null;
      if (heard) { const h = heard; setTimeout(() => { if (heard === h) { h.close(); heard = null; } }, 4000); }
    }
  }

  // ---------- Live mode (a Gemini Live call) ----------
  // The call has its own listening bubble, never the voice helper's listening state, so an Allow that's open stays
  // open (in Classic, starting to talk closes it as a no). Her words come through the agent stream, as in Classic.
  // The bubble opens when the call does and again when they speak; between turns her reply stays up.
  // liveOn: a call is open or being made (Esc hangs it up, so Esc is held meanwhile).
  let liveHint = 'Live · Listening…', liveFresh = false, liveOn = false; // fresh: the bubble still says Connecting
  function onLive(m) {
    const a = getAgent();
    if (m.state) liveOn = m.state !== 'closed';
    if (m.turn) { liveFresh = false; if (!notchOn()) { listen?.close(); listen = null; } return; }
    if (m.state === 'closed') { liveFresh = false; listen?.close(); listen = null; if (notchOn() && !responding) N().close(); return; }
    if (m.hint) liveHint = m.hint;
    const open = () => { if (!listen && !ask) { endTalk(); listen = a.listen({ placeholder: liveHint }); } };
    if (m.heard != null) { liveFresh = false; if (notchOn()) N().heard(m.heard); else { open(); listen?.set(m.heard); } return; }
    if (m.state === 'connecting' || (m.state === 'listening' && liveFresh)) {
      liveFresh = m.state === 'connecting';
      if (notchOn()) { N().listen(); return; }
      listen?.close(); listen = null; open();
    } else if (m.state === 'thinking') { if (notchOn()) N().think(); else listen?.processing(); }
  }

  // Moved to the screen the cursor is on: drop the sidekick from its old spot and hold messages until
  // the page has its new size and the cursor's new position, so it appears right beside the cursor.
  let held = null;
  const flush = () => {
    if (!held) return;
    const q = held.q; clearTimeout(held.t); held = null;
    dispatchEvent(new Event('resize')); // the screen's scale may differ even when its size doesn't
    for (const m of q) window.__jarvisHost(m);
  };
  addEventListener('resize', () => { if (pinAsk) requestAnimationFrame(() => pinAt(pinAsk)); });

  window.__jarvisMoved = () => {
    dropAutoListen();
    const a = getAgent();
    if (ask) finishAsk(null);
    endTalk(); listen?.close(); listen = null;
    if (a?.visible) a.hide({ instant: true });
    Alfred.notch?.close();
    if (held) return;
    held = { q: [], t: setTimeout(flush, 150) };
    addEventListener('resize', () => requestAnimationFrame(() => requestAnimationFrame(flush)), { once: true });
  };

  // Pin Alfred: a corner (top-right, bottom-left, ...) or screen px, kept clear of the work area edges.
  const pinAt = (m) => {
    const a = getAgent();
    if (!a) return null;
    pinAsk = m.release ? null : m;
    if (m.release) { a.unpin?.(); return null; }
    const S = Alfred.safe ?? {};
    const r = a.pos?.r ?? 36;
    const pad = Number.isFinite(m.margin) ? Math.max(0, m.margin) : 14;
    const c = String(m.corner || '').toLowerCase();
    // Its whole drawing, not just the body: the same room agent.js keeps (spotOK), with the bubble above it.
    const side = r * 1.6, top = r * 1.8, low = r * 1.5;
    const L = (S.left || 0) + side, Rt = innerWidth - (S.right || 0) - side, T = (S.top || 0) + top, B = innerHeight - (S.bottom || 0) - low;
    let x = Number.isFinite(m.x) ? m.x : /right/.test(c) ? Rt - pad : /left/.test(c) ? L + pad : innerWidth / 2;
    let y = Number.isFinite(m.y) ? m.y : /bottom/.test(c) ? B - pad : /top/.test(c) ? T + pad : innerHeight / 2;
    x = Math.max(L, Math.min(Rt, x));
    y = Math.max(T, Math.min(B, y));
    a.pin?.(Math.round(x), Math.round(y));
    return { x: Math.round(x), y: Math.round(y) };
  };

  // One photo from the camera for look_through_camera (sidecar camera.mjs): open it, let it settle (webcams start dark
  // and adjust), keep one frame as a JPEG, and close it again straight away, so the camera light is on for a moment only.
  const CAMERA_ERRORS = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none', NotReadableError: 'busy', AbortError: 'busy' };
  // A scan's clean-up: greys, then the darkest 2% to black and the lightest 10% (the paper) to white, with a gentle
  // curve so ink stays dark. Done on this computer; the picture never goes anywhere but the sidecar.
  function scanLook(cx, w, h) {
    const img = cx.getImageData(0, 0, w, h), d = img.data, hist = new Uint32Array(256), n = w * h;
    for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0; d[i] = g; hist[g]++; }
    const at = (q) => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s >= n * q) return v; } return 255; };
    const lo = at(0.02), hi = Math.max(lo + 16, at(0.9));
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(Math.min(1, Math.max(0, (v - lo) / (hi - lo))), 1.35);
    for (let i = 0; i < d.length; i += 4) { const g = lut[d[i]]; d[i] = d[i + 1] = d[i + 2] = g; }
    cx.putImageData(img, 0, 0);
  }
  // The phone (phone.mjs, with full control): a click where they named a cell, a key, and the screenshot with its
  // grid drawn on (Node can't draw on pictures; this page can). Positions are fractions of the screen, so this page,
  // which covers the screen, turns them into its own points for the shell's air_mouse.
  // A picture (a data: URL or base64 PNG/JPEG) as a skin: its middle square, 48×48, as brightness with a little
  // more contrast so the face in it reads through the dither.
  async function skinFrom(data) {
    const img = new Image();
    img.src = String(data).startsWith('data:') ? data : `data:image/png;base64,${data}`;
    await img.decode();
    const N = 48, c = document.createElement('canvas'); c.width = N; c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true }), side = Math.min(img.naturalWidth, img.naturalHeight);
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data, l = new Float32Array(N * N);
    let lo = 1, hi = 0;
    for (let i = 0; i < N * N; i++) { const v = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255; l[i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let i = 0; i < l.length; i++) l[i] = Math.min(1, Math.max(0, (l[i] - lo) / Math.max(0.05, hi - lo)));
    return { w: N, h: N, l };
  }
  // Find my PC (phone.mjs): a loud two-tone alarm (its own audio, so it rings even with sounds off) and a big
  // message across the screen, until the phone says stop or a minute passes.
  let ring = null;
  function ringScreen(m) {
    if (ring) { clearInterval(ring.timer); ring.box.remove(); ring.ac.close().catch(() => {}); ring = null; }
    if (!m.on) return;
    const ac = new AudioContext(), g = ac.createGain(); g.gain.value = 0.9; g.connect(ac.destination);
    const beep = () => {
      const t = ac.currentTime;
      for (const [f, at] of [[1046, 0], [1568, 0.22], [1046, 0.44], [1568, 0.66]]) {
        const o = ac.createOscillator(), e = ac.createGain(); o.type = 'square'; o.frequency.value = f;
        e.gain.setValueAtTime(0.0001, t + at); e.gain.linearRampToValueAtTime(0.6, t + at + 0.01); e.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.2);
        o.connect(e); e.connect(g); o.start(t + at); o.stop(t + at + 0.21);
      }
    };
    ac.resume().catch(() => {}); beep();
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    Object.assign(box.style, { position: 'fixed', inset: '0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '18px', background: 'rgba(3, 20, 22, 0.82)', color: '#e6fffa', font: '700 42px system-ui, sans-serif', textAlign: 'center', zIndex: '2147483000', pointerEvents: 'none', padding: '40px' });
    box.append(Object.assign(document.createElement('div'), { textContent: '📱 Found me!' }), Object.assign(document.createElement('div'), { textContent: m.text || 'Someone is looking for this computer from their phone.', style: 'font-size:24px;font-weight:500;max-width:900px' }), Object.assign(document.createElement('div'), { textContent: 'Send stop from your phone, or pick Stop Ringing in the Alfred tray menu.', style: 'font-size:15px;font-weight:400;opacity:.75' }));
    window.AlfredTheme?.restyle(box); document.body.appendChild(box);
    ring = { ac, box, timer: setInterval(beep, 1200) };
  }
  async function phoneRemote(m) {
    const done = (extra) => send({ type: 'remote_done', id: m.id, ...extra });
    try {
      if (m.action === 'tap') {
        const x = Math.max(0, Math.min(1, m.fx)) * innerWidth, y = Math.max(0, Math.min(1, m.fy)) * innerHeight;
        await invoke('air_mouse', { x, y, button: null });
        await new Promise((r) => setTimeout(r, 60));
        await invoke('air_mouse', { x, y, button: m.how === 'right' ? 'right' : 'click' });
        if (m.how === 'double') { await new Promise((r) => setTimeout(r, 90)); await invoke('air_mouse', { x, y, button: 'click' }); }
        return done({ ok: true });
      }
      if (m.action === 'key') { await invoke('air_key', { key: String(m.key) }); return done({ ok: true }); }
      // Whether a screenshot is (nearly) all black: a locked or sleeping screen. Fewer than 1% of pixels show anything.
      if (m.action === 'dark') {
        const img = new Image();
        img.src = `data:image/jpeg;base64,${m.data}`;
        await img.decode();
        const c = document.createElement('canvas'); c.width = 64; c.height = 36;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 64, 36);
        const d = g.getImageData(0, 0, 64, 36).data;
        let lit = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
        return done({ ok: true, dark: lit < 64 * 36 * 0.01 });
      }
      if (m.action === 'grid') {
        const img = new Image();
        img.src = `data:image/jpeg;base64,${m.data}`;
        await img.decode();
        const v = m.view ?? { x0: 0, y0: 0, x1: 1, y1: 1 }, cols = m.cols ?? 8, rows = m.rows ?? 6;
        const sx = v.x0 * img.naturalWidth, sy = v.y0 * img.naturalHeight, sw = (v.x1 - v.x0) * img.naturalWidth, sh = (v.y1 - v.y0) * img.naturalHeight;
        // Readable on a phone: at most 1400 wide, and a zoomed cell blown up to at least 900.
        const k = Math.min(1400 / sw, Math.max(1, 900 / sw)), w = Math.round(sw * k), h = Math.round(sh * k);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d');
        g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        const cw = w / cols, ch = h / rows, fs = Math.max(13, Math.min(26, Math.round(Math.min(cw, ch) / 4)));
        g.lineWidth = 2; g.strokeStyle = 'rgba(255, 45, 85, 0.85)';
        for (let i = 1; i < cols; i++) { g.beginPath(); g.moveTo(i * cw, 0); g.lineTo(i * cw, h); g.stroke(); }
        for (let j = 1; j < rows; j++) { g.beginPath(); g.moveTo(0, j * ch); g.lineTo(w, j * ch); g.stroke(); }
        g.font = `700 ${fs}px system-ui, sans-serif`; g.textBaseline = 'top';
        for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
          const label = `${String.fromCharCode(65 + i)}${j + 1}`, tw = g.measureText(label).width + 8;
          g.fillStyle = 'rgba(0, 0, 0, 0.62)'; g.fillRect(i * cw + 3, j * ch + 3, tw, fs + 6);
          g.fillStyle = '#ffffff'; g.fillText(label, i * cw + 7, j * ch + 6);
        }
        return done({ ok: true, data: c.toDataURL('image/jpeg', 0.85).split(',')[1] ?? '' });
      }
      done({ ok: false, error: 'unknown action' });
    } catch (e) { done({ ok: false, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  async function snapCamera(m) {
    let stream = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera support here'), { name: 'NotFoundError' });
      const big = m.scan ? 1920 : 1280; // a scan wants every pixel of the page
      const video = { width: { ideal: big }, height: { ideal: Math.round(big * 0.5625) }, ...(m.device ? { deviceId: { exact: String(m.device) } } : {}) };
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      await new Promise((r) => setTimeout(r, 900));
      const w = v.videoWidth, h = v.videoHeight;
      if (!w || !h) throw new Error('the camera sent no picture');
      const scale = Math.min(1, big / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.round(w * scale); c.height = Math.round(h * scale);
      const cx = c.getContext('2d');
      cx.drawImage(v, 0, 0, c.width, c.height);
      if (m.scan) scanLook(cx, c.width, c.height);
      const data = c.toDataURL('image/jpeg', m.scan ? 0.9 : 0.82).split(',')[1] ?? '';
      send({ type: 'camera_frame', id: m.id, ok: true, data, w: c.width, h: c.height });
    } catch (e) {
      send({ type: 'camera_frame', id: m.id, ok: false, error: CAMERA_ERRORS[e?.name] ?? 'other', message: String(e?.message ?? e).slice(0, 200) });
    } finally {
      for (const t of stream?.getTracks() ?? []) t.stop();
    }
  }

  // Hand gestures (air.js): a thumbs up or down answers an Allow prompt on screen, an open palm stops an answer.
  // Each says whether there was something to act on.
  Alfred.answerPrompt = (yes) => { if (!ask?.choices || !ask.id) return false; finishAsk(yes ? 'yes' : null); return true; };
  Alfred.hush = () => {
    if (!responding && !Alfred.voiceOut?.playing()) return false;
    send({ type: 'menu', id: 'stop', via: 'gesture' }); Alfred.voiceOut?.stop();
    return true;
  };

  window.__jarvisHost = (m) => {
    Alfred.wake?.(); // the frame loop naps while the sidekick is hidden
    if (m.kind === 'speech') { Alfred.voiceOut?.handle(m); return; } // plays on, even while it changes screens
    if (m.kind === 'volume') { Alfred.voiceOut?.setVolume(m.v); if (Alfred.sfx) Alfred.sfx.volume = m.v; return; }
    if (m.kind === 'camera_snap') { snapCamera(m); return; } // never queued: the sidecar is waiting for it
    if (m.kind === 'remote') { phoneRemote(m); return; } // the phone's tap, keys and grid pictures (phone.mjs)
    if (m.kind === 'air' || m.kind === 'air_do' || m.kind === 'air_gestures' || m.kind === 'air_feel') { Alfred.air?.handle(m); return; } // hand tracking (air.js)
    if (m.kind === 'presence') { Alfred.presence?.handle(m); return; } // watching while they work (presence.js)
    // The health check: how many cameras and mics this page can see (names aren't sent).
    if (m.kind === 'health_page') { (navigator.mediaDevices?.enumerateDevices?.() ?? Promise.resolve([])).then((ds) => send({ type: 'health_page', id: m.id, cams: ds.filter((d) => d.kind === 'videoinput').length, mics: ds.filter((d) => d.kind === 'audioinput').length })).catch(() => send({ type: 'health_page', id: m.id, cams: 0, mics: 0 })); return; }
    if (m.kind === 'meeting') { Alfred.meeting?.handle(m); return; } // meeting notes: the mic in pieces (meeting.js)
    if (m.kind === 'decode_audio') { Alfred.decodeAudio?.handle(m); return; } // a voice message from the phone (decode.js)
    if (held) { held.q.push(m); return; }
    if (m.kind === 'notch') { if (Alfred.notch) { Alfred.notch.enabled = !!m.on; if (m.style) Alfred.notch.style = m.style; if (!m.on) Alfred.notch.close(); else sendAlfredAway(); } return; }
    if (m.kind === 'sound') { if (Alfred.sfx) Alfred.sfx.enabled = m.on; return; }
    if (m.kind === 'keep_replies') { Alfred.keepReplies = !!m.on; return; }
    if (m.kind === 'size') { for (const t of Alfred.tiles ?? []) t.creature.setForm?.(m.size); return; }
    // Their own look (fun.mjs): a saved skin, or a picture to make one from (sent back to be kept).
    if (m.kind === 'skin') { for (const t of Alfred.tiles ?? []) t.creature.setSkin?.(m.skin ?? null); return; }
    if (m.kind === 'skin_png') { skinFrom(m.data).then((sk) => { for (const t of Alfred.tiles ?? []) t.creature.setSkin?.(sk); send({ type: 'skin_data', id: m.id, skin: sk && { w: sk.w, h: sk.h, l: Array.from(sk.l, (v) => Math.round(v * 100) / 100) } }); }, (e) => send({ type: 'skin_data', id: m.id, error: String(e?.message ?? e).slice(0, 120) })); return; }
    if (m.kind === 'ring') { ringScreen(m); return; }
    if (m.kind === 'captions' || m.kind === 'qr' || m.kind === 'timers' || m.kind === 'ambience') { Alfred.extras?.handle(m); return; } // extras.js // find my PC, from the phone
    if (m.kind === 'saver') { Alfred.saver = !!m.on; return; } // battery saver: lighter animation and camera checks
    if (m.kind === 'pet') { for (const t of Alfred.tiles ?? []) t.creature.pet?.(m.mood); return; }
    // The theme (theme.js) is read when a page loads: a different one is saved and the overlay reloads in it.
    if (m.kind === 'theme') {
      const T = window.AlfredTheme;
      if (T && T.THEMES.includes(m.theme) && m.theme !== T.name) { try { localStorage.setItem(T.KEY, m.theme); } catch { /* no storage */ } location.reload(); }
      return;
    }
    if (m.kind === 'outfit') { for (const t of Alfred.tiles ?? []) { if (Array.isArray(m.outfits)) t.creature.setOutfits?.(m.outfits); else t.creature.setOutfit?.(m.outfit); } return; } // avatar_outfit
    if (m.kind === 'ambient') { Alfred.ambient?.handle(m); return; } // the idle clock (ambient.js)
    if (m.kind === 'look') {
      for (const t of Alfred.tiles ?? []) t.creature.setLook?.(m.look);
      field.setAttribute('aria-label', `Message for ${NAMES[m.look] ?? NAMES.jarvis}`);
      if (Alfred.notch) { Alfred.notch.name = NAMES[m.look] ?? NAMES.jarvis; Alfred.notch.look = m.look; }
      return;
    }
    if (!getAgent()) return;
    if (m.kind === 'avatar_pin') { pinAt(m); return; }
    if (m.kind === 'agents') {
      // A launch flies out of the visible Alfred (or from the cursor); the hatch, when there is one, wins.
      const a = getAgent();
      Alfred.agentHome?.event(m.e, { from: a.visible ? [a.pos.x, a.pos.y] : cursor });
      return;
    }
    if (m.kind === 'hands') {
      // on/off: it is acting in another app. In between: where each step lands (global screen points) and when a
      // step takes the real cursor; the Sidekick hops there in its cursor form instead of chasing the cursor.
      const hand = getAgent().hand;
      if (m.step) {
        const [x, y, w, h] = m.step.bounds, o = Alfred.origin ?? { x: 0, y: 0 }, px = x + w / 2 - o.x, py = y + h / 2 - o.y;
        // A spot on another display isn't this overlay's to show.
        if (px >= 0 && py >= 0 && px <= innerWidth && py <= innerHeight) { hand?.begin(); hand?.at(px, py, { tap: !m.step.hover }); }
      } else if (m.borrow) hand?.begin();
      else { handsBusy = !!m.on; if (handsBusy) setHot(false); else hand?.end(); }
      return;
    }
    // Launch (and the relaunch after an update): the capsule says hi when it's on, else Alfred waves by the cursor.
    if (m.kind === 'greet') { if (notchOn()) N().hello(); else getAgent().act('wave'); return; }
    if (m.kind === 'intro') { if (capR()) N().say(m.text); else getAgent().intro(m.x, m.text); return; }
    if (m.kind === 'esc') { onEsc(); return; }
    if (m.kind === 'summon') {
      // ⌃⌥S toggles; the menu's Show Sidekick only ever shows. With the capsule on, it's the capsule that comes out.
      if (notchOn()) {
        sendAlfredAway();
        if (!N().active) N().hello();
        else if (!m.show) {
          if (responding || Alfred.voiceOut?.playing()) { send({ type: 'menu', id: 'stop', via: 'hide' }); Alfred.voiceOut?.stop(); }
          N().close();
        }
        return;
      }
      const a = getAgent();
      if (m.show || !a.visible) { if (a.show({ summoned: true })) a.act('wave'); Alfred.agentHome?.show?.(); }
      else {
        // Sent away mid-answer: it stops talking too, like Esc (#108).
        if (responding || Alfred.voiceOut?.playing()) { send({ type: 'menu', id: 'stop', via: 'hide' }); Alfred.voiceOut?.stop(); }
        a.hide();
        // The agents' corner is part of the same summon: it leaves too, and comes back with the next one.
        Alfred.agentHome?.hide?.();
      }
      return;
    }
    if (m.kind === 'say') { if (!ask || ask.bar) { if (capR()) N().say(m.text); else getAgent().say(m.text, { mood: m.mood ?? null }); } } // the field leaves the bubble free
    else if (m.kind === 'ask') openAsk(m);
    else if (m.kind === 'cancel_ask') { if (ask?.id === m.id) { ask.id = null; finishAsk(null); } }
    else if (m.kind === 'agent') onAgent(m.e);
    else if (m.kind === 'voice') onVoice(m);
    else if (m.kind === 'live') onLive(m);
    else if (m.kind === 'list') Alfred.ink?.reminders(m);
    // A live conversation started or ended (sidecar liveconvo.mjs; Gemini Live calls are kind 'live'): replies are heard, not captioned (agent.js), meanwhile.
    // convoSpoken: replies are said out loud, so their bubbles can go (with replies as text only, they stay).
    else if (m.kind === 'convo') { Alfred.convo = !!m.on; Alfred.convoSpoken = !!m.on && !!m.spoken; Alfred.sfx?.play(m.on ? 'listen' : 'tick'); }
    else if (m.kind === 'front_window') Alfred.sidebar?.front(m);
  };

  // ---------- Esc ----------
  // While it's on screen, Esc stops an answer (and the voice), or sends it away when it's idle. The shell holds a
  // global Esc only meanwhile (other apps don't get Esc while it does), so this overlay says when it's up.
  // A drawing counts while it plays and while its marks are still on the screen (frames, loops: Esc is their only
  // way out once Alfred has gone). Cards left on screen have their own close button and don't hold Esc. The
  // reminders card does while it shows (it goes by itself in a few seconds).
  // A voice turn counts too: on macOS the sidekick steps away while the mic is on and until the answer shows.
  // So does a Live call, open or being made: Esc hangs it up, the same hang-up as a tap of the talk chord.
  const up = () => !!(liveOn || getAgent()?.visible || responding || Alfred.notch?.active || ask || Alfred.panel?.isOpen || Alfred.ink?.playing || Alfred.ink?.loose || Alfred.ink?.reminding || hearing || waveTurn || Alfred.voiceOut?.playing());
  function onEsc() {
    dropAutoListen();
    const a = getAgent();
    if (!a || !up()) return;
    if (ask) { finishAsk(null); return; }
    if (liveOn) { send({ type: 'live_hangup', via: 'esc' }); return; }
    if (hearing) { hearing = false; send({ type: 'listen_cancel' }); return; }
    if (responding || Alfred.voiceOut?.playing()) { send({ type: 'menu', id: 'stop', via: 'esc' }); Alfred.voiceOut?.stop(); return; }
    // A drawing on screen: Esc takes it all away (and the sidecar forgets its parts).
    if (Alfred.ink?.busy) { Alfred.ink.clear({ all: true }); send({ type: 'ink_cleared' }); return; }
    if (Alfred.panel?.isOpen) Alfred.panel.close();
    endTalk(); listen?.close(); listen = null;
    Alfred.notch?.close();
    if (a.visible) a.hide();
  }
  let escUp = null;
  setInterval(() => {
    const on = up();
    if (on !== escUp) { escUp = on; invoke('esc_watch', { on }).catch(() => { escUp = null; }); }
  }, 150);

  // Start hidden in auto mode and tell the brain we're listening. It replies with the sound setting,
  // and a greeting wave unless the setup guide is about to open.
  const ready = () => {
    const a = getAgent();
    if (!a) return setTimeout(ready, 150);
    a.setAuto(true);
    a.hide({ instant: true });
    send({ type: 'ui_ready' });
  };
  ready();
})();
