// ---------- yarışma deposu (tarayıcıda, IndexedDB) ----------
const store = {
  db: null,
  open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('sinifYarisi', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('quizzes', { keyPath: 'id' });
      req.onsuccess = () => { this.db = req.result; resolve(); };
      req.onerror = () => reject(req.error);
    });
  },
  run(mode, fn) {
    return new Promise((resolve, reject) => {
      const req = fn(this.db.transaction('quizzes', mode).objectStore('quizzes'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  all() { return this.run('readonly', (s) => s.getAll()); },
  put(quiz) { return this.run('readwrite', (s) => s.put(quiz)); },
  remove(id) { return this.run('readwrite', (s) => s.delete(id)); },
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- soket / oturum ----------
const socket = io();
const SKEY = 'sinifYarisiSunum';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(SKEY) || 'null'); } catch {}
let inGame = false;
let viewKey = null; // ekranda hangi aşamanın kurulu olduğunu izler
let refs = {};

function leaveGame() {
  session = null;
  inGame = false;
  viewKey = null;
  lastState = null;
  clearTimeout(autoTimer);
  clearInterval(autoTick);
  sessionStorage.removeItem(SKEY);
  stopTimer();
  enter();
}

// ---------- öğretmen şifresi ----------
const PKEY = 'sinifYarisiSifre';
let password = localStorage.getItem(PKEY) || '';
let entered = false;

function enter() {
  socket.emit('host:check', { password }, (res) => {
    entered = true;
    if (res.ok) showLibrary();
    else showLogin(password ? 'Kayıtlı şifre geçersiz, yeniden girin.' : '');
  });
}

function showLogin(message) {
  const err = h('div', { class: 'error' }, message || '');
  const input = h('input', { type: 'password', placeholder: 'Öğretmen şifresi', autocomplete: 'current-password' });
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Giriş');
  mount(h('div', { class: 'center' }, h('h1', {}, 'Sınıf Yarışı – Öğretmen'),
    h('form', { class: 'join', onsubmit: (e) => {
      e.preventDefault();
      btn.disabled = true;
      socket.emit('host:check', { password: input.value }, (res) => {
        btn.disabled = false;
        if (!res.ok) { err.textContent = 'Şifre yanlış.'; input.select(); return; }
        password = input.value;
        localStorage.setItem(PKEY, password);
        showLibrary();
      });
    } }, input, btn, err)));
  input.focus();
}

socket.on('connect', () => {
  if (session) return socket.emit('host:resume', session, (res) => { if (!res.ok) leaveGame(); });
  if (!entered) enter();
});
socket.on('state', (s) => { inGame = true; renderGame(s); });

function startGame(quiz) {
  socket.emit('host:create', { quiz, password }, (res) => {
    if (res.auth) return showLogin('Şifre geçersiz, yeniden girin.');
    if (!res.ok) return alert(res.error);
    session = { pin: res.pin, hostToken: res.hostToken };
    sessionStorage.setItem(SKEY, JSON.stringify(session));
  });
}
function next() {
  socket.emit('host:next', null, (res) => { if (!res.ok) alert(res.error); });
}
function endGame() {
  if (!confirm('Oyun sonlandırılsın mı?')) return;
  socket.emit('host:end');
  leaveGame();
}

// ---------- kitaplık ----------
function topbar(...right) {
  return h('div', { class: 'topbar' }, h('span', { class: 'brand' }, 'Sınıf Yarışı'), h('span', { class: 'spacer' }), right);
}

async function showLibrary() {
  await ready;
  const quizzes = (await store.all()).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: async () => {
    try {
      const data = JSON.parse(await fileInput.files[0].text());
      if (data && data.type === 'cocuk-ders') return alert('Bu bir çocuk dersi dosyası. Öğretmen sayfasına değil, /cocuk sayfasının altındaki "Ders dosyası yükle" bağlantısından yüklenir.');
      if (!data || !Array.isArray(data.questions) || !data.questions.length || data.questions.some((q) => !q || typeof q !== 'object' || !q.text)) throw new Error();
      await store.put({ ...data, id: newId(), updated: Date.now() });
      showLibrary();
    } catch { alert('Dosya okunamadı: geçerli bir yarışma dosyası değil.'); }
  } });
  mount(topbar(),
    h('div', { class: 'page' },
      h('div', { class: 'row' },
        h('h1', {}, 'Yarışmalarım'), h('span', { class: 'spacer' }),
        h('button', { onclick: () => fileInput.click() }, 'İçe aktar'), fileInput,
        h('button', { class: 'primary', onclick: () => showEditor({ id: newId(), title: '', questions: [blankQuestion()] }) }, 'Yeni yarışma')),
      quizzes.length ? null : h('div', { class: 'card muted' }, 'Henüz yarışma yok. "Yeni yarışma" ile ilk yarışmanızı oluşturun.'),
      quizzes.map((q) => h('div', { class: 'card quiz-item' },
        h('div', {}, h('div', { class: 't' }, q.title || 'Adsız yarışma'), h('div', { class: 'muted' }, q.questions.length + ' soru')),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary small', onclick: () => startGame(q) }, 'Başlat'),
        h('button', { class: 'small', onclick: () => showEditor(structuredClone(q)) }, 'Düzenle'),
        h('button', { class: 'small', onclick: () => exportQuiz(q) }, 'Dışa aktar'),
        h('button', { class: 'danger small', onclick: async () => {
          if (confirm(`"${q.title || 'Adsız yarışma'}" silinsin mi?`)) { await store.remove(q.id); showLibrary(); }
        } }, 'Sil'))),
      h('div', { class: 'muted' }, 'Yarışmalar bu tarayıcıda saklanır. Başka bilgisayarda kullanmak veya yedeklemek için "Dışa aktar" ile dosya olarak indirin.')));
}

function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
}
const safeName = (s) => (s || 'yarisma').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'yarisma';
function exportQuiz(q) {
  const { id, updated, ...data } = q;
  download(safeName(q.title) + '.json', JSON.stringify(data, null, 1), 'application/json');
}

