const express = require('express');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 30 * 1024 * 1024 });

const games = new Map(); // pin -> game
const GAME_TTL_MS = 6 * 60 * 60 * 1000;
const HOST_PASSWORD = process.env.HOST_PASSWORD || '';
const IMAGE_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 1500);
  if (!text) return res.status(400).end();
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1 });
    res.type('image/svg+xml').send(svg);
  } catch {
    res.status(400).end();
  }
});

app.get('/img/:pin/:index', (req, res) => {
  const game = games.get(req.params.pin);
  const index = Number(req.params.index);
  if (!game || game.phase === 'lobby' || !Number.isInteger(index) || index < 0 || index > game.qIndex) {
    return res.status(404).end();
  }
  const m = IMAGE_RE.exec(game.quiz.questions[index].image || '');
  if (!m) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600');
  res.type(m[1]).send(Buffer.from(m[2], 'base64'));
});

// ---------- yardımcılar ----------

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function sanitizeQuiz(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.questions)) return null;
  if (raw.questions.length < 1 || raw.questions.length > 100) return null;
  const questions = [];
  for (const q of raw.questions) {
    if (!q || typeof q !== 'object') return null;
    const out = { text: str(q.text, 500), time: Math.min(300, Math.max(5, Number(q.time) || 20)) };
    if (!out.text) return null;
    if (typeof q.image === 'string' && q.image) {
      if (q.image.length > 2_000_000 || !IMAGE_RE.test(q.image)) return null;
      out.image = q.image;
    }
    if (q.type === 'mc' || q.type === 'tf') {
      out.type = q.type;
      out.options = q.type === 'tf' ? ['Doğru', 'Yanlış'] : (Array.isArray(q.options) ? q.options.map((o) => str(o, 200)) : []);
      if (out.options.length < 2 || out.options.length > 4 || out.options.some((o) => !o)) return null;
      out.correct = Number(q.correct);
      if (!Number.isInteger(out.correct) || out.correct < 0 || out.correct >= out.options.length) return null;
    } else if (q.type === 'short') {
      out.type = 'short';
      out.answers = Array.isArray(q.answers) ? q.answers.map((a) => str(a, 100)).filter(Boolean).slice(0, 10) : [];
      if (!out.answers.length) return null;
      out.tolerance = Math.max(0, Number(q.tolerance) || 0);
    } else return null;
    questions.push(out);
  }
  return { title: str(raw.title, 100) || 'Yarışma', questions };
}

const normalize = (s) => String(s).trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
function toNumber(s) {
  const t = String(s).trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return Number(t);
}
function isCorrect(q, answer) {
  if (q.type !== 'short') return answer === q.correct;
  const given = normalize(answer);
  const givenNum = toNumber(answer);
  return q.answers.some((a) => {
    const n = toNumber(a);
    if (n !== null && givenNum !== null) return Math.abs(n - givenNum) <= q.tolerance + 1e-9;
    return normalize(a) === given;
  });
}

