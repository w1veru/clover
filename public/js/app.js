/* Clover — frontend */

const GENRES = [
  { name: 'Поп', q: 'pop hits' },
  { name: 'Русский рок', q: 'русский рок хиты' },
  { name: 'Электроника', q: 'electronic dance music hits' },
  { name: 'Хип-хоп', q: 'hip hop hits' },
  { name: 'Рэп', q: 'рэп хиты' },
  { name: 'Джаз', q: 'jazz instrumental' },
  { name: 'Классика', q: 'classical music' },
  { name: 'Инди', q: 'indie rock' },
];

const state = {
  view: 'home',
  query: '',
  queue: [],
  qIndex: -1,
  current: null,
  searchResults: null,
};

let liked = JSON.parse(localStorage.getItem('clover_liked') || '[]');
let playlists = JSON.parse(localStorage.getItem('clover_playlists') || '{}');

const $ = (s) => document.querySelector(s);
const view = $('#view');

/* ---------- helpers ---------- */

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function saveLiked() { localStorage.setItem('clover_liked', JSON.stringify(liked)); }
function savePlaylists() { localStorage.setItem('clover_playlists', JSON.stringify(playlists)); renderPlaylists(); }

function isLiked(id) { return liked.some((t) => t.id === id); }

function toggleLike(track) {
  const i = liked.findIndex((t) => t.id === track.id);
  if (i >= 0) liked.splice(i, 1);
  else liked.unshift(track);
  saveLiked();
  updateLikeBtn();
  syncWaveUI();
  if (state.view === 'liked') renderLiked();
}

async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || j.error || `HTTP ${r.status}`);
  return j;
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- track rows ---------- */

function trackRowHTML(t, i, extra = '') {
  const likedCls = isLiked(t.id) ? 'liked' : '';
  return `
    <div class="track-row ${state.current?.id === t.id ? 'playing' : ''}" data-id="${esc(t.id)}" ${extra}>
      <span class="track-idx">${i + 1}</span>
      <svg class="track-play-ico" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
      <img class="track-thumb" src="${esc(t.thumb)}" alt="" loading="lazy" />
      <div style="min-width:0">
        <div class="t-title">${esc(t.title)}</div>
        <div class="t-artist">${esc(t.artists)}${t.duration ? ' · ' + esc(t.duration) : ''}</div>
      </div>
      <div style="display:flex;gap:2px">
        <button class="icon-btn row-like ${likedCls}" data-like="${esc(t.id)}" title="Нравится" style="width:32px;height:32px">
          <svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
        </button>
        <button class="icon-btn row-pl" data-pl-add="${esc(t.id)}" title="В плейлист" style="width:32px;height:32px">
          <svg viewBox="0 0 24 24"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>
        </button>
      </div>
    </div>`;
}

function bindTrackRows(container, tracks) {
  container.querySelectorAll('.track-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-like],[data-pl-add]')) return;
      const id = row.dataset.id;
      const idx = tracks.findIndex((t) => t.id === id);
      if (idx >= 0) playQueue(tracks, idx);
    });
  });
  container.querySelectorAll('[data-like]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.like;
      const t = tracks.find((x) => x.id === id) || liked.find((x) => x.id === id);
      if (t) toggleLike(t);
    });
  });
  container.querySelectorAll('[data-pl-add]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.plAdd;
      const t = tracks.find((x) => x.id === id) || liked.find((x) => x.id === id);
      if (!t) return;
      const name = prompt('Название плейлиста:', 'Мой плейлист');
      if (!name) return;
      playlists[name] = playlists[name] || [];
      if (!playlists[name].some((x) => x.id === t.id)) playlists[name].push(t);
      savePlaylists();
    });
  });
}

/* ---------- views ---------- */