// ---------- düzenleyici ----------
function blankQuestion() {
  return { type: 'mc', text: '', time: 20, options: ['', '', '', ''], correct: 0, answers: [''], tolerance: 0, image: '' };
}

const BULK_EXAMPLE = `Türkiye'nin başkenti neresidir?
A) İstanbul
*B) Ankara
C) İzmir
D) Bursa

Su deniz seviyesinde 100 °C'de kaynar.
Cevap: Doğru

Pi sayısı yaklaşık kaçtır?
Cevap: 3,14
Süre: 30`;
const TIME_CHOICES = [10, 20, 30, 45, 60, 90, 120, 180];

// Düz metni sorulara çevirir; bloklar boş satırla ayrılır.
function parseBulk(text) {
  const lower = (v) => v.trim().toLocaleLowerCase('tr');
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
  const questions = [];
  const errors = [];
  blocks.forEach((lines, bi) => {
    const fail = (msg) => errors.push(`${bi + 1}. soru: ${msg}`);
    const q = blankQuestion();
    const textLines = [];
    const opts = [];
    let correct = -1;
    let cevap = null;
    for (const line of lines) {
      let m;
      if (textLines.length && (m = /^(\*)?\s*([A-Da-d])\s*[).]\s*(.+)$/.exec(line))) {
        if (m[1]) correct = opts.length;
        opts.push(m[3].trim());
      } else if ((m = /^cevap\s*[:=]\s*(.+)$/i.exec(line))) cevap = m[1].trim();
      else if ((m = /^s[üu]re\s*[:=]\s*(\d+)/i.exec(line))) {
        const t = Number(m[1]);
        q.time = TIME_CHOICES.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
      } else if (!opts.length && cevap === null) textLines.push(line);
      else return fail(`anlaşılamayan satır: "${line}"`);
    }
    q.text = textLines.join(' ').replace(/^(?:soru\s*)?\d+\s*[).:\-]\s+/i, '').slice(0, 500);
    if (!q.text) return fail('soru metni yok.');
    if (opts.length > 4) return fail('en fazla 4 şık olabilir.');
    if (opts.length === 1) return fail('en az iki şık gerekli.');
    if (opts.length) {
      if (correct < 0 && cevap && /^[A-Da-d]$/.test(cevap)) correct = cevap.toUpperCase().charCodeAt(0) - 65;
      if (correct < 0 || correct >= opts.length) return fail('doğru şık belirtilmemiş (başına * koyun ya da "Cevap: B" yazın).');
      q.type = 'mc';
      q.options = [...opts, '', '', '', ''].slice(0, 4);
      q.correct = correct;
    } else {
      if (!cevap) return fail('şık ya da "Cevap:" satırı yok.');
      const c = lower(cevap);
      if (c === 'doğru' || c === 'dogru') { q.type = 'tf'; q.correct = 0; }
      else if (c === 'yanlış' || c === 'yanlis') { q.type = 'tf'; q.correct = 1; }
      else {
        q.type = 'short';
        q.answers = cevap.split(';').map((a) => a.trim()).filter(Boolean);
        if (!q.answers.length) return fail('cevap boş.');
      }
    }
    questions.push(q);
  });
  return { questions, errors };
}

