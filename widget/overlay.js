import { arrow } from './core/arrow.js';
const { listen } = window.__TAURI__.event;
const { invoke } = window.__TAURI__.core;
const layer = document.getElementById('layer');
let t1, t2;
listen('draw', ({ payload: d }) => {
  clearTimeout(t1); clearTimeout(t2);
  const k = 1 / devicePixelRatio; // screenshots are in real pixels
  layer.classList.remove('gone');
  layer.innerHTML = arrow({ x: d.box.x * k, y: d.box.y * k, size: d.box.size * k }, d.from, d.to, d.whiteBottom);
  if (d.stay) return; // live mode: stays until the position changes
  t1 = setTimeout(() => layer.classList.add('gone'), 14000);
  t2 = setTimeout(() => { layer.innerHTML = ''; invoke('hide_window', { name: 'overlay' }); }, 14500);
});
// A hidden layer forgets its arrow, so an old one never flashes up later.
listen('clear', () => { clearTimeout(t1); clearTimeout(t2); layer.innerHTML = ''; });