async function renderHome() {
  state.view = 'home';
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';

  view.innerHTML = `
    <div class="greeting">${greet}</div>
    <div class="chips" id="chips">
      ${GENRES.map((g, i) => `<button class="chip ${i === 0 ? 'active' : ''}" data-q="${esc(g.q)}" data-name="${esc(g.name)}">${esc(g.name)}</button>`).join('')}
    </div>
    <div id="sections"><div class="loading">Загружаю подборки…</div></div>`;

  const sectionsEl = $('#sections');
  const chipBtns = [...document.querySelectorAll('.chip')];
  let activeChip = GENRES[0];

  async function loadGenre(g) {
    sectionsEl.innerHTML = '<div class="loading">Ищу музыку…</div>';
    try {
      const data = await api(`/api/search?q=${encodeURIComponent(g.q)}`);
      const songs = data.songs.slice(0, 12);
      sectionsEl.innerHTML = `
        <div class="section">
          <div class="section-head">
            <div class="section-title">${esc(g.name)}</div>
            <div class="section-link" id="playAll">Слушать всё</div>
          </div>
          <div class="cards">
            ${songs.map((t) => `
              <div class="card" data-id="${esc(t.id)}">
                <img class="card-cover" src="${esc(t.thumb)}" alt="" loading="lazy" />
                <div class="card-title">${esc(t.title)}</div>
                <div class="card-sub">${esc(t.artists)}</div>
              </div>`).join('')}
          </div>
        </div>`;
      bindCards(sectionsEl, songs);
      $('#playAll').addEventListener('click', () => playQueue(songs, 0));
    } catch (e) {
      sectionsEl.innerHTML = `<div class="empty">Не удалось загрузить: ${esc(e.message)}</div>`;
    }
  }

  chipBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      chipBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeChip = GENRES.find((g) => g.q === btn.dataset.q) || GENRES[0];
      loadGenre(activeChip);
    });
  });

  loadGenre(activeChip);
}

function bindCards(container, tracks) {
  container.querySelectorAll('.card').forEach((card) => {
    card.addEventListener('click', () => {
      const idx = tracks.findIndex((t) => t.id === card.dataset.id);
      if (idx >= 0) playQueue(tracks, idx);
    });
  });
}

async function renderSearch() {
  state.view = 'search';
  view.innerHTML = `
    <div class="greeting" style="font-size:24px">Поиск</div>
    <div id="results"><div class="empty">Введите запрос в строку поиска выше</div></div>`;
  $('#searchInput').focus();
  if (state.query) doSearch(state.query);
}

let searchTimer = null;
function onSearchInput() {
  const q = $('#searchInput').value.trim();
  state.query = q;
  clearTimeout(searchTimer);
  if (!q) {
    if (state.view === 'search') renderSearch();
    return;
  }
  searchTimer = setTimeout(() => doSearch(q), 400);
}

async function doSearch(q) {
  const el = $('#results');
  if (!el) return;
  el.innerHTML = '<div class="loading">Ищу…</div>';
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    state.searchResults = data;
    const songs = data.songs.slice(0, 25);
    const others = [
      ...data.artists.map((a) => ({ ...a, kind: 'Исполнитель' })),
      ...data.albums.map((a) => ({ ...a, kind: 'Альбом' })),
      ...data.playlists.map((p) => ({ ...p, kind: 'Плейлист' })),
    ].slice(0, 12);

    el.innerHTML = `
      ${songs.length ? `
        <div class="section-head" style="margin:16px 0 8px">
          <div class="section-title" style="font-size:17px">Треки</div>
          <div class="section-link" id="playAll">Слушать все</div>
        </div>
        <div class="track-list">${songs.map((t, i) => trackRowHTML(t, i)).join('')}</div>` : ''}
      ${others.length ? `
        <div class="section" style="margin-top:28px">
          <div class="section-title" style="font-size:17px;margin-bottom:14px">Ещё</div>
          <div class="cards">
            ${others.map((o) => `
              <div class="card" data-q="${esc(o.title)}">
                <img class="card-cover" src="${esc(o.thumb)}" alt="" loading="lazy" />
                <div class="card-title">${esc(o.title)}</div>
                <div class="card-sub">${esc(o.kind)}</div>
              </div>`).join('')}
          </div>
        </div>` : ''}
      ${!songs.length && !others.length ? '<div class="empty">Ничего не найдено</div>' : ''}`;

    bindTrackRows(el, songs);
    el.querySelectorAll('.card[data-q]').forEach((c) => {
      c.addEventListener('click', () => {
        $('#searchInput').value = c.dataset.q;
        onSearchInput();
      });
    });
    const playAll = $('#playAll');
    if (playAll && songs.length) playAll.addEventListener('click', () => playQueue(songs, 0));
  } catch (e) {
    el.innerHTML = `<div class="empty">Ошибка поиска: ${esc(e.message)}</div>`;
  }
}

