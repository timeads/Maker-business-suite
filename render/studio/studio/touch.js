/* Sliders under a finger. A browser moves a slider the moment it is touched, so
   scrolling a panel full of them changed whatever was under the finger on the way.
   Here a slider only follows a finger that goes sideways: up and down always
   scrolls, and a tap changes nothing. It moves by as much as the finger does, from
   wherever it was, so it can be taken hold of anywhere along its row. A mouse and
   the keyboard work as they always have. */
{
document.head.append(Object.assign(document.createElement('style'), { textContent: '@media(pointer:coarse){input[type=range]{pointer-events:none}:has(>input[type=range]){touch-action:pan-y pinch-zoom}}' }));
const coarse = matchMedia('(pointer:coarse)'); let held = null;
const under = e => { for (const i of e.target.querySelectorAll?.(':scope > input[type=range]') || []) { const r = i.getBoundingClientRect(); if (!i.disabled && r.width && e.clientX >= r.left - 12 && e.clientX <= r.right + 12 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6) return i; } return null; };
addEventListener('pointerdown', e => { if (held || !coarse.matches || e.pointerType === 'mouse') return; const i = under(e); if (i) held = { i, id: e.pointerId, x: e.clientX, y: e.clientY, from: +i.value, on: false, wide: Math.max(40, i.getBoundingClientRect().width - 20) }; });
addEventListener('pointermove', e => {
  if (!held || e.pointerId !== held.id) return; const { i } = held, dx = e.clientX - held.x, dy = e.clientY - held.y;
  if (!held.on) { if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return void (held = null); if (Math.abs(dx) < 7) return; held.on = true; held.x += Math.sign(dx) * 7; try { e.target.setPointerCapture(e.pointerId); } catch (x) {} return; }
  const a = +i.min || 0, b = i.max === '' ? 100 : +i.max, was = i.value; i.value = held.from + (e.clientX - held.x) / held.wide * (b - a); if (i.value !== was) i.dispatchEvent(new Event('input', { bubbles: true }));
});
const end = e => { if (!held || e.pointerId !== held.id) return; const { i, on } = held; held = null; if (on) i.dispatchEvent(new Event('change', { bubbles: true })); };
addEventListener('pointerup', end); addEventListener('pointercancel', end);
}
