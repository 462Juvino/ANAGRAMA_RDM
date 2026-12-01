import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getDatabase, ref, onValue, onChildAdded, push, remove, runTransaction, update } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js';
import { aggregateRoundScores, applyRankingAward, canAutoAdvance, concluidas, getRankingRows, novaRodada, normalizar, palavraOculta, rankingAwardMarker, rankingPeriodLabels, rankingPlayerKey } from './engine.js';

const firebaseConfig = {
  apiKey: 'AIzaSyB2LNWktWEwYLuZxwr8oc9NpcjFz3GU5qc',
  authDomain: 'authrdm-a82a6.firebaseapp.com',
  databaseURL: 'https://authrdm-a82a6-default-rtdb.firebaseio.com',
  projectId: 'authrdm-a82a6',
  storageBucket: 'authrdm-a82a6.firebasestorage.app',
  messagingSenderId: '97459319845',
  appId: '1:97459319845:web:8e1a16bbb6269af3b5fbcc'
};

const cleanKey = (value) => String(value || '').trim().replace(/[.#$\[\]\/]/g, '_').slice(0, 120) || 'visitante';
const query = new URLSearchParams(location.search);
const room = cleanKey(query.get('room') || localStorage.getItem('rdm_user_tiktok') || localStorage.getItem('rdm_user') || 'visitante');
const sceneMode = query.get('overlay') === '1';
if (sceneMode) document.body.classList.add('overlay-mode');

const app = initializeApp(firebaseConfig, `anagrama-${room}`);
const db = getDatabase(app);
const root = `usuarios/${room}/controle_remoto`;
const cfgRef = ref(db, `${root}/anagrama_config`);
const stateRef = ref(db, `${root}/anagrama_state`);
const queueRef = ref(db, `${root}/anagrama_inbox`);
const statusRef = ref(db, `${root}/anagrama_status`);
const lockRef = ref(db, `${root}/anagrama_processor`);
const viewRef = ref(db, `${root}/anagrama_view`);
const rankingsRef = ref(db, `${root}/anagrama_rankings`);
const $ = (id) => document.getElementById(id);
const defaults = {
  source_mode: 'tiktok', tiktok_username: '', duration_seconds: 180, time_power_seconds: 30, auto_start: false,
  tiktok_gift_time_name: '', tiktok_gift_letter_name: '', tiktok_gift_word_name: '', tiktok_gift_name: '',
  tiktok_gift_action: 'none', youtube_superchat_action: 'none', youtube_superchat_minimum: 1
};
let config = { ...defaults };
let state = null;
let view = { mode: 'game', period: 'daily' };
let rankings = null;
let leader = false;
let ownerId = globalThis.crypto?.randomUUID?.() || String(Date.now());
let pending = [];
let queueBusy = false;
let finishing = false;
let lastMode = '';
let cloudUser = '';
let sockets = { tt: null, cloud: null, yt: null };
let seen = new Set();
let autoTimer = null;
let finalModeTimer = null;
let autoSignature = '';

const node = (tag, cls, value) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (value !== undefined) element.textContent = value;
  return element;
};

function avatar(url, name) {
  const img = node('img');
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = /^https:\/\//i.test(url || '') ? url : `https://ui-avatars.com/api/?name=${encodeURIComponent((name || '?').slice(0, 1))}&background=172a40&color=dff8ff&size=64`;
  img.onerror = () => {
    img.onerror = null;
    img.src = `https://ui-avatars.com/api/?name=${encodeURIComponent((name || '?').slice(0, 1))}&background=172a40&color=dff8ff&size=64`;
  };
  return img;
}

function badge(source) {
  const platform = source === 'youtube' ? 'yt' : source === 'host' ? 'host' : source === 'local' ? 'host' : 'tt';
  const label = source === 'youtube' ? 'YT' : source === 'host' ? 'HOST' : source === 'local' ? 'TESTE' : 'TT';
  return node('span', `platform ${platform}`, label);
}

function owner(data) {
  const wrap = node('span', 'owner');
  wrap.append(avatar(data.avatar, data.name), node('span', 'owner-name', data.name || 'Participante'), badge(data.source));
  return wrap;
}

function renderBoard() {
  const total = state?.words?.length || 0;
  const done = state ? concluidas(state) : 0;
  $('progress-count').textContent = `${done} / ${total}`;
  $('progress-bar').style.width = total ? `${Math.round(done / total * 100)}%` : '0%';
  const letters = state?.letters || [];
  $('letters').replaceChildren(...(letters.length ? letters.map((letter) => node('span', 'letter-tile', letter)) : [node('span', 'empty', 'Aguardando o próximo anagrama.')]));
  if (!state?.words?.length) {
    $('answers').replaceChildren(node('div', 'empty', 'O Host iniciará o desafio em breve.'));
    return;
  }
  $('answers').replaceChildren(...state.words.map((word) => {
    const key = normalizar(word);
    const solved = state.solved?.[key];
    const revealed = state.revealed?.[key];
    const hints = state.hints?.[key] || [];
    const row = node('div', `answer${solved ? ' solved' : ''}${revealed ? ' revealed' : ''}`);
    const cells = node('span', 'cells');
    [...key].forEach((letter, index) => {
      const shown = solved || revealed || hints[index];
      cells.append(node('span', `cell${hints[index] && !solved && !revealed ? ' hint' : ''}`, shown ? letter : ''));
    });
    row.append(cells);
    if (solved) row.append(owner(solved));
    else if (revealed) row.append(owner({ name: 'Host', source: 'host' }));
    return row;
  }));
}

function renderPodium() {
  const winners = aggregateRoundScores(state?.solved, 3);
  const places = ['1º lugar', '2º lugar', '3º lugar'];
  const classes = ['first', 'second', 'third'];
  if (!winners.length) {
    $('podium-list').replaceChildren(node('div', 'no-podium', 'Ninguém encontrou uma palavra nesta rodada.'));
    $('result-copy').textContent = 'Vamos para o próximo desafio.';
    return;
  }
  $('result-copy').textContent = 'Parabéns a quem encontrou mais palavras.';
  $('podium-list').replaceChildren(...winners.map((winner, index) => {
    const row = node('article', `podium-row ${classes[index]}`);
    row.append(node('span', 'podium-place', places[index]), avatar(winner.avatar, winner.name), node('strong', 'podium-name', winner.name));
    row.append(node('span', 'podium-score', `${winner.score} ${winner.score === 1 ? 'acerto' : 'acertos'}`), badge(winner.source));
    return row;
  }));
}

function renderRanking() {
  const period = ['daily', 'weekly', 'monthly', 'all'].includes(view.period) ? view.period : 'daily';
  const label = rankingPeriodLabels[period];
  $('ranking-title').textContent = `Ranking de acertos`;
  $('ranking-subtitle').textContent = label;
  const rows = getRankingRows(rankings, period, Date.now(), 10);
  if (!rows.length) {
    $('ranking-list').replaceChildren(node('div', 'no-podium', `Ainda não há acertos registrados em “${label}”.`));
    return;
  }
  $('ranking-list').replaceChildren(...rows.map((row, index) => {
    const item = node('article', 'ranking-row');
    item.append(node('span', 'ranking-position', `${index + 1}º`), avatar(row.avatar, row.name), node('strong', 'ranking-name', row.name || 'Participante'), badge(row.source));
    item.append(node('span', 'ranking-score', `${Number(row.score) || 0} ${Number(row.score) === 1 ? 'acerto' : 'acertos'}`));
    return item;
  }));
}

function isFinalRound() {
  return state?.status === 'ended' || state?.status === 'complete';
}

function prioritizeFinalScreen() {
  const staleRanking = leader && isFinalRound() && view.mode === 'ranking' && Number(view.updatedAt || 0) < Number(state.endedAt || 0);
  if (!staleRanking) return;
  view = { ...view, mode: 'game', updatedAt: Date.now() };
  void update(viewRef, { mode: 'game', period: view.period, updatedAt: view.updatedAt }).catch(() => {});
}

function renderScreens() {
  const final = isFinalRound();
  const resultUntil = final ? Number(state.endedAt || Date.now()) + 10000 : 0;
  const holdResult = final && Date.now() < resultUntil;
  const rankingMode = view.mode === 'ranking' && !holdResult;
  const showResult = final && !rankingMode;
  $('board-view').hidden = rankingMode || showResult;
  $('results-view').hidden = !showResult;
  $('ranking-view').hidden = !rankingMode;
  clearTimeout(finalModeTimer);
  if (holdResult && view.mode === 'ranking') {
    finalModeTimer = setTimeout(() => renderScreens(), Math.max(0, resultUntil - Date.now()) + 10);
  }
  if (showResult) {
    $('result-eyebrow').textContent = state.status === 'complete' ? 'DESAFIO CONCLUÍDO' : 'RODADA ENCERRADA';
    $('result-title').textContent = state.status === 'complete' ? 'Anagrama concluído!' : 'Tempo encerrado!';
    renderPodium();
  }
  renderRanking();
}

function renderHostActions() {
  if (sceneMode) return;
  const playing = state?.status === 'playing';
  const final = isFinalRound();
  $('main-start').hidden = playing || final;
  $('main-next').hidden = !final;
}

function render() {
  renderBoard();
  renderScreens();
  renderHostActions();
  clock();
  scheduleAuto();
}

function clock() {
  const seconds = state?.status === 'playing' ? Math.max(0, Math.ceil((Number(state.endsAt) - Date.now()) / 1000)) : null;
  $('timer').hidden = config.auto_start !== true;
  $('clock').textContent = seconds === null ? '--:--' : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('timer').classList.toggle('low', seconds !== null && seconds <= 15);
  if (isFinalRound() && config.auto_start) {
    const remaining = Math.max(0, Math.ceil((Number(state.endedAt || Date.now()) + 10000 - Date.now()) / 1000));
    $('next-countdown').hidden = false;
    $('next-countdown').textContent = remaining > 0 ? `Próximo anagrama em ${remaining} s` : 'Preparando o próximo anagrama…';
  } else {
    $('next-countdown').hidden = true;
  }
  if (seconds === 0 && leader && !finishing) void finish();
}

async function finish() {
  if (finishing) return;
  finishing = true;
  try {
    await runTransaction(stateRef, (current) => {
      if (!current || current.status !== 'playing') return;
      return { ...current, status: concluidas(current) >= (current.words || []).length ? 'complete' : 'ended', endedAt: Date.now() };
    }, { applyLocally: false });
  } finally {
    finishing = false;
  }
}

function scheduleAuto() {
  const signature = `${leader}|${config.auto_start}|${state?.id || 'none'}|${state?.status || 'none'}|${state?.endedAt || 0}`;
  if (signature === autoSignature) return;
  autoSignature = signature;
  clearTimeout(autoTimer);
  if (!leader || !canAutoAdvance(state, config.auto_start)) return;
  const target = Number(state.endedAt) + 10000;
  autoTimer = setTimeout(async () => {
    try {
      if (!leader || !canAutoAdvance(state, config.auto_start)) return;
      if (pending.length || queueBusy) {
        autoSignature = '';
        setTimeout(scheduleAuto, 1000);
        return;
      }
      const tx = await runTransaction(stateRef, (current) => current && ['ended', 'complete'].includes(current.status) ? novaRodada(current, config.duration_seconds) : undefined, { applyLocally: false });
      if (!tx.committed) {
        autoSignature = '';
        setTimeout(scheduleAuto, 2000);
      }
    } catch (error) {
      console.warn('Falha ao iniciar rodada automática', error);
      autoSignature = '';
      setTimeout(scheduleAuto, 3000);
    }
  }, Math.max(0, target - Date.now()));
}

function setDrawer(open) {
  if (sceneMode) return;
  const drawer = $('host-drawer');
  const backdrop = $('host-backdrop');
  const toggle = $('host-link');
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  toggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('drawer-open', open);
  if (open) {
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add('open'));
    const frame = $('host-panel-frame');
    if (frame.dataset.loaded !== 'true') {
      const panelUrl = new URL('./painel.html', location.href);
      panelUrl.searchParams.set('room', room);
      panelUrl.searchParams.set('embedded', '1');
      frame.src = panelUrl.href;
      frame.dataset.loaded = 'true';
    }
  } else {
    backdrop.classList.remove('open');
    setTimeout(() => { backdrop.hidden = true; }, 220);
    toggle.focus();
  }
}

