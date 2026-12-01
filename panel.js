import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getDatabase, ref, onValue, update, runTransaction } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js';
import { concluidas, getRankingRows, normalizar, novaRodada, palavraOculta, rankingPeriodLabels } from './engine.js';

const firebaseConfig = {
  apiKey: 'AIzaSyB2LNWktWEwYLuZxwr8oc9NpcjFz3GU5qc',
  authDomain: 'authrdm-a82a6.firebaseapp.com',
  databaseURL: 'https://authrdm-a82a6-default-rtdb.firebaseio.com',
  projectId: 'authrdm-a82a6',
  storageBucket: 'authrdm-a82a6.firebasestorage.app',
  messagingSenderId: '97459319845',
  appId: '1:97459319845:web:8e1a16bbb6269af3b5fbcc'
};

const clean = (value) => String(value || '').trim().replace(/[.#$\[\]\/]/g, '_').slice(0, 120) || 'visitante';
const params = new URLSearchParams(location.search);
const room = clean(params.get('room') || localStorage.getItem('rdm_user_tiktok') || localStorage.getItem('rdm_user') || 'visitante');
if (params.get('embedded') === '1') document.body.classList.add('panel-embedded');
const app = initializeApp(firebaseConfig, `anagrama-panel-${room}`);
const db = getDatabase(app);
const root = `usuarios/${room}/controle_remoto`;
const cfgRef = ref(db, `${root}/anagrama_config`);
const gameRef = ref(db, `${root}/anagrama_state`);
const statusRef = ref(db, `${root}/anagrama_status`);
const viewRef = ref(db, `${root}/anagrama_view`);
const rankingsRef = ref(db, `${root}/anagrama_rankings`);
const $ = (id) => document.getElementById(id);
let conf = {
  source_mode: 'tiktok', tiktok_username: '', duration_seconds: 180, time_power_seconds: 30, auto_start: false,
  tiktok_gift_time_name: '', tiktok_gift_letter_name: '', tiktok_gift_word_name: '', tiktok_gift_name: '',
  tiktok_gift_action: 'none', youtube_superchat_action: 'none', youtube_superchat_minimum: 1
};
let state = null;
let currentView = { mode: 'game', period: 'daily' };
let rankings = null;

function note(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.classList.toggle('error', error);
}

function formConfig() {
  return {
    source_mode: $('source-mode').value,
    tiktok_username: $('tiktok-user').value.trim().replace(/^@/, '').slice(0, 40),
    duration_seconds: Math.max(30, Math.min(1800, Number($('duration').value) || 180)),
    time_power_seconds: Math.max(5, Math.min(600, Number($('bonus').value) || 30)),
    auto_start: $('auto-start').checked,
    tiktok_gift_time_name: $('gift-time-name').value.trim().slice(0, 60),
    tiktok_gift_letter_name: $('gift-letter-name').value.trim().slice(0, 60),
    tiktok_gift_word_name: $('gift-word-name').value.trim().slice(0, 60),
    tiktok_gift_name: '',
    tiktok_gift_action: 'none',
    youtube_superchat_action: $('superchat-action').value,
    youtube_superchat_minimum: Math.max(0, Number($('superchat-min').value) || 0),
    updatedAt: Date.now()
  };
}

function fill(config) {
  const incoming = config || {};
  const migrated = { ...incoming };
  const legacyName = String(incoming.tiktok_gift_name || '').trim();
  const legacyAction = incoming.tiktok_gift_action;
  if (legacyName && ['time', 'letter', 'word'].includes(legacyAction)) {
    const key = `tiktok_gift_${legacyAction}_name`;
    if (!incoming[key]) migrated[key] = legacyName;
  }
  conf = { ...conf, ...migrated };
  $('source-mode').value = conf.source_mode || 'tiktok';
  $('tiktok-user').value = conf.tiktok_username || '';
  $('duration').value = conf.duration_seconds || 180;
  $('bonus').value = conf.time_power_seconds || 30;
  $('auto-start').checked = conf.auto_start === true;
  $('gift-time-name').value = conf.tiktok_gift_time_name || '';
  $('gift-letter-name').value = conf.tiktok_gift_letter_name || '';
  $('gift-word-name').value = conf.tiktok_gift_word_name || '';
  $('superchat-action').value = conf.youtube_superchat_action || 'none';
  $('superchat-min').value = conf.youtube_superchat_minimum ?? 1;
  const mode = conf.source_mode || 'tiktok';
  $('tiktok-field').hidden = mode === 'youtube';
  for (const id of ['gift-time-field', 'gift-letter-field', 'gift-word-field']) $(id).hidden = mode === 'youtube';
  $('superchat-action-field').hidden = mode === 'tiktok';
  $('superchat-min-field').hidden = mode === 'tiktok';
  $('add-time').textContent = `+${conf.time_power_seconds || 30}s`;
  $('bonus-label').textContent = `Acrescenta ${conf.time_power_seconds || 30} segundos.`;
}

function renderState(snapshot) {
  state = snapshot;
  if (!state) {
    $('round-summary').textContent = 'Aguardando a primeira rodada.';
    $('next-round').disabled = true;
    $('add-time').disabled = true;
    $('reveal-letter').disabled = true;
    $('reveal-word').disabled = true;
    return;
  }
  const done = concluidas(state);
  const total = state.words?.length || 0;
  const playing = state.status === 'playing';
  const remaining = playing ? Math.max(0, Math.ceil((Number(state.endsAt) - Date.now()) / 1000)) : 0;
  if (playing) {
    $('round-summary').textContent = `Rodada ativa · ${done}/${total} palavras · ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} restantes`;
  } else if (conf.auto_start === true && (state.status === 'complete' || state.status === 'ended')) {
    const seconds = Math.max(0, Math.ceil((Number(state.endedAt || Date.now()) + 10000 - Date.now()) / 1000));
    $('round-summary').textContent = `${state.status === 'complete' ? 'Desafio concluído' : 'Rodada encerrada'} · próximo anagrama em ${seconds} s`;
  } else {
    $('round-summary').textContent = `${state.status === 'complete' ? 'Desafio concluído' : 'Rodada encerrada'} · ${done}/${total} palavras · pronto para Próximo`;
  }
  $('start-round').textContent = playing ? 'Substituir rodada' : 'Reiniciar rodada';
  $('next-round').disabled = playing;
  $('add-time').disabled = !playing;
  $('reveal-letter').disabled = !playing || !palavraOculta(state, true);
  $('reveal-word').disabled = !playing || !palavraOculta(state, false);
}

function renderStatus(snapshot) {
  for (const channel of ['tiktok', 'youtube']) {
    const value = snapshot?.[channel] || {};
    const label = { local: 'Conectado', cloud: 'Nuvem ativa', connecting: 'Conectando', offline: 'Offline', disabled: 'Desativado' }[value.state] || 'Aguardando';
    $(`${channel}-status`).textContent = label;
    $(`${channel}-detail`).textContent = value.detail || 'Aguardando tela do jogo.';
    $(`${channel}-dot`).classList.toggle('on', ['local', 'cloud'].includes(value.state));
    $(`${channel}-dot`).classList.toggle('wait', value.state === 'connecting');
  }
}

function renderRankingPreview() {
  const period = ['daily', 'weekly', 'monthly', 'all'].includes(currentView.period) ? currentView.period : 'daily';
  const rows = getRankingRows(rankings, period, Date.now(), 5);
  if (!rows.length) {
    $('ranking-preview').replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: `Ainda sem acertos em “${rankingPeriodLabels[period]}”.` }));
    return;
  }
  $('ranking-preview').replaceChildren(...rows.map((row, index) => {
    const item = document.createElement('article');
    item.className = 'ranking-row';
    const position = document.createElement('span');
    position.className = 'ranking-position';
    position.textContent = `${index + 1}º`;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src = /^https:\/\//i.test(row.avatar || '') ? row.avatar : `https://ui-avatars.com/api/?name=${encodeURIComponent((row.name || '?').slice(0, 1))}&background=172a40&color=dff8ff&size=64`;
    const name = document.createElement('strong');
    name.className = 'ranking-name';
    name.textContent = row.name || 'Participante';
    const score = document.createElement('span');
    score.className = 'ranking-score';
    score.textContent = `${Number(row.score) || 0}`;
    item.append(position, img, name, score);
    return item;
  }));
}

