import { puzzles as rawPuzzles } from './puzzles.js';

export function normalizar(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
}

export function podeFormar(palavra, base) {
  const estoque = {};
  for (const letra of normalizar(base)) estoque[letra] = (estoque[letra] || 0) + 1;
  for (const letra of normalizar(palavra)) {
    if (!estoque[letra]) return false;
    estoque[letra] -= 1;
  }
  return normalizar(palavra).length >= 3;
}

export const banco = rawPuzzles.map((puzzle) => ({
  ...puzzle,
  words: [...new Set(puzzle.words.map((word) => word.toLocaleLowerCase('pt-BR')))]
    .filter((word) => podeFormar(word, puzzle.base))
})).filter((puzzle) => puzzle.words.length >= 6 && puzzle.words.some((word) => normalizar(word) === normalizar(puzzle.base)));

export function embaralhar(base) {
  const letters = [...normalizar(base)];
  for (let i = letters.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }
  return letters;
}

export function novaRodada(previous, seconds) {
  const options = banco.filter((puzzle) => puzzle.id !== previous?.puzzleId);
  const puzzle = (options.length ? options : banco)[Math.floor(Math.random() * (options.length || banco.length))];
  const now = Date.now();
  return {
    id: globalThis.crypto?.randomUUID?.() || String(now), puzzleId: puzzle.id,
    letters: embaralhar(puzzle.base), words: [...puzzle.words].sort((a, b) => b.length - a.length || a.localeCompare(b, 'pt-BR')),
    status: 'playing', startedAt: now, endsAt: now + Math.max(30, Math.min(1800, Number(seconds) || 180)) * 1000,
    solved: {}, revealed: {}, hints: {}, used: {}, attempts: []
  };
}

export function concluidas(state) {
  return Object.keys(state?.solved || {}).length + Object.keys(state?.revealed || {}).length;
}

export function palavraOculta(state, withLetters = false) {
  const options = (state?.words || []).filter((word) => {
    const key = normalizar(word);
    if (state.solved?.[key] || state.revealed?.[key]) return false;
    if (withLetters) {
      const hints = state.hints?.[key] || [];
      return hints.length < key.length || hints.some((shown) => !shown);
    }
    return true;
  });
  if (!options.length) return null;
  const word = options[Math.floor(Math.random() * options.length)];
  return { word, key: normalizar(word) };
}

const objectOrEmpty = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const pad2 = (value) => String(value).padStart(2, '0');
const firebaseKey = (value) => String(value || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 700);

function hash64(bytes) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

// Usa o calendário local do computador Host para Hoje, Semana e Mês.
export function rankingPeriodIds(timestamp = Date.now()) {
  const date = new Date(Number(timestamp) || Date.now());
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const daily = `${year}-${pad2(month + 1)}-${pad2(day)}`;
  const monthly = `${year}-${pad2(month + 1)}`;
  const isoDate = new Date(Date.UTC(year, month, day));
  const isoDay = isoDate.getUTCDay() || 7;
  isoDate.setUTCDate(isoDate.getUTCDate() + 4 - isoDay);
  const isoYear = isoDate.getUTCFullYear();
  const firstDayOfIsoYear = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil((((isoDate - firstDayOfIsoYear) / 86400000) + 1) / 7);
  return { daily, weekly: `${isoYear}-W${pad2(week)}`, monthly };
}

export const rankingPeriodLabels = {
  daily: 'Hoje',
  weekly: 'Esta semana',
  monthly: 'Este mês',
  all: 'Histórico geral'
};