async function startFromScreen() {
  try {
    const tx = await runTransaction(stateRef, (current) => current?.status === 'playing' ? undefined : novaRodada(current, config.duration_seconds), { applyLocally: false });
    if (!tx.committed) $('game-feedback').textContent = 'Já existe uma rodada em andamento.';
    else $('game-feedback').textContent = '';
  } catch (error) {
    $('game-feedback').textContent = `Não foi possível iniciar: ${error.message}`;
  }
}

async function setView(mode, period = view.period || 'daily') {
  const safeMode = mode === 'ranking' ? 'ranking' : 'game';
  const safePeriod = ['daily', 'weekly', 'monthly', 'all'].includes(period) ? period : 'daily';
  try {
    await update(viewRef, { mode: safeMode, period: safePeriod, updatedAt: Date.now() });
  } catch (error) {
    $('game-feedback').textContent = `Não foi possível atualizar a tela: ${error.message}`;
  }
}

function status(channel, stateName, detail) {
  void update(statusRef, { [channel]: { state: stateName, detail, updatedAt: Date.now() } }).catch(() => {});
}

function closeSocket(socket) {
  if (!socket) return;
  socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
  try { socket.close(); } catch { /* conexão já encerrada */ }
}

function stopTiktok() {
  closeSocket(sockets.tt);
  closeSocket(sockets.cloud);
  sockets.tt = sockets.cloud = null;
  cloudUser = '';
  status('tiktok', 'disabled', 'Desativado no modo atual');
}