async function save() {
  try {
    const settings = formConfig();
    await update(cfgRef, settings);
    conf = { ...conf, ...settings };
    fill(conf);
    note('settings-feedback', 'Configurações salvas nesta sala.');
  } catch (error) {
    note('settings-feedback', `Erro ao salvar: ${error.message}`, true);
  }
}

async function startRound(advance = false) {
  if (!advance && state?.status === 'playing' && !confirm('A rodada está ativa. Quer substituí-la?')) return;
  try {
    const settings = formConfig();
    await update(cfgRef, settings);
    const tx = await runTransaction(gameRef, (current) => {
      if (advance && current?.status === 'playing') return;
      return novaRodada(current, settings.duration_seconds);
    }, { applyLocally: false });
    note('action-feedback', tx.committed ? 'Nova rodada iniciada.' : 'Não foi possível iniciar a próxima rodada.', !tx.committed);
  } catch (error) {
    note('action-feedback', `Falha ao iniciar: ${error.message}`, true);
  }
}

async function addTime() {
  const seconds = formConfig().time_power_seconds;
  try {
    const tx = await runTransaction(gameRef, (current) => {
      if (!current || current.status !== 'playing') return;
      current.endsAt = Math.max(Date.now(), Number(current.endsAt) || Date.now()) + seconds * 1000;
      return current;
    }, { applyLocally: false });
    note('action-feedback', tx.committed ? `+${seconds} segundos adicionados.` : 'Não há rodada ativa.', !tx.committed);
  } catch (error) {
    note('action-feedback', error.message, true);
  }
}

