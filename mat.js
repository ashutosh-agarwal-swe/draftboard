// Lets people move the paper on the mat, the way items move in the editor: drag, or Tab and the arrow keys.
// It snaps to the mat's lines when let go. Without this script the page is complete, only still.
(() => {
  const mat = document.querySelector('.mat');
  const pieces = [...document.querySelectorAll('.piece')];
  const SNAP = 20;
  let top = 1;
  const place = (p, x, y) => {
    p.at = [x, y];
    p.style.setProperty('--dx', `${x}px`);
    p.style.setProperty('--dy', `${y}px`);
  };
  const pick = (p) => {
    for (const q of pieces) q.classList.toggle('on', q === p);
    p.style.zIndex = ++top;
  };
  // Keeps at least part of every piece on the mat, so none can be lost.
  const keep = (p, x, y) => {
    const m = mat.getBoundingClientRect();
    const r = p.getBoundingClientRect();
    const left = r.left - p.at[0];
    const up = r.top - p.at[1];
    const e = 60;
    return [
      Math.min(Math.max(x, m.left - left - r.width + e), m.right - left - e),
      Math.min(Math.max(y, m.top - up - r.height + e), m.bottom - up - e),
    ];
  };
  const snap = (v) => Math.round(v / SNAP) * SNAP;
  mat.classList.add('moves');
  mat.querySelector('.hint').hidden = false;
  for (const p of pieces) {
    p.at = [0, 0];
    p.tabIndex = 0;
    p.setAttribute('role', 'button');
    p.setAttribute('aria-label', `${p.querySelector('img').alt}. Arrow keys move it.`);
    p.addEventListener('focus', () => p.matches(':focus-visible') && pick(p));
    p.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      pick(p);
      place(p, ...keep(p, p.at[0] + d[0] * SNAP, p.at[1] + d[1] * SNAP));
    });
    p.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const [x0, y0] = p.at;
      pick(p);
      p.classList.add('held');
      p.setPointerCapture(e.pointerId);
      const move = (m) => place(p, ...keep(p, x0 + m.clientX - e.clientX, y0 + m.clientY - e.clientY));
      const end = () => {
        p.classList.remove('held');
        place(p, snap(p.at[0]), snap(p.at[1]));
        p.removeEventListener('pointermove', move);
        for (const t of ['pointerup', 'pointercancel']) p.removeEventListener(t, end);
      };
      p.addEventListener('pointermove', move);
      for (const t of ['pointerup', 'pointercancel']) p.addEventListener(t, end);
    });
  }
})();