function stopYoutube() {
  closeSocket(sockets.yt);
  sockets.yt = null;
  status('youtube', 'disabled', 'Desativado no modo atual');
}

function eventParts(payload) {
  const event = payload?.event && typeof payload.event === 'object' ? payload.event : null;
  const data = event?.data || payload?.data || payload;
  return {
    type: String(event?.type || (typeof payload?.event === 'string' ? payload.event : payload?.type || payload?.data?.event || '')).toLowerCase().replace(/[\s_-]/g, ''),
    data,
    user: data?.user || data?.userInfo || event?.user || {}
  };
}

function imageFor(data, user, source) {
  const value = source === 'youtube'
    ? (user.profileImageUrl || user.profilePictureUrl || data.profileImageUrl || data.profilePictureUrl || data.avatarUrl)
    : (data.profilePictureUrl || data.profileImageUrl || data.avatarUrl || user.profileImageUrl);
  return /^https:\/\//i.test(String(value || '')) ? String(value).slice(0, 800) : '';
}

function nameFor(data, user, source) {
  const value = source === 'youtube'
    ? (user.name || data.displayName || data.author || data.nickname || data.uniqueId || data.userName)
    : (data.nickname || data.displayName || data.uniqueId || data.userName || data.author || user.name);
  return String(value || '').trim().slice(0, 40);
}