function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error('Görsel okunamadı'));
    img.src = URL.createObjectURL(file);
  });
}

function showEditor(draft) {
  const draw = () => {
    const y = window.scrollY;
    mount(topbar(h('button', { class: 'small', onclick: () => { if (confirm('Kaydedilmemiş değişiklikler kaybolacak. Çıkılsın mı?')) showLibrary(); } }, 'Vazgeç')),
      h('div', { class: 'page' },
        h('div', {}, h('label', {}, 'Yarışma adı'),
          h('input', { type: 'text', maxlength: 100, value: draft.title, placeholder: 'Örn. 3. Hafta – Tekrar', oninput: (e) => { draft.title = e.target.value; } })),
        draft.questions.map(questionCard),
        h('div', { class: 'row' },
          h('button', { style: 'flex:1', onclick: () => { draft.questions.push(blankQuestion()); draw(); setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 0); } }, '+ Soru ekle'),
          h('button', { style: 'flex:1', onclick: bulkDialog }, 'Toplu ekle (metinden)')),
        h('div', { class: 'savebar' }, h('button', { class: 'primary', onclick: save }, 'Kaydet'))));
    window.scrollTo(0, y);
  };

  const bulkDialog = () => {
    const area = h('textarea', { rows: 14, style: 'font-family:monospace', placeholder: BULK_EXAMPLE });
    const err = h('div', { class: 'error', style: 'white-space:pre-line' });
    const dlg = h('dialog', { style: 'width:min(720px,94vw);border:0;border-radius:16px;background:#1b2a4e;color:inherit;padding:1.25rem' },
      h('h3', {}, 'Toplu soru ekle'),
      h('p', { class: 'muted', style: 'font-size:.9rem' },
        'Soruları aralarında boş satır bırakarak yapıştırın. Doğru şıkkın başına * koyun ya da "Cevap: B" satırı ekleyin. ',
        'Şık yazmayıp "Cevap: Doğru" / "Cevap: Yanlış" yazarsanız doğru-yanlış, başka bir cevap yazarsanız kısa cevap sorusu olur ',
        '(birden çok kabul edilen cevap için ; kullanın). İsteğe bağlı: "Süre: 30".'),
      area, err,
      h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:.8rem' },
        h('button', { onclick: () => { area.value = BULK_EXAMPLE; } }, 'Örnek göster'),
        h('button', { onclick: () => dlg.close() }, 'Vazgeç'),
        h('button', { class: 'primary', onclick: () => {
          const { questions, errors } = parseBulk(area.value);
          if (errors.length) { err.textContent = errors.join('\n'); return; }
          if (!questions.length) { err.textContent = 'Soru bulunamadı.'; return; }
          const only = draft.questions[0];
          if (draft.questions.length === 1 && !only.text.trim() && only.options.every((o) => !o.trim())) draft.questions = [];
          draft.questions.push(...questions);
          dlg.close();
          draw();
        } }, 'Soruları ekle')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  };

  const questionCard = (q, i) => {
    const move = (d) => {
      const j = i + d;
      if (j < 0 || j >= draft.questions.length) return;
      [draft.questions[i], draft.questions[j]] = [draft.questions[j], draft.questions[i]];
      draw();
    };
    const file = h('input', { type: 'file', accept: 'image/*', style: 'display:none', onchange: async () => {
      try { q.image = await resizeImage(file.files[0]); draw(); } catch (e) { alert(e.message); }
    } });
    let body;
    if (q.type === 'mc') {
      body = h('div', {}, h('label', {}, 'Şıklar (doğru olanı işaretleyin; boş bırakılan şık kullanılmaz)'),
        q.options.map((o, k) => h('div', { class: 'optrow' },
          h('input', { type: 'radio', name: 'c' + i, checked: q.correct === k, onchange: () => { q.correct = k; } }),
          h('span', { class: 'letter opt-' + k }, LETTERS[k]),
          h('input', { type: 'text', maxlength: 200, value: o, oninput: (e) => { q.options[k] = e.target.value; } }))));
    } else if (q.type === 'tf') {
      body = h('div', {}, h('label', {}, 'Doğru cevap'),
        ['Doğru', 'Yanlış'].map((t, k) => h('label', { class: 'optrow', style: 'color:inherit;font-size:1rem' },
          h('input', { type: 'radio', name: 'c' + i, checked: q.correct === k, onchange: () => { q.correct = k; } }), t)));
    } else {
      body = h('div', { class: 'grid' },
        h('div', {}, h('label', {}, 'Kabul edilen cevaplar (her satıra bir tane)'),
          h('textarea', { rows: 3, value: q.answers.join('\n'), oninput: (e) => { q.answers = e.target.value.split('\n'); } })),
        h('div', {}, h('label', {}, 'Sayısal cevapta tolerans (±)'),
          h('input', { type: 'number', min: 0, step: 'any', value: q.tolerance, oninput: (e) => { q.tolerance = Number(e.target.value) || 0; } }),
          h('div', { class: 'muted', style: 'font-size:.85rem;margin-top:.4rem' }, 'Büyük/küçük harf ayrımı yapılmaz. Sayılarda virgül ve nokta aynı kabul edilir.')));
    }
    return h('div', { class: 'card qcard' },
      h('div', { class: 'row' }, h('h3', {}, 'Soru ' + (i + 1)), h('span', { class: 'spacer' }),
        h('button', { class: 'small', disabled: i === 0, onclick: () => move(-1) }, '↑'),
        h('button', { class: 'small', disabled: i === draft.questions.length - 1, onclick: () => move(1) }, '↓'),
        h('button', { class: 'danger small', disabled: draft.questions.length === 1, onclick: () => { draft.questions.splice(i, 1); draw(); } }, 'Sil')),
      h('div', { class: 'grid' },
        h('div', {}, h('label', {}, 'Soru türü'),
          h('select', { value: q.type, onchange: (e) => { q.type = e.target.value; if (q.type === 'tf' && q.correct > 1) q.correct = 0; draw(); } },
            h('option', { value: 'mc' }, 'Çoktan seçmeli'),
            h('option', { value: 'tf' }, 'Doğru / Yanlış'),
            h('option', { value: 'short' }, 'Sayısal / kısa cevap'))),
        h('div', {}, h('label', {}, 'Süre'),
          h('select', { value: String(q.time), onchange: (e) => { q.time = Number(e.target.value); } },
            [10, 20, 30, 45, 60, 90, 120, 180].map((t) => h('option', { value: String(t) }, t + ' saniye'))))),
      h('div', {}, h('label', {}, 'Soru metni'),
        h('textarea', { maxlength: 500, value: q.text, oninput: (e) => { q.text = e.target.value; } })),
      h('div', { class: 'row' },
        q.image ? h('img', { class: 'preview', src: q.image, alt: '' }) : null,
        h('button', { class: 'small', onclick: () => file.click() }, q.image ? 'Görseli değiştir' : 'Görsel ekle'), file,
        q.image ? h('button', { class: 'danger small', onclick: () => { q.image = ''; draw(); } }, 'Görseli kaldır') : null),
      body);
  };

  const save = async () => {
    const questions = [];
    for (const [i, q] of draft.questions.entries()) {
      const n = `Soru ${i + 1}: `;
      const out = { type: q.type, text: q.text.trim(), time: q.time, image: q.image || '' };
      if (!out.text) return alert(n + 'soru metni boş.');
      if (q.type === 'mc') {
        const kept = q.options.map((o, k) => ({ o: o.trim(), k })).filter((x) => x.o);
        if (kept.length < 2) return alert(n + 'en az iki şık yazmalısınız.');
        out.correct = kept.findIndex((x) => x.k === q.correct);
        if (out.correct < 0) return alert(n + 'doğru olarak işaretlenen şık boş.');
        out.options = kept.map((x) => x.o);
      } else if (q.type === 'tf') {
        out.correct = q.correct;
      } else {
        out.answers = q.answers.map((a) => a.trim()).filter(Boolean);
        if (!out.answers.length) return alert(n + 'en az bir kabul edilen cevap yazmalısınız.');
        out.tolerance = q.tolerance || 0;
      }
      questions.push(out);
    }
    await store.put({ id: draft.id, title: draft.title.trim() || 'Adsız yarışma', questions, updated: Date.now() });
    showLibrary();
  };

  // Kayıtlı sorularda eksik alanları düzenleyici için tamamla
  draft.questions = draft.questions.map((q) => {
    const b = { ...blankQuestion(), ...q };
    if (b.type === 'mc') b.options = [...b.options, '', '', '', ''].slice(0, 4);
    else b.options = ['', '', '', ''];
    if (!b.answers || !b.answers.length) b.answers = [''];
    return b;
  });
  draw();
}

