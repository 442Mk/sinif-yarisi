// Küçük DOM yardımcıları (her iki sayfada ortak)
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  return e;
}
const LETTERS = ['A', 'B', 'C', 'D'];
function mount(...nodes) {
  const app = document.getElementById('app');
  app.replaceChildren(...nodes.flat().filter(Boolean));
}
// Kalan süreyi gösteren sayaç: onTick(saniye, oran)
let _timerId = null;
function runTimer(remainingMs, totalSec, onTick) {
  clearInterval(_timerId);
  const deadline = Date.now() + remainingMs;
  const tick = () => {
    const left = Math.max(0, deadline - Date.now());
    onTick(Math.ceil(left / 1000), left / (totalSec * 1000));
    if (left <= 0) clearInterval(_timerId);
  };
  tick();
  _timerId = setInterval(tick, 200);
}
function stopTimer() { clearInterval(_timerId); }