function playerIdFor(data, user, source, name) {
  const candidates = source === 'youtube'
    ? [user.channelId, user.userId, data.channelId, data.userId, data.authorId, user.id, data.uniqueId, name]
    : [data.userId, user.userId, data.secUid, user.secUid, data.uniqueId, user.uniqueId, data.uniqueId, name];
  return String(candidates.find((value) => value !== undefined && value !== null && String(value).trim()) || name || 'participante').trim().slice(0, 1000);
}

function parseGuess(payload, source) {
  const { type, data, user } = eventParts(payload);
  if (type && !/chat|comment|message|superchat/.test(type)) return null;
  const word = String(data.comment || data.message || data.text || data.commentText || data.content || '').trim();
  const name = nameFor(data, user, source);
  if (!word || word.length > 28 || !/^\p{L}+$/u.test(word) || !name) return null;
  const playerId = playerIdFor(data, user, source, name);
  return { word, name, avatar: imageFor(data, user, source), source, playerId, playerKey: rankingPlayerKey(source, playerId, name), receivedAt: Date.now() };
}

function numericAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value && typeof value === 'object') value = value.value ?? value.amount;
  const match = String(value ?? '').trim().match(/^[^\d]*(\d+(?:[.,]\d{1,2})?)[^\d]*$/);
  return match ? Number(match[1].replace(',', '.')) : null;
}