// ---------- oyun ekranları ----------
// ---------- oyun ayarları: otomatik geçiş ve soru süresi ----------
const AKEY = 'sinifYarisiOtomatik';
let auto = { on: false, delay: 5 };
try { auto = { ...auto, ...JSON.parse(localStorage.getItem(AKEY) || '{}') }; } catch {}
let autoTimer = null;
let autoTick = null;
let lastState = null;

// Cevap ve sıralama ekranlarında, otomatik geçiş açıksa süre dolunca kendiliğinden ilerler.
function scheduleAuto() {
  clearTimeout(autoTimer);
  clearInterval(autoTick);
  const s = lastState;
  const label = refs.autoLabel;
  if (label) label.textContent = '';
  if (!auto.on || !s || (s.phase !== 'reveal' && s.phase !== 'leaderboard')) return;
  const until = Date.now() + auto.delay * 1000;
  const show = () => { if (refs.autoLabel) refs.autoLabel.textContent = `Otomatik geçiş: ${Math.max(0, Math.ceil((until - Date.now()) / 1000))} sn`; };
  show();
  autoTick = setInterval(show, 250);
  autoTimer = setTimeout(() => { clearInterval(autoTick); next(); }, auto.delay * 1000);
}

function gameBar(s) {
  const saveAuto = () => { localStorage.setItem(AKEY, JSON.stringify(auto)); scheduleAuto(); };
  const opt = (v, t) => h('option', { value: String(v) }, t);
  return topbar(
    h('label', { class: 'ctl', title: 'Cevap ve sıralama ekranları kendiliğinden geçer' },
      h('input', { type: 'checkbox', checked: auto.on, onchange: (e) => { auto.on = e.target.checked; saveAuto(); } }), 'Otomatik geçiş'),
    h('label', { class: 'ctl', title: 'Otomatik geçişte her ekranın bekleme süresi' }, 'Bekleme',
      h('select', { value: String(auto.delay), onchange: (e) => { auto.delay = Number(e.target.value); saveAuto(); } },
        [3, 5, 8, 10, 15, 20, 30].map((v) => opt(v, v + ' sn')))),
    h('label', { class: 'ctl', title: 'Bir sonraki sorudan itibaren geçerli olur' }, 'Soru süresi',
      h('select', { value: String(s.timeOverride || 0), onchange: (e) => socket.emit('host:settings', { timeOverride: Number(e.target.value) }) },
        opt(0, 'Sorudaki'), [10, 15, 20, 30, 45, 60, 90].map((v) => opt(v, v + ' sn')))),
    h('label', { class: 'ctl', title: 'Kapalıyken sıralama ekranı atlanır ve öğrenciler sıralarını görmez' },
      h('input', { type: 'checkbox', checked: s.showRank, onchange: (e) => socket.emit('host:settings', { showRank: e.target.checked }) }), 'Sıralamayı göster'),
    h('span', { class: 'muted' }, s.phase === 'lobby' ? '' : `Kod: ${s.pin} · ${s.playerCount} öğrenci`),
    h('button', { class: 'danger small', onclick: endGame }, 'Oyunu bitir'));
}