export function rankingPlayerKey(source, playerId, name) {
  const platform = source === 'youtube' ? 'yt' : source === 'tiktok' ? 'tt' : 'local';
  const stableId = String(playerId || '').trim();
  const displayName = String(name || 'participante').normalize('NFKC').trim().toLocaleLowerCase('pt-BR');
  const hasStableId = stableId && stableId !== String(name || '').trim();
  const identity = hasStableId ? `id:${stableId}` : `name:${displayName || 'participante'}`;
  const bytes = new TextEncoder().encode(identity);
  const encoded = Array.from(bytes.slice(0, 300), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const suffix = bytes.length > 300 ? `_${hash64(bytes)}` : '';
  return `${platform}_${encoded || '00'}${suffix}`;
}

export function canAutoAdvance(state, autoStart) {
  return autoStart === true && ['ended', 'complete'].includes(state?.status) && Number(state?.endedAt) > 0;
}

export function aggregateRoundScores(solved, limit = 3) {
  const byPlayer = new Map();
  for (const answer of Object.values(objectOrEmpty(solved))) {
    if (!answer || !answer.name || answer.source === 'local' || answer.source === 'host') continue;
    const playerKey = answer.playerKey || rankingPlayerKey(answer.source, answer.playerId, answer.name);
    const at = Number(answer.at) || Number.MAX_SAFE_INTEGER;
    const row = byPlayer.get(playerKey) || { playerKey, name: String(answer.name || 'Participante'), avatar: String(answer.avatar || ''), source: answer.source === 'youtube' ? 'youtube' : 'tiktok', score: 0, firstAt: Number.MAX_SAFE_INTEGER };
    row.score += 1;
    if (at < row.firstAt) {
      row.firstAt = at;
      row.name = String(answer.name || row.name);
      row.avatar = String(answer.avatar || row.avatar);
      row.source = answer.source === 'youtube' ? 'youtube' : 'tiktok';
    }
    byPlayer.set(playerKey, row);
  }
  return [...byPlayer.values()]
    .sort((a, b) => b.score - a.score || a.firstAt - b.firstAt || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, Math.max(0, Number(limit) || 0));
}

export function rankingAwardMarker(awardId) {
  return `a_${firebaseKey(awardId)}`;
}

export function applyRankingAward(current, player, awardId, timestamp = Date.now()) {
  const now = Number(timestamp) || Date.now();
  const eventAt = Number(player?.at) || now;
  const currentIds = rankingPeriodIds(now);
  const eventIds = rankingPeriodIds(eventAt);
  const old = objectOrEmpty(current);
  const oldIds = objectOrEmpty(old.periodIds);
  const marks = { ...objectOrEmpty(old.awardMarks) };
  const cutoff = now - 24 * 60 * 60 * 1000;
  const currentRound = String(player?.roundId || '');
  for (const [key, value] of Object.entries(marks)) {
    const markValue = objectOrEmpty(value);
    const markAt = Number(markValue.at ?? value);
    const markRound = String(markValue.roundId || '');
    if ((!Number.isFinite(markAt) || markAt < cutoff) && markRound !== currentRound) delete marks[key];
  }
  const mark = rankingAwardMarker(awardId);
  if (!awardId || marks[mark]) return null;

  const data = {
    schema: 1,
    periodIds: currentIds,
    daily: oldIds.daily === currentIds.daily ? { ...objectOrEmpty(old.daily) } : {},
    weekly: oldIds.weekly === currentIds.weekly ? { ...objectOrEmpty(old.weekly) } : {},
    monthly: oldIds.monthly === currentIds.monthly ? { ...objectOrEmpty(old.monthly) } : {},
    all: { ...objectOrEmpty(old.all) },
    awardMarks: marks
  };
  const key = firebaseKey(player?.playerKey);
  if (!key) return null;
  const scoreAt = eventAt;
  for (const [period, bucket] of [['daily', data.daily], ['weekly', data.weekly], ['monthly', data.monthly], ['all', data.all]]) {
    if (period !== 'all' && eventIds[period] !== currentIds[period]) continue;
    const prior = objectOrEmpty(bucket[key]);
    bucket[key] = {
      playerKey: key,
      name: String(player.name || prior.name || 'Participante').slice(0, 60),
      avatar: String(player.avatar || prior.avatar || '').slice(0, 800),
      source: player.source === 'youtube' ? 'youtube' : 'tiktok',
      score: Math.max(0, Number(prior.score) || 0) + 1,
      firstAt: Math.min(Number(prior.firstAt) || scoreAt, scoreAt),
      updatedAt: now
    };
  }
  marks[mark] = { at: now, roundId: currentRound };
  return data;
}

export function getRankingRows(rankings, period = 'daily', timestamp = Date.now(), limit = 10) {
  const data = objectOrEmpty(rankings);
  const selected = ['daily', 'weekly', 'monthly', 'all'].includes(period) ? period : 'daily';
  if (selected !== 'all') {
    const ids = rankingPeriodIds(timestamp);
    if (objectOrEmpty(data.periodIds)[selected] !== ids[selected]) return [];
  }
  return Object.values(objectOrEmpty(data[selected]))
    .filter((row) => Number(row?.score) > 0)
    .sort((a, b) => Number(b.score) - Number(a.score) || Number(a.firstAt) - Number(b.firstAt) || String(a.name).localeCompare(String(b.name), 'pt-BR'))
    .slice(0, Math.max(0, Number(limit) || 0));
}