async function enqueue(item) {
  try { await push(queueRef, item); }
  catch (error) { console.warn('Não foi possível registrar evento', error); }
}

function receive(event, source) {
  try {
    const payload = JSON.parse(event.data);
    const { type, data, user } = eventParts(payload);
    const sourceName = nameFor(data, user, source);
    if (source === 'tiktok' && type.includes('gift')) {
      const gift = data.giftName || data.gift_name || data.gift?.name || data.gift?.giftName || '';
      const match = [['time', config.tiktok_gift_time_name], ['letter', config.tiktok_gift_letter_name], ['word', config.tiktok_gift_word_name]]
        .find(([, name]) => name && normalizar(gift) === normalizar(name));
      const legacyAction = ['time', 'letter', 'word'].includes(config.tiktok_gift_action) ? config.tiktok_gift_action : null;
      const action = match?.[0] || (!match && config.tiktok_gift_name && normalizar(gift) === normalizar(config.tiktok_gift_name) ? legacyAction : null);
      if (action) void enqueue({ kind: 'power', action, source, receivedAt: Date.now(), name: sourceName || 'Presente' });
      return;
    }
    if (source === 'youtube' && type.includes('superchat') && config.youtube_superchat_action && config.youtube_superchat_action !== 'none') {
      const amount = numericAmount(data.amount ?? data.amountValue ?? data.superChatAmount);
      if (amount !== null && amount >= Number(config.youtube_superchat_minimum || 0)) {
        void enqueue({ kind: 'power', action: config.youtube_superchat_action, source, receivedAt: Date.now(), name: sourceName || 'Super Chat' });
      }
    }
    const guess = parseGuess(payload, source);
    if (guess) void enqueue(guess);
  } catch (error) {
    console.warn('Evento de live ignorado', error);
  }
}

function startCloud() {
  if (!['tiktok', 'both'].includes(config.source_mode)) return;
  const user = String(config.tiktok_username || localStorage.getItem('rdm_user_tiktok') || '').trim().replace(/^@/, '');
  if (!user) { status('tiktok', 'offline', 'Informe o usuário TikTok ou conecte TikFinity local'); return; }
  if (sockets.cloud && [0, 1].includes(sockets.cloud.readyState) && cloudUser === user) return;
  closeSocket(sockets.cloud);
  cloudUser = user;
  status('tiktok', 'connecting', 'Conectando fallback TikTok…');
  try { sockets.cloud = new WebSocket('wss://torre-de-controle-rdm.onrender.com:443/'); }
  catch { status('tiktok', 'offline', 'Fallback TikTok indisponível'); return; }
  const socket = sockets.cloud;
  socket.onopen = () => {
    if (sockets.cloud !== socket) return;
    socket.send(JSON.stringify({ action: 'connect', tiktok_user: user }));
    status('tiktok', 'cloud', `TikTok em nuvem (@${user})`);
  };
  socket.onmessage = (event) => receive(event, 'tiktok');
  socket.onerror = () => status('tiktok', 'offline', 'Fallback TikTok indisponível');
  socket.onclose = () => {
    if (sockets.cloud === socket) { sockets.cloud = null; status('tiktok', 'offline', 'Aguardando reconexão TikTok'); }
  };
}

