// Okuma yazma bilmeyen çocuklar için sesli-resimli İngilizce alıştırması.
// Sunucuya ihtiyaç duymaz: sesler tarayıcının konuşma motoruyla okunur.
const E = (word, pic) => ({ word, pic });
const C = (word, color) => ({ word, color });
const N = (word, num) => ({ word, num });
const TOPICS = [
  { name: 'Animals', icon: '🐶', items: [E('dog', '🐶'), E('cat', '🐱'), E('bird', '🐦'), E('fish', '🐟'), E('cow', '🐮'), E('horse', '🐴'), E('duck', '🦆'), E('rabbit', '🐰'), E('lion', '🦁'), E('elephant', '🐘'), E('monkey', '🐵'), E('sheep', '🐑')] },
  { name: 'Colors', icon: '🎨', items: [C('red', '#e53935'), C('blue', '#1e66f5'), C('yellow', '#ffd60a'), C('green', '#2e9e44'), C('orange', '#ff8a00'), C('purple', '#8e44ad'), C('pink', '#ff7eb6'), C('black', '#111111'), C('white', '#ffffff'), C('brown', '#7b4a21')] },
  { name: 'Numbers', icon: '🔢', items: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].map((w, i) => N(w, i + 1)) },
  { name: 'Fruits', icon: '🍎', items: [E('apple', '🍎'), E('banana', '🍌'), E('orange', '🍊'), E('grapes', '🍇'), E('strawberry', '🍓'), E('watermelon', '🍉'), E('lemon', '🍋'), E('pear', '🍐'), E('cherry', '🍒'), E('pineapple', '🍍')] },
  { name: 'Body', icon: '✋', items: [E('eye', '👁️'), E('ear', '👂'), E('nose', '👃'), E('mouth', '👄'), E('hand', '✋'), E('foot', '🦶'), E('tooth', '🦷'), E('leg', '🦵')] },
  { name: 'Vehicles', icon: '🚗', items: [E('car', '🚗'), E('bus', '🚌'), E('train', '🚂'), E('plane', '✈️'), E('boat', '⛵'), E('bike', '🚲'), E('truck', '🚚'), E('helicopter', '🚁'), E('rocket', '🚀'), E('tractor', '🚜')] },
];
const ROUNDS = 8;

// ---------- veli tarafından yüklenen ders dosyaları (bu cihazda saklanır) ----------
const LKEY = 'cocukDersler';
let lessons = [];
try { lessons = JSON.parse(localStorage.getItem(LKEY) || '[]'); } catch {}
const saveLessons = () => localStorage.setItem(LKEY, JSON.stringify(lessons));
function parseLesson(raw) {
  if (!raw || raw.type !== 'cocuk-ders' || !Array.isArray(raw.items) || !Array.isArray(raw.questions)) return null;
  const items = [];
  for (const it of raw.items.slice(0, 30)) {
    const word = typeof it.word === 'string' ? it.word.trim().slice(0, 30) : '';
    if (!word) return null;
    if (typeof it.color === 'string' && /^#[0-9a-f]{6}$/i.test(it.color)) items.push({ word, color: it.color });
    else if (Number.isInteger(it.num) && it.num >= 1 && it.num <= 20) items.push({ word, num: it.num });
    else if (typeof it.pic === 'string' && it.pic && it.pic.length <= 12) items.push({ word, pic: it.pic });
    else return null;
  }
  const questions = raw.questions.slice(0, 30).filter((w) => items.some((i) => i.word === w));
  if (items.length < 2 || !questions.length) return null;
  return { name: String(raw.title || 'Ders').slice(0, 30), icon: typeof raw.icon === 'string' && raw.icon.length <= 12 ? raw.icon : '📘', items, questions, lesson: true };
}

// ---------- ses ----------
const synth = window.speechSynthesis;
let voice = null;
function pickVoice() {
  const vs = synth ? synth.getVoices().filter((v) => /^en[-_]/i.test(v.lang)) : [];
  voice = vs.find((v) => /en[-_]US/i.test(v.lang) && v.localService) || vs.find((v) => /en[-_]US/i.test(v.lang)) || vs[0] || null;
}
if (synth) { pickVoice(); synth.addEventListener && synth.addEventListener('voiceschanged', pickVoice); }
function say(text) {
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (voice) u.voice = voice;
  u.rate = 0.75;
  u.pitch = 1.1;
  synth.speak(u);
}
let actx = null;
function tone(notes) { // [frekans, süre(sn)] dizisi
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    let t = actx.currentTime;
    for (const [f, d] of notes) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d);
      t += d * 0.8;
    }
  } catch {}
}
const yay = () => tone([[523, 0.14], [659, 0.14], [784, 0.28]]);
const oops = () => tone([[220, 0.22]]);

// ---------- görünüm ----------
function picture(it) {
  if (it.color) return h('div', { class: 'dot', style: 'background:' + it.color });
  if (it.num) return [h('div', { class: 'num' }, it.num), h('div', { class: 'pips' }, Array.from({ length: it.num }, () => h('i')))];
  return h('div', { class: 'pic' }, it.pic);
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const homeBtn = () => h('button', { class: 'round', 'aria-label': 'Ana sayfa', onclick: showHome }, '🏠');
let timer = null;
const later = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };

function showHome() {
  clearTimeout(timer);
  if (synth) synth.cancel();
  mount(
    h('div', { class: 'bar' }, h('div', { class: 'stars' }, '🌈 English 🌈')),
    synth ? null : h('div', { class: 'note' }, 'Bu tarayıcı sesli okumayı desteklemiyor. Chrome ya da Safari ile açın.'),
    h('div', { class: 'grid' }, [...lessons.map(parseLesson).filter(Boolean), ...TOPICS].map((t) => h('button', { class: 'card' + (t.lesson ? ' lesson' : ''), 'data-topic': t.name, onclick: () => { if (!t.lesson) say(t.name); showExplore(t); } },
      h('div', { class: 'pic' }, t.icon), h('div', { class: 'word' }, t.name)))),
    h('div', { class: 'parent' }, 'Veliye not: cihazın sesi açık olmalı. Resme dokununca İngilizcesi okunur; ▶️ ile dinle-bul oyunu başlar.',
      h('div', { class: 'ptools' },
        h('label', { class: 'plink' }, 'Ders dosyası yükle',
          h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => loadLesson(e.target.files[0]) })),
        lessons.length ? h('button', { class: 'plink', onclick: removeLesson }, 'Ders sil') : null)));
}

function loadLesson(file) {
  if (!file) return;
  file.text().then((text) => {
    let raw = null;
    try { raw = JSON.parse(text); } catch {}
    const ok = parseLesson(raw);
    if (!ok) return alert('Bu dosya bir çocuk dersi dosyası değil.');
    lessons = lessons.filter((l) => l.title !== raw.title); // aynı adlı ders yenisiyle değişir
    lessons.unshift(raw);
    lessons = lessons.slice(0, 30);
    saveLessons();
    showHome();
  });
}
function removeLesson() {
  const list = lessons.map((l, i) => `${i + 1}) ${l.title}`).join('\n');
  const n = Number(prompt('Silinecek dersin numarasını yazın:\n' + list));
  if (!Number.isInteger(n) || n < 1 || n > lessons.length) return;
  lessons.splice(n - 1, 1);
  saveLessons();
  showHome();
}

// Serbest keşif: resme dokun, İngilizcesini dinle.
function showExplore(topic) {
  clearTimeout(timer);
  mount(
    h('div', { class: 'bar' }, homeBtn(), h('div', { class: 'stars' }, topic.icon)),
    h('div', { class: 'grid wide' }, topic.items.map((it) => {
      const card = h('button', { class: 'card', 'data-word': it.word, onclick: () => {
        say(it.word);
        card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop');
      } }, picture(it));
      return card;
    })),
    h('button', { class: 'big', 'aria-label': 'Oyunu başlat', onclick: () => startGame(topic) }, '▶️'));
  window.scrollTo(0, 0);
}

// Dinle ve dokun: söylenen kelimenin resmini bul.
function startGame(topic) {
  // Ders dosyasında sorular verilen sırayla (bilinçli tekrarlarla), hazır konularda rastgele gelir.
  const targets = topic.questions
    ? topic.questions.map((w) => topic.items.find((i) => i.word === w))
    : shuffle(topic.items).slice(0, ROUNDS);
  let round = 0;
  const next = () => {
    if (round >= targets.length) return showParty(topic, targets.length);
    const target = targets[round];
    const count = Math.min(topic.items.length, round < 4 ? 3 : 4); // ilk turlar 3 seçenek, sonra 4
    const choices = shuffle([target, ...shuffle(topic.items.filter((i) => i !== target)).slice(0, count - 1)]);
    let done = false;
    const listen = h('button', { class: 'listen', 'aria-label': 'Tekrar dinle', onclick: () => speakTarget() }, '🔊');
    const speakTarget = () => { say(target.word); listen.classList.remove('talk'); void listen.offsetWidth; listen.classList.add('talk'); };
    mount(
      h('div', { class: 'bar' }, homeBtn(),
        h('div', { class: 'stars' }, targets.map((_, i) => h('span', { class: i < round ? '' : 'off' }, '⭐')))),
      listen,
      h('div', { class: 'grid' }, choices.map((it) => {
        const card = h('button', { class: 'card', 'data-word': it.word, onclick: () => {
          if (done || card.classList.contains('bad')) return;
          if (it === target) {
            done = true; round++;
            card.classList.add('good'); yay();
            later(() => say('Yes! ' + target.word), 350);
            later(next, 2100);
          } else {
            card.classList.add('bad'); oops();
            later(speakTarget, 500);
          }
        } }, picture(it));
        return card;
      })));
    window.scrollTo(0, 0);
    later(speakTarget, 500);
  };
  next();
}

function showParty(topic, total) {
  yay();
  later(() => say('Great job!'), 500);
  mount(h('div', { class: 'center' },
    h('div', { class: 'party' }, '🎉'),
    h('div', { class: 'stars' }, '⭐'.repeat(total)),
    h('div', { class: 'row' },
      h('button', { class: 'round', 'aria-label': 'Tekrar oyna', onclick: () => startGame(topic) }, '🔁'),
      homeBtn())));
}

showHome();