async function reveal(letter) {
  let result = '';
  try {
    const tx = await runTransaction(gameRef, (current) => {
      if (!current || current.status !== 'playing') return;
      const target = palavraOculta(current, letter);
      if (!target) return;
      if (letter) {
        const slots = [...target.key].map((_, index) => index).filter((index) => !(current.hints?.[target.key] || [])[index]);
        if (!slots.length) return;
        const index = slots[Math.floor(Math.random() * slots.length)];
        const hints = [...(current.hints?.[target.key] || Array(target.key.length).fill(false))];
        hints[index] = true;
        current.hints ||= {};
        current.hints[target.key] = hints;
        result = 'Uma letra foi revelada.';
      } else {
        current.revealed ||= {};
        current.revealed[target.key] = { word: target.word, source: 'host', at: Date.now() };
        current.used ||= {};
        current.used[target.key] = true;
        result = `Palavra revelada: ${target.word}.`;
        if (concluidas(current) >= (current.words || []).length) { current.status = 'complete'; current.endedAt = Date.now(); }
      }
      return current;
    }, { applyLocally: false });
    note('action-feedback', tx.committed && result ? result : 'Não há alvo oculto disponível.', !tx.committed || !result);
  } catch (error) {
    note('action-feedback', error.message, true);
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText($('scene-url').value);
    note('settings-feedback', 'Link da cena copiado.');
  } catch {
    $('scene-url').select();
    document.execCommand('copy');
    note('settings-feedback', 'Link da cena copiado.');
  }
}

function testWord(event) {
  event.preventDefault();
  const input = $('manual-word');
  const word = input.value.trim();
  if (!/^\p{L}+$/u.test(word)) { note('test-feedback', 'Digite somente uma palavra, sem espaços.', true); return; }
  if (!state || state.status !== 'playing') {
    note('test-feedback', 'Inicie uma rodada para consultar o gabarito; o teste não altera o jogo.', true);
    return;
  }
  const matches = (state.words || []).some((answer) => normalizar(answer) === normalizar(word));
  input.value = '';
  note('test-feedback', matches ? `“${word}” está no gabarito. O teste não altera a rodada nem o ranking.` : `“${word}” não está no gabarito. O teste não altera a rodada.`, !matches);
}

async function setDisplay(mode) {
  const period = $('ranking-period').value;
  const safeMode = mode === 'ranking' ? 'ranking' : 'game';
  try {
    await update(viewRef, { mode: safeMode, period, updatedAt: Date.now() });
    currentView = { mode: safeMode, period };
    note('action-feedback', safeMode === 'ranking' ? `Exibindo ranking: ${rankingPeriodLabels[period]}.` : 'Tabuleiro exibido novamente.');
  } catch (error) {
    note('action-feedback', `Não foi possível atualizar a tela: ${error.message}`, true);
  }
}

function init() {
  const gameUrl = new URL('./', location.href);
  gameUrl.searchParams.set('room', room);
  gameUrl.searchParams.set('overlay', '1');
  $('scene-url').value = gameUrl.href;
  const ordinaryUrl = new URL('./', location.href);
  ordinaryUrl.searchParams.set('room', room);
  $('game-link').href = ordinaryUrl.href;
  $('room-name').textContent = `Sala ${room}`;

  $('source-mode').addEventListener('change', () => fill({ ...conf, source_mode: $('source-mode').value }));
  $('save').addEventListener('click', () => void save());
  $('start-round').addEventListener('click', () => void startRound(false));
  $('next-round').addEventListener('click', () => void startRound(true));
  $('add-time').addEventListener('click', () => void addTime());
  $('reveal-letter').addEventListener('click', () => void reveal(true));
  $('reveal-word').addEventListener('click', () => void reveal(false));
  $('copy-url').addEventListener('click', () => void copy());
  $('manual-form').addEventListener('submit', (event) => void testWord(event));
  $('show-ranking').addEventListener('click', () => void setDisplay('ranking'));
  $('show-game').addEventListener('click', () => void setDisplay('game'));
  $('ranking-period').addEventListener('change', () => {
    const period = $('ranking-period').value;
    currentView = { ...currentView, period };
    void update(viewRef, { mode: currentView.mode || 'game', period, updatedAt: Date.now() }).catch((error) => note('action-feedback', error.message, true));
    renderRankingPreview();
  });

  onValue(cfgRef, (snapshot) => fill(snapshot.val() || conf));
  onValue(gameRef, (snapshot) => renderState(snapshot.val()));
  onValue(statusRef, (snapshot) => renderStatus(snapshot.val() || {}));
  onValue(viewRef, (snapshot) => {
    currentView = { mode: 'game', period: 'daily', ...(snapshot.val() || {}) };
    $('ranking-period').value = ['daily', 'weekly', 'monthly', 'all'].includes(currentView.period) ? currentView.period : 'daily';
    renderRankingPreview();
  });
  onValue(rankingsRef, (snapshot) => { rankings = snapshot.val(); renderRankingPreview(); });
  setInterval(() => { if (state?.status === 'playing') renderState(state); }, 1000);
}

init();