function startTiktok() {
  if (!['tiktok', 'both'].includes(config.source_mode) || (sockets.tt && [0, 1].includes(sockets.tt.readyState)) || (sockets.cloud && [0, 1].includes(sockets.cloud.readyState))) return;
  status('tiktok', 'connecting', 'Procurando TikFinity local…');
  try { sockets.tt = new WebSocket('ws://127.0.0.1:21213/'); }
  catch { startCloud(); return; }
  const socket = sockets.tt;
  const timer = setTimeout(() => {
    if (sockets.tt === socket && socket.readyState !== 1) { closeSocket(socket); sockets.tt = null; startCloud(); }
  }, 4500);
  socket.onopen = () => {
    clearTimeout(timer);
    if (sockets.tt !== socket) return;
    status('tiktok', 'local', 'TikFinity local conectado');
    closeSocket(sockets.cloud);
    sockets.cloud = null;
    cloudUser = '';
  };
  socket.onmessage = (event) => receive(event, 'tiktok');
  socket.onerror = () => { if (sockets.tt === socket) status('tiktok', 'connecting', 'TikFinity indisponível; tentando nuvem…'); };
  socket.onclose = () => {
    clearTimeout(timer);
    if (sockets.tt === socket) { sockets.tt = null; startCloud(); }
  };
}

function startYoutube() {
  if (!['youtube', 'both'].includes(config.source_mode) || (sockets.yt && [0, 1].includes(sockets.yt.readyState))) return;
  status('youtube', 'connecting', 'Conectando ao Streamer.bot…');
  try { sockets.yt = new WebSocket('ws://127.0.0.1:8080/'); }
  catch { status('youtube', 'offline', 'Streamer.bot não disponível'); return; }
  const socket = sockets.yt;
  socket.onopen = () => {
    if (sockets.yt !== socket) return;
    socket.send(JSON.stringify({ request: 'Subscribe', events: { YouTube: ['Message', 'SuperChat'] }, id: 'rdm-anagrama-youtube' }));
    status('youtube', 'local', 'Streamer.bot ouvindo chat e Super Chat');
  };
  socket.onmessage = (event) => receive(event, 'youtube');
  socket.onerror = () => status('youtube', 'offline', 'Streamer.bot indisponível (127.0.0.1:8080)');
  socket.onclose = () => {
    if (sockets.yt === socket) { sockets.yt = null; status('youtube', 'offline', 'Aguardando Streamer.bot'); }
  };
}

function sync() {
  if (!leader) return;
  const mode = ['tiktok', 'youtube', 'both'].includes(config.source_mode) ? config.source_mode : 'tiktok';
  if (mode !== lastMode) { stopTiktok(); stopYoutube(); lastMode = mode; }
  if (mode === 'tiktok' || mode === 'both') {
    const local = sockets.tt && [0, 1].includes(sockets.tt.readyState);
    const cloud = sockets.cloud && [0, 1].includes(sockets.cloud.readyState);
    if (!local && !cloud) startTiktok();
    else if (!local && cloud && cloudUser !== String(config.tiktok_username || localStorage.getItem('rdm_user_tiktok') || '').trim().replace(/^@/, '')) startCloud();
  }
  if (mode === 'youtube' || mode === 'both') startYoutube();
}

async function claim() {
  try {
    const tx = await runTransaction(lockRef, (current) => !current || current.until < Date.now() || current.owner === ownerId
      ? { owner: ownerId, until: Date.now() + 12000 }
      : undefined, { applyLocally: false });
    leader = Boolean(tx.committed && tx.snapshot.val()?.owner === ownerId);
    if (leader) {
      sync();
      void processQueue();
      prioritizeFinalScreen();
    }
    render();
  } catch {
    leader = false;
    render();
  }
}