function renderGame(s) {
  const key = s.phase + ':' + (s.index ?? '');
  const fresh = key !== viewKey;
  viewKey = key;
  lastState = s;
  renderGameView(s, fresh);
  if (fresh) scheduleAuto();
}

function renderGameView(s, fresh) {
  if (s.phase !== 'question') stopTimer();

  if (s.phase === 'lobby') {
    if (fresh) {
      const joinUrl = location.origin + '/?pin=' + s.pin;
      refs = { chips: h('div', { class: 'chips' }), count: h('span', { class: 'info' }), start: h('button', { class: 'primary', onclick: next }, 'Başlat') };
      mount(gameBar(s), h('div', { class: 'stage' },
        h('div', { class: 'lobby-top' },
          h('img', { src: '/qr?text=' + encodeURIComponent(joinUrl), alt: 'Katılım için QR kod' }),
          h('div', {},
            h('div', { class: 'muted' }, 'Katılmak için'), h('div', { class: 'url' }, location.host),
            h('div', { class: 'muted', style: 'margin-top:1rem' }, 'Oyun kodu'), h('div', { class: 'pin' }, s.pin))),
        h('h2', { style: 'text-align:center' }, s.title, h('span', { class: 'muted' }, ` · ${s.questionCount} soru`)),
        refs.chips, h('span', { class: 'spacer' }),
        h('div', { class: 'footer' }, refs.count, h('span', { class: 'spacer' }), refs.start)));
    }
    refs.count.textContent = s.players.length ? `${s.players.length} öğrenci katıldı` : 'Öğrenciler bekleniyor…';
    refs.start.disabled = !s.players.length;
    refs.chips.replaceChildren(...s.players.map((p) => h('span', {
      class: 'chip' + (p.connected ? '' : ' off'), title: 'Oyundan çıkarmak için tıklayın',
      onclick: () => { if (confirm(`${p.name} oyundan çıkarılsın mı?`)) socket.emit('host:kick', { playerId: p.id }); },
    }, p.name)));
    return;
  }

  if (s.phase === 'question' || s.phase === 'reveal') {
    const reveal = s.phase === 'reveal';
    const nextLabel = () => (!reveal ? 'Süreyi bitir' : s.isLast ? 'Sonuçları göster' : s.showRank ? 'Sıralama' : 'Sonraki soru');
    if (!fresh) { // yalnızca cevap sayacı ya da ayar değişti
      refs.count.textContent = `${s.answerCount} / ${s.playerCount} cevap`;
      refs.next.textContent = nextLabel();
      return;
    }
    refs = { next: h('button', { class: reveal ? 'primary' : '', onclick: next }, nextLabel()), count: h('span', { class: 'info' }, `${s.answerCount} / ${s.playerCount} cevap`), clock: h('div', { class: 'clock' }), autoLabel: h('span', { class: 'muted' }) };
    let answers;
    if (s.type === 'short') {
      answers = reveal
        ? h('div', { class: 'shortbox' },
            h('div', {}, `${s.correctCount} öğrenci doğru cevapladı`),
            s.wrongAnswers.length ? h('div', { class: 'muted', style: 'margin-top:.6rem;font-size:1.1rem' },
              'Sık verilen yanlış cevaplar: ' + s.wrongAnswers.map((w) => `${w.text} (${w.count})`).join(', ')) : null)
        : h('div', { class: 'shortbox muted' }, 'Cevabınızı telefonunuza yazın');
    } else {
      answers = h('div', { class: 'options' }, s.options.map((o, i) =>
        h('div', { class: `option opt-${i}` + (reveal ? (i === s.correct ? ' right' : ' dim') : '') },
          h('span', { class: 'letter' }, LETTERS[i]), o,
          reveal ? h('span', { class: 'count' }, (i === s.correct ? '✓ ' : '') + s.distribution[i]) : null)));
    }
    mount(gameBar(s), h('div', { class: 'stage fit' },
      h('div', { class: 'muted' }, `Soru ${s.index + 1} / ${s.total}`),
      h('div', { class: 'qhead' }, h('div', { class: 'qtext' }, s.text), reveal ? null : refs.clock),
      reveal ? h('div', { class: 'answerbar' }, 'Doğru cevap: ',
        h('b', {}, (s.type === 'short' ? '' : LETTERS[s.correct] + ') ') + s.correctText)) : null,
      s.imageUrl ? h('div', { class: 'qimg' }, h('img', { src: s.imageUrl, alt: '' })) : h('span', { class: 'spacer' }),
      answers,
      h('div', { class: 'footer' }, refs.count, h('span', { class: 'spacer' }), refs.autoLabel, refs.next)));
    if (!reveal) runTimer(s.remainingMs, s.timeLimit, (sec) => { refs.clock.textContent = sec; });
    return;
  }

  if (s.phase === 'leaderboard') {
    refs = { autoLabel: h('span', { class: 'muted' }) };
    return mount(gameBar(s), h('div', { class: 'stage' },
      h('h1', { style: 'text-align:center' }, 'Sıralama'),
      s.showRank ? h('div', { class: 'board' }, s.top.map((p, i) => h('div', { class: 'line' },
        h('span', { class: 'rank' }, i + 1), p.name,
        h('span', { class: 'score' }, p.score, p.gained ? h('span', { class: 'gain' }, ` +${p.gained}`) : null))))
        : h('div', { class: 'center muted' }, 'Sıralama gizli'),
      h('span', { class: 'spacer' }),
      h('div', { class: 'footer' }, h('span', { class: 'info muted' }, `${s.index + 1} / ${s.total} soru tamamlandı`), h('span', { class: 'spacer' }), refs.autoLabel,
        h('button', { class: 'primary', onclick: next }, 'Sonraki soru'))));
  }

  if (s.phase === 'final') {
    const csv = () => {
      const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const rows = [['Sıra', 'Ad', 'Toplam puan', 'Doğru sayısı', ...s.questions.map((_, i) => 'S' + (i + 1))],
        ...s.ranking.map((p, i) => [i + 1, p.name, p.score, p.correctCount, ...p.points])];
      download(safeName(s.title) + '-sonuclar.csv', '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n'), 'text/csv');
    };
    const setRank = (v) => socket.emit('host:settings', { showRank: v });
    // Kürsü: ortada 1., solda 2., sağda 3.
    const step = (i) => s.ranking[i] && h('div', { class: 'step p' + (i + 1) },
      h('div', { class: 'pname' }, s.ranking[i].name),
      h('div', { class: 'pscore' }, s.ranking[i].score + ' puan'),
      h('div', { class: 'block' }, i + 1));
    const body = s.showRank
      ? [h('div', { class: 'podium' }, step(1), step(0), step(2)),
         h('div', { class: 'board plain' }, s.ranking.slice(3).map((p, i) => h('div', { class: 'line' },
           h('span', { class: 'rank' }, i + 4), p.name,
           h('span', { class: 'score' }, p.score, h('span', { class: 'gain' }, ` · ${p.correctCount}/${s.questions.length} doğru`)))))]
      : [h('div', { class: 'center' }, h('div', { class: 'big' }, 'Yarışma bitti'),
           h('div', { class: 'muted' }, 'Sıralama gizli'),
           h('button', { class: 'primary', onclick: () => setRank(true) }, 'Kürsüyü ve sıralamayı göster'))];
    return mount(topbar(), h('div', { class: 'stage' },
      h('h1', { style: 'text-align:center' }, 'Sonuçlar – ' + s.title),
      body,
      h('span', { class: 'spacer' }),
      h('div', { class: 'footer' }, h('span', { class: 'spacer' }),
        s.showRank ? h('button', { onclick: () => setRank(false) }, 'Sıralamayı gizle') : null,
        h('button', { onclick: csv }, 'Sonuçları indir (Excel/CSV)'),
        h('button', { class: 'primary', onclick: () => { socket.emit('host:end'); leaveGame(); } }, 'Kapat'))));
  }
}

const ready = store.open();
ready.catch(() => {
  mount(h('div', { class: 'center' }, 'Tarayıcı depolaması açılamadı. Gizli sekme kullanıyorsanız normal sekmede deneyin.'));
});
