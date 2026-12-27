const socket = io({
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: Infinity
});

let room = null;
let authorized = false;
let raceStarted = false;
let finished = false;
let roster = [];
let positions = new Map();
let levels = new Map();
let lineElements = new Map();
let lastFrame = 0;
let raceStartPerf = 0;

const $ = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>\'"]/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
}[char]));

function fullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.();
  } else {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
}

$('fullscreen').onclick = fullscreen;

// QR size is a local display preference and does not affect the QR image itself.
const QR_DEFAULT = 300;
function setQrSize(value) {
  const size = Math.max(140, Math.min(520, Math.round(Number(value) / 10) * 10));
  document.documentElement.style.setProperty('--qr-size', `${size}px`);
  $('qrSize').value = String(size);
  $('qrSizeValue').textContent = `${size} px`;
  try {
    localStorage.setItem('scream-race-qr-size', String(size));
  } catch {
    // The slider still works when browser storage is disabled.
  }
}

let savedQrSize = QR_DEFAULT;
try {
  savedQrSize = Number(localStorage.getItem('scream-race-qr-size')) || QR_DEFAULT;
} catch {
  savedQrSize = QR_DEFAULT;
}
setQrSize(savedQrSize);
$('qrSize').addEventListener('input', event => setQrSize(event.target.value));
$('qrSmaller').onclick = () => setQrSize(Number($('qrSize').value) - 20);
$('qrLarger').onclick = () => setQrSize(Number($('qrSize').value) + 20);

(async () => {
  try {
    const response = await fetch('/api/create');
    if (!response.ok) throw new Error('Не удалось создать комнату');
    const data = await response.json();
    room = data.code;
    $('qr').src = data.qr;
    $('code').textContent = data.code;
    $('hostLogin').classList.remove('hidden');
  } catch {
    $('hostMessage').textContent = 'Не удалось создать комнату. Обнови страницу.';
  }
})();

$('hostLoginBtn').onclick = () => {
  const pin = $('hostPinInput').value.trim();
  if (!pin) {
    $('hostMessage').textContent = 'Введи PIN ведущего.';
    return;
  }
  socket.emit('host:join', { room, pin });
};
$('hostPinInput').addEventListener('keydown', event => {
  if (event.key === 'Enter') $('hostLoginBtn').click();
});

socket.on('host:authorized', () => {
  authorized = true;
  $('hostLogin').classList.add('hidden');
  $('hostControls').classList.remove('hidden');
  $('hostMessage').textContent = '';
});

socket.on('host:error', message => {
  $('hostMessage').textContent = message;
});

socket.on('state', state => {
  if (!authorized || raceStarted) return;
  const ready = state.players.filter(player => player.ready).length;
  $('playerCount').textContent = `${state.players.length} УЧАСТНИКОВ · ГОТОВЫ ${ready}`;
  $('players').innerHTML = state.players.length
    ? state.players.map((player, index) => `
        <div class="player-row">
          <b>${index + 1}. ${esc(player.name)}</b>
          <span class="${player.ready ? 'ready' : 'not-ready'}">${player.ready ? 'МИКРОФОН ✓' : 'РАЗРЕШИТЬ МИКРОФОН'}</span>
        </div>`).join('')
    : '<div class="empty">ОЖИДАНИЕ ИГРОКОВ…</div>';
  $('start').disabled = ready === 0 || state.status !== 'lobby';
});

$('start').onclick = () => socket.emit('host:start');

function lightsMarkup() {
  return `<div class="holiday-lights" aria-hidden="true">${'<i></i>'.repeat(18)}</div>`;
}

