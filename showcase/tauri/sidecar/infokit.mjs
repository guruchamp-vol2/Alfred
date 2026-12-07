// Information without a key or an account: sports scores (ESPN's public scoreboards), rain on the way (Open-Meteo),
// and the network (a speed test against Cloudflare, the Wi-Fi signal from netsh). Every address goes through the
// same check as web_fetch. The reading of each is plain arithmetic, tested in test/daily.test.mjs.

// ---------------------------------------------------------------- sports
export const LEAGUES = {
  nfl: 'football/nfl', 'college football': 'football/college-football', nba: 'basketball/nba', wnba: 'basketball/wnba', 'college basketball': 'basketball/mens-college-basketball',
  mlb: 'baseball/mlb', nhl: 'hockey/nhl', 'premier league': 'soccer/eng.1', epl: 'soccer/eng.1', 'la liga': 'soccer/esp.1', bundesliga: 'soccer/ger.1', 'serie a': 'soccer/ita.1',
  'ligue 1': 'soccer/fra.1', mls: 'soccer/usa.1', 'champions league': 'soccer/uefa.champions',
};
export const leagueUrl = (key) => `https://site.api.espn.com/apis/site/v2/sports/${LEAGUES[key]}/scoreboard`;
/** A scoreboard's games: [{ id, home, away, hs, as, state: pre|in|post, detail, teams: [names] }]. */
export function parseScoreboard(j) {
  return (j?.events ?? []).map((e) => {
    const c = e.competitions?.[0], t = c?.competitors ?? [], home = t.find((x) => x.homeAway === 'home') ?? t[0], away = t.find((x) => x.homeAway === 'away') ?? t[1];
    const name = (x) => x?.team?.displayName ?? x?.team?.name ?? '?';
    return { id: String(e.id), home: name(home), away: name(away), hs: home?.score ?? '', as: away?.score ?? '', state: e.status?.type?.state ?? c?.status?.type?.state ?? 'pre', detail: e.status?.type?.shortDetail ?? '',
      teams: [home, away].flatMap((x) => [x?.team?.displayName, x?.team?.shortDisplayName, x?.team?.abbreviation, x?.team?.name, x?.team?.location]).filter(Boolean).map((s) => String(s).toLowerCase()) };
  });
}
export const gameText = (g) => (g.state === 'pre' ? `${g.away} at ${g.home}: ${g.detail}` : `${g.away} ${g.as}, ${g.home} ${g.hs}${g.state === 'in' ? ` (${g.detail})` : ' (final)'}`);
/** Games with a team in them (a name, a nickname or an abbreviation). */
export const gamesFor = (games, team) => { const t = String(team ?? '').toLowerCase().trim(); return t ? games.filter((g) => g.teams.some((n) => n === t || n.includes(t))) : games; };
/** What changed since last time, worth a word: a game starting, a score changing, a game ending. */
export function scoreNews(prev, now) {
  const out = [];
  for (const g of now) {
    const p = prev.find((x) => x.id === g.id);
    if (!p) continue;
    if (p.state === 'pre' && g.state === 'in') out.push(`${g.away} at ${g.home} has started.`);
    else if (p.state !== 'post' && g.state === 'post') out.push(`Final: ${gameText(g)}.`);
    else if (g.state === 'in' && (p.hs !== g.hs || p.as !== g.as)) out.push(`Score: ${gameText(g)}.`);
  }
  return out;
}

// ---------------------------------------------------------------- rain on the way
export const geocodeUrl = (city) => `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
export const forecastUrl = (lat, lon) => `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,precipitation,weather_code&minutely_15=precipitation&forecast_minutely_15=8&timezone=auto`;
/** Rain within the next hour when it's dry now: { minutes, mm } (the first wet quarter-hour), else null. */
export function rainSoon(j, now = Date.now()) {
  const t = j?.minutely_15?.time ?? [], p = j?.minutely_15?.precipitation ?? [];
  if ((j?.current?.precipitation ?? 0) > 0.05) return null; // already raining: no news
  for (let i = 0; i < t.length; i++) {
    const at = Date.parse(`${t[i]}${/Z|[+-]\d\d:?\d\d$/.test(t[i]) ? '' : (j.utc_offset_seconds != null ? offset(j.utc_offset_seconds) : '')}`);
    const mins = Math.round((at - now) / 60_000);
    if (mins < 0 || mins > 60) continue;
    if ((p[i] ?? 0) >= 0.2) return { minutes: Math.max(5, mins), mm: p[i] };
  }
  return null;
}
const offset = (s) => { const sign = s < 0 ? '-' : '+', a = Math.abs(s); return `${sign}${String(Math.floor(a / 3600)).padStart(2, '0')}:${String(Math.floor((a % 3600) / 60)).padStart(2, '0')}`; };

// ---------------------------------------------------------------- the network
/** netsh wlan show interfaces → { ssid, signal (0..100), rx, tx (Mbps), radio } or null (no Wi-Fi). */
export function parseWlan(out) {
  const get = (k) => new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, 'mi').exec(String(out ?? ''))?.[1]?.trim();
  const sig = get('Signal');
  if (!sig) return null;
  return { ssid: get('SSID') ?? '', signal: Number(sig.replace('%', '')), rx: Number(get('Receive rate \\(Mbps\\)') ?? 0), tx: Number(get('Transmit rate \\(Mbps\\)') ?? 0), radio: get('Radio type') ?? '' };
}
/** Plain findings from a speed test and the Wi-Fi: [{ level, text, fix? }]. */
export function netAdvice({ mbps = null, pingMs = null, wifi = null, online = true } = {}) {
  const out = [], add = (level, text, fix = '') => out.push({ level, text, ...(fix ? { fix } : {}) });
  if (!online) { add('bad', "The internet can't be reached.", 'Check the Wi-Fi is connected; restart the router if other devices are offline too. Flushing the DNS cache can help.'); return out; }
  if (mbps != null) { if (mbps < 5) add('bad', `Downloads are slow (${mbps.toFixed(1)} Mbps).`, 'Move closer to the router, pause big downloads or streams, or restart the router.'); else if (mbps < 25) add('warn', `Downloads are okay (${mbps.toFixed(0)} Mbps).`); else add('ok', `Downloads are fast (${mbps.toFixed(0)} Mbps).`); }
  if (pingMs != null) { if (pingMs > 150) add('bad', `The connection is laggy (${Math.round(pingMs)} ms).`, 'Close streams and downloads; use a cable for games and calls.'); else if (pingMs > 60) add('warn', `A little lag (${Math.round(pingMs)} ms).`); else add('ok', `Low lag (${Math.round(pingMs)} ms).`); }
  if (wifi) { if (wifi.signal < 40) add('bad', `The Wi-Fi signal is weak (${wifi.signal}% on ${wifi.ssid}).`, 'Move closer to the router, or away from walls and microwaves.'); else if (wifi.signal < 65) add('warn', `The Wi-Fi signal is fair (${wifi.signal}%).`); else add('ok', `Strong Wi-Fi (${wifi.signal}% on ${wifi.ssid}).`); }
  const rank = { bad: 0, warn: 1, ok: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
export const SPEED_URL = 'https://speed.cloudflare.com/__down?bytes=';