function renderLiked() {
  state.view = 'liked';
  view.innerHTML = `
    <div class="greeting" style="font-size:24px">Мне нравится</div>
    <div class="track-list" id="likedList">
      ${liked.length ? liked.map((t, i) => trackRowHTML(t, i)).join('') : '<div class="empty">Пока пусто — нажимайте на сердечко у треков</div>'}
    </div>`;
  bindTrackRows(view, liked);
}

function renderPlaylists() {
  const el = $('#playlists');
  const names = Object.keys(playlists);
  el.innerHTML = names.length
    ? names.map((n) => `<div class="pl-item" data-pl="${esc(n)}">${esc(n)} · ${playlists[n].length}</div>`).join('')
    : '<div class="pl-item" style="cursor:default">Пусто</div>';
  el.querySelectorAll('.pl-item[data-pl]').forEach((d) => {
    d.addEventListener('click', () => renderPlaylist(d.dataset.pl));
  });
}

function renderPlaylist(name) {
  state.view = 'playlist';
  const tracks = playlists[name] || [];
  view.innerHTML = `
    <div class="greeting" style="font-size:24px">${esc(name)}</div>
    <div class="track-list" id="plList">
      ${tracks.length ? tracks.map((t, i) => trackRowHTML(t, i)).join('') : '<div class="empty">Плейлист пуст</div>'}
    </div>`;
  bindTrackRows(view, tracks);
}

function switchView(v) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  document.getElementById('app').classList.toggle('wave-active', v === 'wave');
  if (v === 'home') renderHome();
  else if (v === 'search') renderSearch();
  else if (v === 'liked') renderLiked();
  else if (v === 'wave') renderWave();
}

/* ---------- wave view («Моя волна») ---------- */

const WAVE_ICONS = {
  prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>',
  like: '<svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
};

function renderWave() {
  state.view = 'wave';
  view.innerHTML = `
    <div class="wave-view">
      <canvas id="waveCanvas"></canvas>
      <div class="wave-card">
        <div class="wave-tag">Моя волна</div>
        <img id="waveThumb" class="wave-thumb" alt="" />
        <div id="waveTitle" class="wave-title">Ничего не играет</div>
        <div id="waveArtist" class="wave-artist"></div>
        <div class="wave-controls">
          <button id="wPrev" class="icon-btn" title="Назад">${WAVE_ICONS.prev}</button>
          <button id="wPlay" class="play-btn" title="Играть/пауза" data-icon="play"></button>
          <button id="wNext" class="icon-btn" title="Вперёд">${WAVE_ICONS.next}</button>
          <button id="wLike" class="icon-btn" title="Нравится">${WAVE_ICONS.like}</button>
        </div>
        <div id="waveStatus" class="wave-status"></div>
      </div>
      ${liked.length ? `
        <div class="wave-liked">
          <div class="section-title" style="font-size:17px;margin-bottom:12px">Из твоих лайков</div>
          <div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr))">
            ${liked.slice(0, 10).map((t) => `
              <div class="card" data-id="${esc(t.id)}">
                <img class="card-cover" src="${esc(t.thumb)}" alt="" loading="lazy" />
                <div class="card-title">${esc(t.title)}</div>
                <div class="card-sub">${esc(t.artists)}</div>
              </div>`).join('')}
          </div>
        </div>` : ''}
    </div>`;

  $('#wPrev').addEventListener('click', prevTrack);
  $('#wNext').addEventListener('click', () => nextTrack());
  $('#wPlay').addEventListener('click', togglePlay);
  $('#wLike').addEventListener('click', () => { if (state.current) toggleLike(state.current); });
  view.querySelectorAll('.wave-liked .card').forEach((card) => {
    card.addEventListener('click', () => {
      const idx = liked.findIndex((t) => t.id === card.dataset.id);
      if (idx >= 0) playQueue(liked, idx);
    });
  });
  syncWaveUI();
}

