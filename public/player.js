const socket = io();
const KEY = 'sinifYarisiOyuncu';
let session = null;
try { session = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
let joined = false;
let lastQuestionKey = null;

function forget() {
  session = null;
  joined = false;
  localStorage.removeItem(KEY);
}

function showJoin(message) {
  stopTimer();
  lastQuestionKey = null;
  const pinFromUrl = new URLSearchParams(location.search).get('pin') || '';
  const err = h('div', { class: 'error' }, message || '');
  const pin = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'Oyun kodu', maxlength: 6, value: pinFromUrl, autocomplete: 'off' });
  const name = h('input', { type: 'text', placeholder: 'Adın', maxlength: 20, autocomplete: 'off' });
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Katıl');
  const form = h('form', { class: 'join', onsubmit: (e) => {
    e.preventDefault();
    btn.disabled = true;
    socket.emit('player:join', { pin: pin.value, name: name.value }, (res) => {
      btn.disabled = false;
      if (!res.ok) { err.textContent = res.error; return; }
      session = { pin: res.pin, playerId: res.playerId, token: res.token };
      localStorage.setItem(KEY, JSON.stringify(session));
      joined = true;
    });
  } }, pin, name, btn, err);
  mount(h('div', { class: 'center' }, h('h1', {}, 'Sınıf Yarışı'), form));
  (pinFromUrl ? name : pin).focus();
}

function bar(s) {
  return h('div', { class: 'pbar' }, h('span', {}, s.name), h('span', {}, s.score + ' puan'));
}

function render(s) {
  if (s.phase !== 'question') { stopTimer(); lastQuestionKey = null; }

  if (s.phase === 'lobby') {
    return mount(bar(s), h('div', { class: 'center' },
      h('div', { class: 'big' }, 'Katıldın!'),
      h('div', { class: 'muted' }, 'Adın tahtada görünüyor. Öğretmenin oyunu başlatması bekleniyor…')));
  }

  if (s.phase === 'question') {
    if (s.answered) {
      stopTimer();
      lastQuestionKey = null;
      return mount(bar(s), h('div', { class: 'center' },
        h('div', { class: 'big' }, 'Cevabın alındı'),
        h('div', { class: 'muted' }, 'Sonuç birazdan açıklanacak…')));
    }
    if (lastQuestionKey === s.index) return; // aynı soru zaten ekranda
    lastQuestionKey = s.index;
    const fill = h('div');
    const send = (answer) => socket.emit('player:answer', { answer });
    let answerArea;
    if (s.type === 'short') {
      const input = h('input', { type: 'text', placeholder: 'Cevabını yaz', maxlength: 100, autocomplete: 'off' });
      answerArea = h('form', { class: 'join', style: 'max-width:none', onsubmit: (e) => {
        e.preventDefault();
        if (input.value.trim()) send(input.value);
      } }, input, h('button', { class: 'primary', type: 'submit' }, 'Gönder'));
      setTimeout(() => input.focus(), 0);
    } else {
      answerArea = h('div', { class: 'answers' }, s.options.map((o, i) =>
        h('button', { class: 'opt-' + i, onclick: () => send(i) }, h('span', { class: 'letter' }, LETTERS[i]), o)));
    }
    mount(bar(s), h('div', { class: 'timebar' }, fill),
      h('div', { class: 'pq' },
        h('div', { class: 'muted' }, `Soru ${s.index + 1} / ${s.total}`),
        h('div', { class: 'qtext' }, s.text),
        s.imageUrl && h('img', { src: s.imageUrl, alt: '' }),
        answerArea));
    runTimer(s.remainingMs, s.timeLimit, (_, ratio) => { fill.style.width = ratio * 100 + '%'; });
    return;
  }

  if (s.phase === 'reveal' || s.phase === 'leaderboard') {
    const title = !s.answered ? 'Süre doldu' : s.correct ? 'Doğru!' : 'Yanlış';
    return mount(bar(s), h('div', { class: 'center ' + (s.correct ? 'result-good' : 'result-bad') },
      h('div', { class: 'big' }, title),
      s.correct ? h('div', { class: 'big' }, '+' + s.points) : h('div', {}, 'Doğru cevap: ', h('b', {}, s.correctText)),
      s.rank ? h('div', {}, `Sıralaman: ${s.rank} / ${s.playerCount}`) : null));
  }

  if (s.phase === 'final') {
    return mount(bar(s), h('div', { class: 'center' },
      h('div', { class: 'muted' }, 'Yarışma bitti'),
      s.rank && s.rank <= 3 ? h('div', { class: 'medal' }, ['🥇', '🥈', '🥉'][s.rank - 1]) : null,
      s.rank ? h('div', { class: 'big' }, s.rank <= 3 ? `Kürsüdesin: ${s.rank}. oldun!` : `${s.rank}. oldun`) : null,
      h('div', {}, s.rank ? `${s.playerCount} kişi arasında, ${s.score} puan` : `${s.score} puan`),
      h('button', { onclick: () => { forget(); showJoin(); } }, 'Yeni oyuna katıl')));
  }
}

socket.on('state', render);
socket.on('kicked', () => { forget(); showJoin('Oyundan çıkarıldın.'); });
socket.on('ended', () => { forget(); showJoin('Oyun sona erdi.'); });
socket.on('connect', () => {
  if (!session) return showJoin();
  socket.emit('player:resume', session, (res) => {
    if (res.ok) joined = true;
    else { forget(); showJoin(); }
  });
});
socket.on('disconnect', () => {
  if (joined) {
    stopTimer();
    lastQuestionKey = null;
    mount(h('div', { class: 'center' }, h('div', { class: 'big' }, 'Bağlantı koptu'), h('div', { class: 'muted' }, 'Yeniden bağlanılıyor…')));
  }
});