async function applyPower(action, source, receivedAt) {
  const received = Number(receivedAt) || Date.now();
  await runTransaction(stateRef, (current) => {
    if (!current) return;
    const startedAt = Number(current.startedAt) || 0;
    const endsAt = Number(current.endsAt) || 0;
    const inWindow = received >= startedAt && received <= endsAt;
    const timedOut = current.status === 'ended' && inWindow;
    if ((current.status !== 'playing' && !timedOut) || !inWindow) return;
    if (action === 'time') {
      const base = timedOut ? endsAt : Math.max(Date.now(), endsAt || Date.now());
      current.endsAt = base + Math.max(5, Number(config.time_power_seconds) || 30) * 1000;
      if (timedOut && current.endsAt > Date.now()) {
        current.status = 'playing';
        delete current.endedAt;
      }
      return current;
    }
    const target = palabraOculta(current, action === 'letter');
    if (!target) return;
    if (action === 'letter') {
      const free = [...target.key].map((_, index) => index).filter((index) => !(current.hints?.[target.key] || [])[index]);
      if (!free.length) return;
      const index = free[Math.floor(Math.random() * free.length)];
      const hints = [...(current.hints?.[target.key] || Array(target.key.length).fill(false))];
      hints[index] = true;
      current.hints ||= {};
      current.hints[target.key] = hints;
    } else if (action === 'word') {
      current.revealed ||= {};
      current.revealed[target.key] = { word: target.word, source, at: Date.now() };
      current.used ||= {};
      current.used[target.key] = true;
      if (concluidas(current) >= (current.words || []).length) { current.status = 'complete'; current.endedAt = current.endedAt || Date.now(); }
    }
    return current;
  }, { applyLocally: false });
}

async function recordRanking(answer) {
  if (!answer || answer.source === 'local' || answer.source === 'host' || !answer.awardId || !answer.playerKey) return false;
  if (answer.rankingRecorded === true) return true;
  const now = Date.now();
  const tx = await runTransaction(rankingsRef, (current) => applyRankingAward(current, {
    playerKey: answer.playerKey,
    name: answer.name,
    avatar: answer.avatar,
    source: answer.source,
    at: answer.at,
    roundId: answer.roundId
  }, answer.awardId, now) || undefined, { applyLocally: false });
  const marker = rankingAwardMarker(answer.awardId);
  if (!tx.snapshot?.val()?.awardMarks?.[marker]) return false;
  const stateTx = await runTransaction(stateRef, (current) => {
    const saved = current?.solved?.[normalizar(answer.word)];
    if (!saved || saved.awardId !== answer.awardId || saved.playerKey !== answer.playerKey || saved.rankingRecorded === true) return;
    saved.rankingRecorded = true;
    return current;
  }, { applyLocally: false });
  if (stateTx.snapshot?.val()?.solved?.[normalizar(answer.word)]?.rankingRecorded !== true) {
    throw new Error('A pontuação foi gravada, mas não foi possível confirmá-la na rodada.');
  }
  return true;
}

async function process(item) {
  if (!item) return;
  if (item.source === 'local') return;
  if (item.kind === 'power') {
    await applyPower(item.action, item.source, item.receivedAt);
    return;
  }
  const word = String(item.word || '').trim();
  const key = normalizar(word);
  if (key.length < 3 || !/^\p{L}+$/u.test(word)) return;
  const playerKey = item.playerKey || rankingPlayerKey(item.source, item.playerId, item.name);
  const source = item.source === 'youtube' ? 'youtube' : item.source === 'local' ? 'local' : 'tiktok';
  const receivedAt = Number(item.receivedAt) || 0;
  const tx = await runTransaction(stateRef, (current) => {
    if (!current) return;
    const beforeEnd = receivedAt <= Number(current.endsAt);
    const inStartWindow = receivedAt >= (Number(current.startedAt) || 0);
    const lateButValid = current.status === 'ended' && beforeEnd && inStartWindow;
    if ((current.status !== 'playing' && !lateButValid) || !beforeEnd || !inStartWindow) return;
    current.used ||= {};
    if (current.used[key]) return;
    current.used[key] = true;
    const answer = (current.words || []).find((candidate) => normalizar(candidate) === key);
    if (answer) {
      const at = receivedAt || Date.now();
      const roundId = String(current.id || current.startedAt || 'round').replace(/[^A-Za-z0-9_-]/g, '_');
      current.solved ||= {};
      current.solved[key] = {
        word: answer,
        name: item.name || 'Participante',
        avatar: item.avatar || '',
        source,
        playerId: item.playerId || item.name || '',
        playerKey,
        roundId,
        awardId: `${roundId}_${key}`,
        at
      };
    } else {
      current.attempts ||= [];
      current.attempts.push({ word, name: item.name || 'Participante', avatar: item.avatar || '', source, at: Date.now() });
      current.attempts = current.attempts.slice(-12);
    }
    if (concluidas(current) >= (current.words || []).length) { current.status = 'complete'; current.endedAt = current.endedAt || Date.now(); }
    return current;
  }, { applyLocally: false });

  const currentState = tx.snapshot?.val();
  const savedAnswer = currentState?.solved?.[key];
  const savedRound = String(currentState?.id || currentState?.startedAt || 'round').replace(/[^A-Za-z0-9_-]/g, '_');
  if (savedAnswer?.playerKey === playerKey && savedAnswer?.roundId === savedRound && savedAnswer.rankingRecorded !== true) {
    if (!await recordRanking(savedAnswer)) throw new Error('Não foi possível confirmar a pontuação no ranking.');
  }
}