function syncWaveUI() {
  const thumb = $('#waveThumb');
  if (!thumb) return;
  const t = state.current;
  thumb.src = t?.thumb || '';
  thumb.style.display = t?.thumb ? 'block' : 'none';
  $('#waveTitle').textContent = t?.title || 'Ничего не играет';
  $('#waveArtist').textContent = t ? (t.artists || '') : 'Нажмите play, чтобы начать слушать';
  const likeBtn = $('#wLike');
  likeBtn.classList.toggle('liked', !!(t && isLiked(t.id)));
  syncPlayButtons();
}

/* ---------- animated background ---------- */

const BLOBS = [
  { c: '255,219,77', x: 0.5, y: 0.42, r: 0.36, sp: 0.00010, ph: 0.0, band: [1, 8] },   // gold centre
  { c: '255,93,143', x: 0.18, y: 0.3, r: 0.3, sp: 0.00013, ph: 2.1, band: [8, 22] },  // pink
  { c: '155,92,255', x: 0.82, y: 0.68, r: 0.32, sp: 0.00009, ph: 4.2, band: [22, 48] }, // purple
  { c: '77,195,255', x: 0.78, y: 0.18, r: 0.26, sp: 0.00015, ph: 1.2, band: [48, 95] }, // blue
  { c: '255,158,77', x: 0.14, y: 0.78, r: 0.28, sp: 0.00011, ph: 3.3, band: [95, 150] }, // orange
  { c: '255,219,77', x: 0.62, y: 0.85, r: 0.24, sp: 0.00014, ph: 5.0, band: [2, 14] },  // gold lower
];
const energies = new Array(BLOBS.length).fill(0);

