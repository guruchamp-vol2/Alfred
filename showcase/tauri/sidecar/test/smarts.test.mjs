// Smarter Alfred (smarts.mjs and its wiring): memory as it goes, the daily recap, choosing a model by how hard a
// request is, seeing "this", project memory, routine ideas, nudging a quiet agent, plan first, and lessons from
// corrections (at the computer and from the phone). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NUDGE, RECAP_TIMES, SELF_CHECK, agentQuiet, createProjects, dayOf, difficulty, memoryDue, projectLine, recapData, recapDue, routineIdea, wantsScreen } from '../smarts.mjs';
import { soundsWrong } from '../brain.mjs';
import { createScreenTime } from '../habits.mjs';
import { createPhone } from '../phone.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ---------------------------------------------------------------- memory as it goes
{
  const now = 10_000_000;
  assert.equal(memoryDue({ turns: 8, lastAt: now - 10 * 60_000, now }), true, 'every 8 requests');
  assert.equal(memoryDue({ turns: 8, lastAt: now - 60_000, now }), false, 'not twice within 3 minutes');
  assert.equal(memoryDue({ turns: 3, lastAt: 0, lastTurnAt: now - 7 * 60_000, now }), true, 'a few requests, then quiet');
  assert.equal(memoryDue({ turns: 2, lastAt: 0, lastTurnAt: now - 7 * 60_000, now }), false);
  assert.equal(memoryDue({ turns: 4, lastAt: 0, lastTurnAt: now - 60_000, now }), false, 'still talking');
}

// ---------------------------------------------------------------- the daily recap
{
  const at = (h, m, day = 6) => new Date(2026, 11, day, h, m).getTime();
  assert.ok(RECAP_TIMES.includes('21:30') && RECAP_TIMES[0] === 'off');
  assert.equal(recapDue({ at: 'off', now: at(21, 30) }), false);
  assert.equal(recapDue({ at: '21:30', now: at(21, 29) }), false);
  assert.equal(recapDue({ at: '21:30', now: at(21, 31) }), true);
  assert.equal(recapDue({ at: '21:30', now: at(22, 45) }), true, 'asleep at the time: later that evening');
  assert.equal(recapDue({ at: '21:30', now: at(23, 40) }), false, 'too late: not the next morning either');
  assert.equal(recapDue({ at: '21:30', now: at(21, 40), lastDay: dayOf(at(21, 40)) }), false, 'once a day');
  assert.equal(recapDue({ at: '25:99', now: at(21, 40) }), false);
  const d = recapData({ asked: ['fix my essay', 'play music'], screen: 'Chrome: 2h\nCode: 1h', done: ['email Sam'], open: ['call mum'], tomorrow: ['dentist'] });
  assert.match(d, /Asked me today \(2\):\n- fix my essay\n- play music/);
  assert.match(d, /Screen time: Chrome: 2h; Code: 1h/);
  assert.match(d, /Done today:\n- email Sam/); assert.match(d, /Still open:\n- call mum/); assert.match(d, /Due tomorrow:\n- dentist/);
  assert.match(recapData({}), /Asked me nothing today\.\nNothing left open\./);
}

// ---------------------------------------------------------------- how hard: the model it goes to
{
  for (const t of ['hi', 'thanks!', 'what time is it?', 'pause', 'open spotify', 'volume up', 'remind me to call mum at 5']) assert.equal(difficulty(t), 'easy', t);
  for (const t of ['debug why my sidecar crashes on start', 'build me a website for my dog walking business', 'fix this bug in my code', 'research the best laptops under 1000 and compare them in depth',
    'open vs code, then make a new file, then write a hello world and finally run it', 'why does my game lag when I alt tab and how can I fix it properly']) assert.equal(difficulty(t), 'hard', t);
  for (const t of ['what is the capital of France', 'tell me a joke', 'how tall is Everest']) assert.equal(difficulty(t), 'normal', t);
  assert.equal(difficulty('(System, not Dee: reminders are due)'), 'normal', 'the app\'s own turns aren\'t judged');
}

// ---------------------------------------------------------------- "this": the screen goes along
{
  for (const t of ["what's wrong with this code?", 'summarise this page', 'explain this error', "what's on my screen", 'translate this', 'what is this?', 'proofread this email']) assert.equal(wantsScreen(t), true, t);
  for (const t of ['what is this weather like tomorrow in Paris', 'play this song again', 'remind me about this tomorrow', 'hi', '(System: x)']) assert.equal(wantsScreen(t), false, t);
}