socket.on('raceStart', data => {
  if (!authorized) return;
  raceStarted = true;
  finished = false;
  roster = data.players || [];
  positions = new Map();
  levels = new Map();
  lineElements = new Map();

  document.body.innerHTML = `${lightsMarkup()}
    <div class="holiday-side holiday-side-left" aria-hidden="true">🎄</div>
    <div class="holiday-side holiday-side-right" aria-hidden="true">🎁</div>
    <main class="screen race-screen">
      <button id="fullscreen" class="fullscreen-btn">⛶ ПОЛНЫЙ ЭКРАН</button>
      <header class="race-header">
        <div class="race-title">SCREAM RACE <span class="title-star">✦</span></div>
        <div class="race-info">🎄 КРИЧИТЕ ГРОМЧЕ! ФИНИШ НЕ РАНЬШЕ 30 СЕКУНД 🎄</div>
      </header>
      <div class="track-wrap" id="track"></div>
    </main>
    <div class="watermark">by: @mansflow.kz</div>`;

  $('fullscreen').onclick = fullscreen;
  $('track').innerHTML = roster.map((player, index) => {
    positions.set(player.player, 0);
    levels.set(player.player, 0);
    return `<div class="racer" id="racer${player.player}">
      <span class="racer-label">${String(index + 1).padStart(2, '0')}. ${esc(player.name)}</span>
      <span class="racer-line"><i id="line${player.player}"></i></span>
    </div>`;
  }).join('');
  for (const player of roster) {
    lineElements.set(player.player, $('line' + player.player));
  }

  sizeRaceRows();
  window.addEventListener('resize', sizeRaceRows);
  raceStartPerf = performance.now();
  lastFrame = 0;
  requestAnimationFrame(frame);
});

function sizeRaceRows() {
  const track = $('track');
  if (!track) return;
  const availableHeight = Math.max(
    100,
    window.innerHeight - track.getBoundingClientRect().top - 12
  );
  const rowHeight = Math.max(4.5, Math.min(18, availableHeight / Math.max(1, roster.length)));
  document.documentElement.style.setProperty('--racer-row-height', `${rowHeight.toFixed(2)}px`);
  const fontSize = Math.max(5, Math.min(11, rowHeight * 0.78));
  document.documentElement.style.setProperty('--racer-font-size', `${fontSize.toFixed(2)}px`);
}

socket.on('voiceBatch', data => {
  if (!raceStarted || finished) return;
  for (const item of data.levels || []) {
    levels.set(Number(item.player), Number(item.level) || 0);
  }
});

function frame(now) {
  if (!raceStarted || finished) return;
  const deltaSeconds = Math.min(0.05, lastFrame ? (now - lastFrame) / 1000 : 0);
  lastFrame = now;
  const minimumTimePassed = now - raceStartPerf >= 30000;
  let firstFinisher = null;

  for (const player of roster) {
    const id = player.player;
    const current = positions.get(id) || 0;
    const rawLevel = levels.get(id) || 0;
    // Maximum speed remains low enough that a racer cannot finish in under 30 seconds.
    const voice = Math.max(0, Math.min(1, (rawLevel - 0.035) / 0.75));
    const speed = 0.10 + voice * 3.05;
    const next = Math.min(100, current + speed * deltaSeconds);
    positions.set(id, next);
    const line = lineElements.get(id);
    if (line) line.style.width = `${next}%`;
    if (next >= 100 && minimumTimePassed && firstFinisher === null) {
      firstFinisher = id;
    }
  }

  if (firstFinisher !== null) {
    finished = true;
    raceStarted = false;
    socket.emit('host:finish', { winner: firstFinisher });
    return;
  }
  requestAnimationFrame(frame);
}

socket.on('result', ({ winnerName }) => {
  raceStarted = false;
  finished = true;
  document.body.innerHTML = `${lightsMarkup()}
    <div class="holiday-side holiday-side-left" aria-hidden="true">🎄</div>
    <div class="holiday-side holiday-side-right" aria-hidden="true">🎁</div>
    <main class="screen result-screen">
      <button id="fullscreen" class="fullscreen-btn">⛶ ПОЛНЫЙ ЭКРАН</button>
      <div class="brand">SCREAM RACE</div>
      <div class="brand-sub">🏆 НОВОГОДНИЙ ПОБЕДИТЕЛЬ 🏆</div>
      <div class="winner-name">${esc(winnerName || 'УЧАСТНИК')}</div>
      <button id="newGame" class="main-btn">НОВАЯ ИГРА</button>
    </main>
    <div class="watermark">by: @mansflow.kz</div>`;
  $('fullscreen').onclick = fullscreen;
  $('newGame').onclick = () => location.reload();
});