async function processQueue() {
  if (!leader || queueBusy || !pending.length) return;
  queueBusy = true;
  let retry = false;
  try {
    while (leader && pending.length) {
      const queued = pending.shift();
      const { key, value } = queued;
      try {
        if (value) await process(value);
        await remove(ref(db, `${root}/anagrama_inbox/${key}`));
      } catch (error) {
        console.warn('Falha ao processar evento', error);
        pending.unshift(queued);
        retry = true;
        break;
      }
      if (pending.length && leader) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  } finally {
    queueBusy = false;
    if (leader && pending.length) setTimeout(() => void processQueue(), retry ? 1500 : 0);
  }
}

function openPanel() { setDrawer(true); }
function closePanel() { setDrawer(false); }

function init() {
  $('room-label').textContent = `Sala ${room}`;
  $('host-link').addEventListener('click', openPanel);
  $('close-host-panel').addEventListener('click', closePanel);
  $('host-backdrop').addEventListener('click', closePanel);
  $('main-start').addEventListener('click', () => void startFromScreen());
  $('main-next').addEventListener('click', () => void startFromScreen());
  $('main-ranking').addEventListener('click', () => void setView('ranking'));
  $('main-back-to-game').addEventListener('click', () => void setView('game'));
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && $('host-drawer').classList.contains('open')) closePanel(); });

  onValue(cfgRef, (snapshot) => { config = { ...defaults, ...(snapshot.val() || {}) }; render(); sync(); });
  onValue(stateRef, (snapshot) => {
    const previousFinal = isFinalRound();
    state = snapshot.val();
    if (leader && previousFinal && state?.status === 'playing' && view.mode === 'ranking') {
      view = { ...view, mode: 'game', updatedAt: Date.now() };
      void update(viewRef, { mode: 'game', period: view.period, updatedAt: view.updatedAt }).catch(() => {});
    }
    prioritizeFinalScreen();
    render();
  });
  onValue(viewRef, (snapshot) => {
    view = { mode: 'game', period: 'daily', ...(snapshot.val() || {}) };
    prioritizeFinalScreen();
    renderScreens();
  });
  onValue(rankingsRef, (snapshot) => { rankings = snapshot.val(); renderRanking(); });
  onChildAdded(queueRef, (snapshot) => {
    if (seen.has(snapshot.key)) return;
    seen.add(snapshot.key);
    pending.push({ key: snapshot.key, value: snapshot.val() });
    void processQueue();
  });
  void claim();
  setInterval(() => void claim(), 4000);
  setInterval(clock, 250);
  setInterval(sync, 2500);
  window.addEventListener('beforeunload', () => {
    clearTimeout(autoTimer);
    clearTimeout(finalModeTimer);
    closeSocket(sockets.tt);
    closeSocket(sockets.cloud);
    closeSocket(sockets.yt);
    if (leader) void runTransaction(lockRef, (current) => current?.owner === ownerId ? null : undefined, { applyLocally: false });
  });
}

init();