function waveLoop(t) {
  requestAnimationFrame(waveLoop);
  const canvas = document.getElementById('waveCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // audio energy per band
  if (analyser && freqData) {
    analyser.getByteFrequencyData(freqData);
    BLOBS.forEach((b, i) => {
      const [a, z] = b.band;
      let s = 0;
      for (let k = a; k < z && k < freqData.length; k++) s += freqData[k];
      const e = s / ((z - a) * 255);
      energies[i] += (e - energies[i]) * 0.18;
    });
  } else {
    energies.fill(0.12); // idle gentle pulse
    BLOBS.forEach((b, i) => { energies[i] = 0.1 + 0.08 * Math.sin(t * 0.001 + b.ph); });
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#0e0e16';
  ctx.fillRect(0, 0, w, h);
  // faint gold centre glow
  const cg = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.45, Math.min(w, h) * 0.7);
  cg.addColorStop(0, 'rgba(255,219,77,0.07)');
  cg.addColorStop(1, 'rgba(255,219,77,0)');
  ctx.fillStyle = cg;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = 'lighter';
  BLOBS.forEach((b, i) => {
    const e = energies[i];
    const px = (b.x + Math.sin(t * b.sp * 8 + b.ph) * 0.1) * w;
    const py = (b.y + Math.cos(t * b.sp * 6 + b.ph) * 0.1) * h;
    const rad = b.r * Math.min(w, h) * (1 + e * 1.6);
    const alpha = 0.28 + e * 0.5;
    const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, `rgba(${b.c},${alpha})`);
    g.addColorStop(0.5, `rgba(${b.c},${alpha * 0.3})`);
    g.addColorStop(1, `rgba(${b.c},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  });
}
requestAnimationFrame(waveLoop);

/* ---------- player (HTMLAudio + /api/stream) ---------- */

const audioEl = $('#audioEl');
let audioCtx = null;
let analyser = null;
let freqData = null;

function isPlaying() {
  return !audioEl.paused && !audioEl.ended;
}


function ensureAudioGraph() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    const src = audioCtx.createMediaElementSource(audioEl);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;
    src.connect(analyser);
    analyser.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function syncPlayButtons() {
  const playing = isPlaying();
  $('#playIcon').style.display = playing ? 'none' : 'block';
  $('#pauseIcon').style.display = playing ? 'block' : 'none';
  const wPlay = $('#wPlay');
  if (wPlay) {
    wPlay.dataset.icon = playing ? 'pause' : 'play';
    wPlay.innerHTML = playing ? WAVE_ICONS.pause : WAVE_ICONS.play;
  }
}

function playQueue(tracks, index) {
  state.queue = tracks;
  state.qIndex = index;
  playCurrent();
}

function playCurrent() {
  const t = state.queue[state.qIndex];
  if (!t) return;
  state.current = t;
  ensureAudioGraph();
  $('#pTitle').textContent = t.title;
  $('#pArtist').textContent = t.artists || '';
  $('#pThumb').src = t.thumb || '';
  $('#pThumb').style.display = t.thumb ? 'block' : 'none';
  const ws = $('#waveStatus');
  if (ws) ws.textContent = '';
  updateLikeBtn();
  markPlayingRow();
  syncWaveUI();
  audioEl.src = `/api/stream?src=${t.src || 'yt'}&id=${encodeURIComponent(t.id)}`;
  audioEl.play().catch(() => {});
}

function nextTrack(auto = false) {
  if (!state.queue.length) return;
  let i = state.qIndex + 1;
  if (i >= state.queue.length) {
    if (auto) i = 0;
    else return;
  }
  state.qIndex = i;
  playCurrent();
}

function prevTrack() {
  if (!state.queue.length) return;
  if (audioEl.currentTime > 3) { audioEl.currentTime = 0; return; }
  state.qIndex = Math.max(0, state.qIndex - 1);
  playCurrent();
}

async function startWaveMix() {
  const st = $('#waveStatus');
  if (st) st.textContent = 'Собираю волну…';
  try {
    const genre = GENRES[Math.floor(Math.random() * GENRES.length)];
    const r = await fetch(`/api/search?q=${encodeURIComponent(genre.q)}`);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || data.error || `HTTP ${r.status}`);
    const songs = (data.songs || []).slice(0, 20);
    if (!songs.length) throw new Error('пустая выдача');
    if (st) st.textContent = '';
    playQueue(songs, 0);
  } catch (e) {
    if (st) st.textContent = `Не удалось собрать волну: ${e.message}`;
  }
}

function togglePlay() {
  if (!state.current) {
    startWaveMix();
    return;
  }
  ensureAudioGraph();
  if (audioEl.paused) audioEl.play().catch(() => {});
  else audioEl.pause();
}

function updateLikeBtn() {
  $('#likeBtn').classList.toggle('liked', state.current && isLiked(state.current.id));
}

function markPlayingRow() {
  document.querySelectorAll('.track-row.playing').forEach((r) => r.classList.remove('playing'));
  const row = document.querySelector(`.track-row[data-id="${CSS.escape(state.current?.id || '')}"]`);
  if (row) row.classList.add('playing');
}

function updateProgress() {
  $('#curTime').textContent = fmtTime(audioEl.currentTime);
  $('#durTime').textContent = fmtTime(audioEl.duration);
  const pct = audioEl.duration ? (audioEl.currentTime / audioEl.duration) * 100 : 0;
  $('#progressFill').style.width = `${pct}%`;
}

audioEl.addEventListener('timeupdate', updateProgress);
audioEl.addEventListener('durationchange', updateProgress);
audioEl.addEventListener('loadedmetadata', updateProgress);
audioEl.addEventListener('play', syncPlayButtons);
audioEl.addEventListener('pause', syncPlayButtons);
audioEl.addEventListener('ended', () => nextTrack(true));
audioEl.addEventListener('error', () => {
  const st = $('#waveStatus');
  if (st) st.textContent = 'Не удалось загрузить трек — источник недоступен';
  if (state.current) $('#pArtist').textContent = 'Ошибка загрузки аудио';
});

/* ---------- events ---------- */

$('#searchInput').addEventListener('input', onSearchInput);
$('#searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && state.query) {
    clearTimeout(searchTimer);
    if (state.view !== 'search') switchView('search');
    doSearch(state.query);
  }
});

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

$('#playBtn').addEventListener('click', togglePlay);
$('#nextBtn').addEventListener('click', () => nextTrack());
$('#prevBtn').addEventListener('click', prevTrack);

$('#likeBtn').addEventListener('click', () => {
  if (state.current) { toggleLike(state.current); syncWaveUI(); }
});

$('#progress').addEventListener('click', (e) => {
  if (!audioEl.duration) return;
  const rect = e.currentTarget.getBoundingClientRect();
  audioEl.currentTime = ((e.clientX - rect.left) / rect.width) * audioEl.duration;
});

$('#volume').addEventListener('input', (e) => {
  audioEl.volume = +e.target.value / 100;
});
audioEl.volume = 0.8;

/* ---------- init ---------- */

renderPlaylists();
renderWave();