function passwordOk(given) {
  if (!HOST_PASSWORD) return true;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(HOST_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

function newPin() {
  let pin;
  do pin = String(crypto.randomInt(100000, 1000000));
  while (games.has(pin));
  return pin;
}
const token = () => crypto.randomBytes(16).toString('hex');

function ranking(game) {
  return [...game.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'tr'));
}
const currentQ = (game) => game.quiz.questions[game.qIndex];

function publicQuestion(game) {
  const q = currentQ(game);
  return {
    index: game.qIndex,
    total: game.quiz.questions.length,
    text: q.text,
    type: q.type,
    options: q.options || null,
    imageUrl: q.image ? `/img/${game.pin}/${game.qIndex}` : null,
    timeLimit: game.qTime,
    remainingMs: Math.max(0, game.qEndsAt - Date.now()),
  };
}

function correctText(q) {
  return q.type === 'short' ? q.answers[0] : q.options[q.correct];
}

function hostState(game) {
  const s = { role: 'host', phase: game.phase, pin: game.pin, title: game.quiz.title, playerCount: game.players.size, timeOverride: game.timeOverride, showRank: game.showRank };
  if (game.phase === 'lobby') {
    s.players = [...game.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected }));
    s.questionCount = game.quiz.questions.length;
  } else if (game.phase === 'question') {
    Object.assign(s, publicQuestion(game), { answerCount: game.current.size });
  } else if (game.phase === 'reveal') {
    const q = currentQ(game);
    Object.assign(s, publicQuestion(game), { answerCount: game.current.size, correctText: correctText(q) });
    s.isLast = game.qIndex === game.quiz.questions.length - 1;
    if (q.type === 'short') {
      let right = 0;
      const wrong = new Map();
      for (const a of game.current.values()) {
        if (a.correct) right++;
        else {
          const k = normalize(a.answer);
          wrong.set(k, (wrong.get(k) || 0) + 1);
        }
      }
      s.correctCount = right;
      s.wrongAnswers = [...wrong.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text, count]) => ({ text, count }));
    } else {
      s.correct = q.correct;
      s.distribution = q.options.map((_, i) => [...game.current.values()].filter((a) => a.answer === i).length);
    }
  } else if (game.phase === 'leaderboard') {
    s.index = game.qIndex;
    s.total = game.quiz.questions.length;
    s.top = ranking(game).slice(0, 5).map((p) => ({ name: p.name, score: p.score, gained: p.history[game.qIndex]?.points || 0 }));
  } else if (game.phase === 'final') {
    s.questions = game.quiz.questions.map((q) => q.text);
    s.ranking = ranking(game).map((p) => ({
      name: p.name,
      score: p.score,
      correctCount: p.history.filter((h) => h && h.correct).length,
      points: game.quiz.questions.map((_, i) => p.history[i]?.points || 0),
    }));
  }
  return s;
}

function playerState(game, player) {
  const s = { role: 'player', phase: game.phase, name: player.name, score: player.score, title: game.quiz.title };
  if (game.phase === 'question') {
    Object.assign(s, publicQuestion(game), { answered: game.current.has(player.id) });
  } else if (game.phase === 'reveal' || game.phase === 'leaderboard' || game.phase === 'final') {
    if (game.showRank) { // sıralama gizliyken öğrenciye sırası gönderilmez
      const r = ranking(game);
      s.rank = r.indexOf(player) + 1;
      s.playerCount = r.length;
    }
    if (game.phase !== 'final') {
      const h = player.history[game.qIndex];
      s.answered = !!h && h.answer !== null;
      s.correct = !!h && h.correct;
      s.points = h ? h.points : 0;
      s.correctText = correctText(currentQ(game));
    }
  }
  return s;
}

function sendHost(game) {
  if (game.hostSocketId) io.to(game.hostSocketId).emit('state', hostState(game));
}
function sendPlayer(game, player) {
  if (player.socketId) io.to(player.socketId).emit('state', playerState(game, player));
}
function sendAll(game) {
  sendHost(game);
  for (const p of game.players.values()) sendPlayer(game, p);
}

function startQuestion(game) {
  game.phase = 'question';
  game.current = new Map();
  const q = currentQ(game);
  game.qStartedAt = Date.now();
  game.qTime = game.timeOverride || q.time;
  game.qEndsAt = game.qStartedAt + game.qTime * 1000;
  clearTimeout(game.timer);
  game.timer = setTimeout(() => endQuestion(game), game.qTime * 1000 + 400);
  sendAll(game);
}

function endQuestion(game) {
  if (game.phase !== 'question') return;
  clearTimeout(game.timer);
  game.phase = 'reveal';
  for (const p of game.players.values()) {
    const a = game.current.get(p.id);
    p.history[game.qIndex] = a ? { answer: a.answer, correct: a.correct, points: a.points } : { answer: null, correct: false, points: 0 };
    if (a) p.score += a.points;
  }
  sendAll(game);
}

function maybeEndEarly(game) {
  const active = [...game.players.values()].filter((p) => p.connected);
  if (active.length && active.every((p) => game.current.has(p.id))) endQuestion(game);
}