// ---------------------------------------------------------------- project memory
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-projects-'));
  try {
    let t = 1000;
    const P = createProjects({ file: path.join(dir, 'projects.json'), now: () => t++ });
    await P.note('Alfred V2', 'Build with ./build.sh dev; stop Alfred first');
    await P.ensure('Alfred V2', ['Jarvis-V2', 'sidecar']);
    await P.note('History essay', 'Due Friday, 1500 words');
    assert.equal((await P.list()).length, 2);
    // The window in front picks the project; else the chosen one; else none.
    assert.equal((await P.detect('Code - sidekick.mjs - Jarvis-V2 - Visual Studio Code'))?.name, 'Alfred V2');
    assert.equal(await P.detect('Spotify'), null);
    await P.switchTo('History essay');
    assert.equal((await P.detect('Spotify')).name, 'History essay', 'the chosen one when no window says');
    assert.equal((await P.detect('jarvis-v2 in Explorer')).name, 'Alfred V2', 'a window beats the choice');
    assert.equal(await P.switchTo('Nope'), null);
    const line = projectLine(await P.detect('Jarvis-V2'), { auto: true });
    assert.match(line, /Project in play: Alfred V2 \(its window is in front\)/); assert.match(line, /- Build with \.\/build\.sh dev/);
    assert.equal(projectLine(null), '');
    assert.equal(await P.forgetNote('Alfred V2', 'build.sh'), 1);
    assert.equal(await P.remove('History essay'), true);
    assert.equal(await P.current(), null, 'the chosen one went with it');
    await assert.rejects(P.note('', 'x'), /name/);
    // Kept on disk for next time.
    assert.equal((await createProjects({ file: path.join(dir, 'projects.json') }).list())[0].name, 'Alfred V2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- routine ideas from screen time
{
  const day = { Chrome: 480, Discord: 490, Spotify: 500, Steam: 900 };
  assert.deepEqual(routineIdea([day, day, day, { Chrome: 470, Discord: 480 }, { Chrome: 470, Discord: 480 }]).apps.sort(), ['Chrome', 'Discord'], 'Spotify on 3 of 5 mornings, Steam late: left out');
  assert.equal(routineIdea([day, day]), null, 'too few days');
  assert.equal(routineIdea([{ Chrome: 480 }, { Chrome: 480 }, { Chrome: 480 }, { Chrome: 480 }]), null, 'one app is no routine');
  // Screen time keeps when each app was first in front each day, and the report leaves it out.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-firsts-'));
  try {
    let t = new Date(2026, 11, 5, 8, 15).getTime();
    const st = createScreenTime({ file: path.join(dir, 'st.json'), now: () => t });
    await st.add('chrome.exe', 30); t += 3600_000; await st.add('chrome.exe', 30); await st.add('Code', 30);
    t = new Date(2026, 11, 6, 10, 0).getTime();
    assert.deepEqual((await st.firsts(1))[0], { chrome: 495, Code: 555 });
    t = new Date(2026, 11, 5, 20, 0).getTime();
    assert.doesNotMatch(await st.report('today'), /@first/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- a quiet agent, and the self-check
{
  assert.equal(agentQuiet({ quietMs: 30_000, stuckMs: 180_000 }), null);
  assert.equal(agentQuiet({ quietMs: 95_000, stuckMs: 180_000 }), 'nudge');
  assert.equal(agentQuiet({ quietMs: 95_000, stuckMs: 180_000, nudged: true }), null, 'nudged once');
  assert.equal(agentQuiet({ quietMs: 180_000, stuckMs: 180_000, nudged: true }), 'stop');
  assert.match(NUDGE, /different approach/); assert.match(SELF_CHECK, /^Before you finish, check your work/);
  assert.match(read('../agents.mjs'), /agentQuiet\(\{ quietMs: t - p\.event, stuckMs: LIMITS\.stuckMs, nudged: !!p\.nudged \}\)/);
  assert.match(read('../agentrun.mjs'), /if \(!checked && toolsUsed >= 3\) \{ checked = true; return SELF_CHECK; \}/);
}

// ---------------------------------------------------------------- corrections are lessons, from the phone too
{
  for (const t of ['i told you to send it not scroll up', 'that is not what I asked', 'you misunderstood', "that's not it", 'wrong window', 'no, the other one']) assert.equal(soundsWrong(t), true, t);
  for (const t of ['thanks that worked', 'can you tell me a joke', 'I told my friend about you']) assert.equal(soundsWrong(t), false, t);
  const tr = { sent: [], max: 4000, check: async () => ({}), send: async (tok, chat, text) => { tr.sent.push(text); }, open: () => ({ close() {} }) };
  const lessons = [];
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {},
    start: async () => 'ag1', soundsWrong, onCorrection: (text, earlier) => lessons.push({ text, earlier: earlier.map((l) => l.who) }) });
  const msg = (text) => ({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  await phone.handle(msg('in vs code send claude a test message'));
  await phone.ended({ id: 'ag1', state: 'done', result: { outcome: 'Scrolled up in Discord.' } });
  await phone.handle(msg('i told you to send the message in vs code not to scroll up'));
  assert.equal(lessons.length, 1);
  assert.deepEqual(lessons[0].earlier, ['you', 'jarvis']);
  await phone.handle(msg('thanks'));
  assert.equal(lessons.length, 1, 'only corrections');
}

// ---------------------------------------------------------------- plan first, and project memory, as tools
{
  const noop = async () => {};
  const asked = [], plans = [];
  let planOn = true, answer = 'Go ahead';
  const store = { names: {}, cur: null };
  const projects = {
    current: async () => (store.cur ? { name: store.cur } : null), list: async () => Object.keys(store.names).map((n) => ({ name: n, notes: store.names[n].length, keys: [n.toLowerCase()] })),
    ensure: async (n) => { store.names[n] ??= []; return { name: n, notes: store.names[n].map((text) => ({ text })) }; }, note: async (n, t) => { (store.names[n] ??= []).push(t); return { name: n, notes: store.names[n] }; },
    forgetNote: async () => 1, remove: async (n) => delete store.names[n], switchTo: async (n) => { store.cur = n; return n ? { name: n } : null; },
  };
  const { tools } = createTools({ allowActions: true, ui: () => {}, ask: async (q) => { asked.push(q); return answer; }, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Dee',
    onPlan: (a) => plans.push(a), planFirst: () => planOn, projects });
  const plan = tools.find((t) => t.name === 'plan_steps');
  assert.match(await plan.execute({ steps: ['Open VS Code', 'Write the file', 'Run it'], confirm: true }, {}), /They said go/);
  assert.match(asked[0].placeholder, /My plan:\n1\. Open VS Code\n2\. Write the file\n3\. Run it\nGo ahead\?/);
  assert.deepEqual(plans[0].steps, ['Open VS Code', 'Write the file', 'Run it'], 'the checklist shows while it asks');
  answer = 'Change it';
  assert.match(await plan.execute({ steps: ['a', 'b', 'c'], confirm: true }, {}), /didn't say go\. Don't start/);
  planOn = false;
  assert.equal(await plan.execute({ steps: ['a', 'b'], confirm: true }, {}), 'ok', 'plan first off: just the checklist');
  const pm = tools.find((t) => t.name === 'project_memory');
  assert.match(await pm.execute({ action: 'note', text: 'x' }), /Say which project/);
  assert.match(await pm.execute({ action: 'switch', name: 'Alfred V2' }), /Working on Alfred V2/);
  assert.match(await pm.execute({ action: 'note', text: 'Release with a v tag' }), /Noted for Alfred V2 \(1 notes\)/);
  assert.match(await pm.execute({ action: 'list' }), /Alfred V2: 1 note .*\[chosen\]/);
  assert.match(await pm.execute({ action: 'show' }), /- Release with a v tag/);
  assert.equal(activityOf('project_memory', { action: 'note' })[0], 'Noting it for the project');
}

// ---------------------------------------------------------------- wiring in the sidecar
{
  const side = read('../sidekick.mjs');
  assert.match(side, /if \(!want && !system && hybridActive\(\) && config\.byDifficulty !== false\)/, 'difficulty routing, after a named model and a job kind');
  assert.match(side, /why !== 'easy'\) \{ stickyPick/, 'a quick request doesn\'t pin the fast model');
  assert.match(side, /wantsScreen\(turnWords\) \? await screenNow\(\) : null/);
  assert.match(side, /memoryDue\(\{ turns: memTurns, lastAt: lastMemAt, lastTurnAt, now \}\)/);
  assert.match(side, /recapDue\(\{ at: config\.recapAt \?\? 'off'/);
  assert.match(side, /\$\{kitLine\(\)\}\$\{smartLine\(\)\}/);
  assert.match(side, /onCorrection: \(text, earlier\) => \{ if \(learningOn\(\)\) lessonPass/);
  const panel = read('../../../panel/panel.js');
  for (const id of ['planfirst', 'bydifficulty', 'seethis', 'routinetips']) assert.ok(panel.includes(`act('${id}')`), id);
  assert.ok(panel.includes('act(`recap_${x}`)'));
}

console.log('smarts tests: passed');