function advance(game) {
  const last = game.qIndex === game.quiz.questions.length - 1;
  if (game.phase === 'lobby') {
    if (!game.players.size) return 'Henüz katılan öğrenci yok.';
    game.qIndex = 0;
    startQuestion(game);
  } else if (game.phase === 'question') {
    endQuestion(game);
  } else if (game.phase === 'reveal') {
    if (last) game.phase = 'final';
    else if (game.showRank) game.phase = 'leaderboard';
    else { // sıralama gizli: sıralama ekranı atlanır
      game.qIndex++;
      return startQuestion(game), null;
    }
    sendAll(game);
  } else if (game.phase === 'leaderboard') {
    game.qIndex++;
    startQuestion(game);
  }
  return null;
}

function removeGame(game) {
  clearTimeout(game.timer);
  games.delete(game.pin);
  for (const p of game.players.values()) if (p.socketId) io.to(p.socketId).emit('ended');
}

setInterval(() => {
  const now = Date.now();
  for (const g of games.values()) if (now - g.createdAt > GAME_TTL_MS) removeGame(g);
}, 10 * 60 * 1000).unref();

// ---------- soket olayları ----------

io.on('connection', (socket) => {
  const reply = (cb, data) => typeof cb === 'function' && cb(data);
  const hostGame = () => {
    const g = games.get(socket.data.pin);
    return g && socket.data.role === 'host' && g.hostSocketId === socket.id ? g : null;
  };

  // Şifre denemesi: yanlış denemeler yavaşlatılır, 10 denemeden sonra bağlantı kesilir.
  let failures = 0;
  const checkPassword = (given, done) => {
    if (passwordOk(given)) return done(true);
    failures++;
    setTimeout(() => {
      done(false);
      if (failures >= 10) socket.disconnect(true);
    }, 700);
  };

  socket.on('host:check', (data, cb) => {
    checkPassword(data && data.password, (ok) => reply(cb, { ok, required: !!HOST_PASSWORD }));
  });

  socket.on('host:create', (data, cb) => {
    if (!passwordOk(data && data.password)) {
      return checkPassword(null, () => reply(cb, { ok: false, auth: true, error: 'Şifre yanlış.' }));
    }
    const quiz = sanitizeQuiz(data && data.quiz);
    if (!quiz) return reply(cb, { ok: false, error: 'Yarışma geçersiz: her sorunun metni ve doğru cevabı olmalı.' });
    if (games.size >= 500) return reply(cb, { ok: false, error: 'Sunucu dolu, daha sonra deneyin.' });
    const game = {
      pin: newPin(), hostToken: token(), hostSocketId: socket.id, quiz,
      players: new Map(), phase: 'lobby', qIndex: -1, current: new Map(),
      qStartedAt: 0, qEndsAt: 0, qTime: 0, timeOverride: 0, showRank: true, timer: null, createdAt: Date.now(),
    };
    games.set(game.pin, game);
    socket.data = { role: 'host', pin: game.pin };
    reply(cb, { ok: true, pin: game.pin, hostToken: game.hostToken });
    sendHost(game);
  });

  socket.on('host:resume', (data, cb) => {
    const game = games.get(String(data && data.pin));
    if (!game || game.hostToken !== (data && data.hostToken)) return reply(cb, { ok: false });
    game.hostSocketId = socket.id;
    socket.data = { role: 'host', pin: game.pin };
    reply(cb, { ok: true });
    sendHost(game);
  });

  socket.on('host:next', (_, cb) => {
    const game = hostGame();
    if (!game) return reply(cb, { ok: false, error: 'Oyun bulunamadı.' });
    const error = advance(game);
    reply(cb, error ? { ok: false, error } : { ok: true });
  });

  // Oyun ayarları: tüm sorular için süre (0 = sorunun kendi süresi, sonraki sorudan itibaren) ve sıralamanın görünürlüğü.
  socket.on('host:settings', (data) => {
    const game = hostGame();
    if (!game) return;
    if (!data || typeof data !== 'object') return;
    if ('timeOverride' in data) {
      const t = Number(data.timeOverride) || 0;
      game.timeOverride = t ? Math.min(300, Math.max(5, Math.round(t))) : 0;
    }
    if ('showRank' in data) { // sıralamayı öğrencilere göster / gizle
      game.showRank = !!data.showRank;
      sendAll(game);
    }
  });

  socket.on('host:kick', (data) => {
    const game = hostGame();
    const p = game && game.players.get(data && data.playerId);
    if (!p) return;
    game.players.delete(p.id);
    game.current.delete(p.id);
    if (p.socketId) io.to(p.socketId).emit('kicked');
    if (game.phase === 'question') maybeEndEarly(game);
    sendHost(game);
  });

  socket.on('host:end', () => {
    const game = hostGame();
    if (game) removeGame(game);
  });

  socket.on('player:join', (data, cb) => {
    const game = games.get(String((data && data.pin) || '').replace(/\D/g, ''));
    if (!game) return reply(cb, { ok: false, error: 'Bu kodla bir oyun bulunamadı.' });
    if (game.phase === 'final') return reply(cb, { ok: false, error: 'Bu oyun sona erdi.' });
    const name = str(data.name, 20).replace(/\s+/g, ' ');
    if (!name) return reply(cb, { ok: false, error: 'Bir isim yazmalısın.' });
    if (game.players.size >= 300) return reply(cb, { ok: false, error: 'Oyun dolu.' });
    const key = normalize(name);
    if ([...game.players.values()].some((p) => normalize(p.name) === key)) {
      return reply(cb, { ok: false, error: 'Bu isim alınmış, başka bir isim dene.' });
    }
    const player = { id: token(), token: token(), name, socketId: socket.id, connected: true, score: 0, history: [] };
    game.players.set(player.id, player);
    socket.data = { role: 'player', pin: game.pin, playerId: player.id };
    reply(cb, { ok: true, pin: game.pin, playerId: player.id, token: player.token });
    sendPlayer(game, player);
    sendHost(game);
  });

  socket.on('player:resume', (data, cb) => {
    const game = games.get(String(data && data.pin));
    const player = game && game.players.get(data.playerId);
    if (!player || player.token !== data.token) return reply(cb, { ok: false });
    player.socketId = socket.id;
    player.connected = true;
    socket.data = { role: 'player', pin: game.pin, playerId: player.id };
    reply(cb, { ok: true });
    sendPlayer(game, player);
    if (game.phase === 'lobby') sendHost(game);
  });

  socket.on('player:answer', (data, cb) => {
    const game = games.get(socket.data.pin);
    const player = game && socket.data.role === 'player' && game.players.get(socket.data.playerId);
    if (!player || game.phase !== 'question' || game.current.has(player.id)) return reply(cb, { ok: false });
    const q = currentQ(game);
    const elapsed = Date.now() - game.qStartedAt;
    if (elapsed > game.qTime * 1000 + 400) return reply(cb, { ok: false });
    let answer = data && data.answer;
    if (q.type === 'short') {
      answer = str(answer, 100);
      if (!answer) return reply(cb, { ok: false });
    } else if (!Number.isInteger(answer) || answer < 0 || answer >= q.options.length) return reply(cb, { ok: false });
    const correct = isCorrect(q, answer);
    const speed = Math.max(0, 1 - elapsed / (game.qTime * 1000));
    game.current.set(player.id, { answer, correct, points: correct ? Math.round(500 + 500 * speed) : 0 });
    reply(cb, { ok: true });
    sendPlayer(game, player);
    sendHost(game);
    maybeEndEarly(game);
  });

  socket.on('disconnect', () => {
    const game = games.get(socket.data.pin);
    if (!game) return;
    if (socket.data.role === 'host') {
      if (game.hostSocketId === socket.id) game.hostSocketId = null;
      return;
    }
    const player = game.players.get(socket.data.playerId);
    if (player && player.socketId === socket.id) {
      player.socketId = null;
      player.connected = false;
      if (game.phase === 'lobby') sendHost(game);
      if (game.phase === 'question') maybeEndEarly(game);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Sınıf Yarışı çalışıyor: http://localhost:${PORT}  (öğretmen: /host${HOST_PASSWORD ? ', şifre korumalı' : ''})`));
