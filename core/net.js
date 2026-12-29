// Runs the two small reading networks. No dependencies, so the same file works
// in a browser, in the Windows widget and on Android. The heavy loops use a
// tiny WebAssembly module where available, and plain JavaScript otherwise.
import KERNEL from './kernel.js';

let fast = null;
try {
  const memory = new WebAssembly.Memory({ initial: 64 });
  const bytes = Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory } });
  // The module keeps its own small stack at the start; our data comes after it.
  fast = { memory, ...exports, top: 1 << 21 };
} catch { /* no SIMD here: the plain version below does the job */ }

function place(size) { // reserves room for `size` floats
  const at = fast.top;
  fast.top += (size * 4 + 15) & ~15;
  const need = Math.ceil((fast.top - fast.memory.buffer.byteLength) / 65536);
  if (need > 0) fast.memory.grow(need);
  return at;
}

function prepare(net) {
  const t = net.t;
  net.at = {};
  for (const [k, v] of Object.entries(t)) {
    net.at[k] = place(v.data.length);
    new Float32Array(fast.memory.buffer, net.at[k], v.data.length).set(v.data);
  }
  fast.a ??= place(3 * 34 * 34); fast.acc ??= place(1024); fast.b ??= place(64 * 18 * 18); fast.c ??= place(64 * 18 * 18);
}

function runFast(net, x) {
  if (!net.at) prepare(net);
  const { at, t } = net, f = fast, n = (k) => t[k].shape[0];
  let mem = new Float32Array(f.memory.buffer);
  const a = f.a >> 2;
  for (let c = 0; c < 3; c++) for (let y = 0; y < 32; y++) {
    mem.set(x.subarray((c * 32 + y) * 32, (c * 32 + y + 1) * 32), a + (c * 34 + y + 1) * 34 + 1);
  }
  const c1 = n('conv1.bias'), c2 = n('conv2.bias'), c3 = n('conv3.bias'), h = n('fc1.bias'), o = n('fc2.bias');
  // Borders must be zero; buffers are shared between networks of different width.
  mem.fill(0, f.b >> 2, (f.b >> 2) + c1 * 18 * 18);
  f.block(f.a, 3, 32, at['conv1.weight'], at['conv1.bias'], c1, f.acc, f.b, 1);
  mem.fill(0, f.c >> 2, (f.c >> 2) + c2 * 10 * 10);
  f.block(f.b, c1, 16, at['conv2.weight'], at['conv2.bias'], c2, f.acc, f.c, 1);
  f.block(f.c, c2, 8, at['conv3.weight'], at['conv3.bias'], c3, f.acc, f.b, 0);
  const p = f.b >> 2, q = f.c >> 2;
  for (let y = 0, k = 0; y < 4; y++) for (let i = 0; i < 4; i++) for (let c = 0; c < c3; c++) mem[q + k++] = mem[p + (c * 4 + y) * 4 + i];
  f.dense(f.c, c3 * 16, at['fc1.weight'], at['fc1.bias'], h, f.b);
  for (let i = 0; i < h; i++) if (mem[p + i] < 0) mem[p + i] = 0;
  f.dense(f.b, h, at['fc2.weight'], at['fc2.bias'], o, f.c);
  return mem.slice(q, q + o);
}

function half(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * f * 2 ** -24;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}

// File: uint32 header length, JSON header, then 16-bit floats.
export function loadWeights(buffer) {
  const view = new DataView(buffer);
  const n = view.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
  const raw = new Uint16Array(buffer.slice(4 + n));
  let at = 0;
  const nets = {};
  for (const net of head.nets) {
    const t = {};
    for (const [name, shape] of net.tensors) {
      const size = shape.reduce((a, b) => a * b, 1);
      const out = new Float32Array(size);
      for (let i = 0; i < size; i++) out[i] = half(raw[at++]);
      t[name] = { shape, data: out };
    }
    nets[net.name] = { classes: net.classes, t };
  }
  return nets;
}

// 3x3 convolution, padding 1, then ReLU, then 2x2 max pooling. Planar layout.
function block(x, cin, size, weight, bias) {
  const cout = bias.shape[0], n = size * size, half2 = size >> 1;
  const out = new Float32Array(cout * half2 * half2);
  const acc = new Float32Array(n);
  const W = weight.data;
  for (let o = 0; o < cout; o++) {
    acc.fill(bias.data[o]);
    for (let c = 0; c < cin; c++) {
      const k = (o * cin + c) * 9, base = c * n;
      const w0 = W[k], w1 = W[k + 1], w2 = W[k + 2], w3 = W[k + 3], w4 = W[k + 4],
        w5 = W[k + 5], w6 = W[k + 6], w7 = W[k + 7], w8 = W[k + 8];
      for (let y = 0; y < size; y++) {
        const r1 = base + y * size, r0 = r1 - size, r2 = r1 + size, a = y * size;
        const top = y > 0, bot = y < size - 1;
        for (let i = 0; i < size; i++) {
          const L = i > 0, R = i < size - 1;
          let s = x[r1 + i] * w4;
          if (L) s += x[r1 + i - 1] * w3;
          if (R) s += x[r1 + i + 1] * w5;
          if (top) {
            s += x[r0 + i] * w1;
            if (L) s += x[r0 + i - 1] * w0;
            if (R) s += x[r0 + i + 1] * w2;
          }
          if (bot) {
            s += x[r2 + i] * w7;
            if (L) s += x[r2 + i - 1] * w6;
            if (R) s += x[r2 + i + 1] * w8;
          }
          acc[a + i] += s;
        }
      }
    }
    const q = o * half2 * half2;
    for (let y = 0; y < half2; y++) for (let i = 0; i < half2; i++) {
      const p = 2 * y * size + 2 * i;
      const m = Math.max(acc[p], acc[p + 1], acc[p + size], acc[p + size + 1]);
      out[q + y * half2 + i] = m > 0 ? m : 0;
    }
  }
  return out;
}

function dense(x, weight, bias, relu) {
  const [o, n] = weight.shape, out = new Float32Array(o), W = weight.data;
  for (let i = 0; i < o; i++) {
    let s = bias.data[i];
    for (let j = 0, k = i * n; j < n; j++) s += W[k + j] * x[j];
    out[i] = relu && s < 0 ? 0 : s;
  }
  return out;
}

export function runPlain(net, x) {
  const t = net.t;
  let size = 32, c = 3;
  for (const n of ['conv1', 'conv2', 'conv3']) {
    x = block(x, c, size, t[`${n}.weight`], t[`${n}.bias`]);
    c = t[`${n}.bias`].shape[0];
    size >>= 1;
  }
  // The dense layer was trained on height, width, channel order.
  const flat = new Float32Array(c * size * size);
  for (let y = 0, k = 0; y < size; y++) for (let i = 0; i < size; i++) for (let q = 0; q < c; q++) {
    flat[k++] = x[(q * size + y) * size + i];
  }
  return dense(dense(flat, t['fc1.weight'], t['fc1.bias'], true), t['fc2.weight'], t['fc2.bias'], false);
}

// x: planar RGB, 3 x 32 x 32, values 0..1. Returns log-probabilities.
export function run(net, x, plain = false) {
  const z = fast && !plain ? runFast(net, x) : runPlain(net, x);
  let m = -Infinity;
  for (const v of z) if (v > m) m = v;
  let sum = 0;
  for (const v of z) sum += Math.exp(v - m);
  const l = m + Math.log(sum);
  return z.map((v) => v - l);
}

// Cuts a square out of an RGBA image and resizes it to 32 x 32 by area average
// (when shrinking) or bilinear interpolation (when enlarging).
export function crop32(img, x0, y0, w) {
  const { width, height, data } = img, out = new Float32Array(3 * 1024);
  const step = w / 32;
  const cx = (v) => (v < 0 ? 0 : v > width - 1 ? width - 1 : v);
  const cy = (v) => (v < 0 ? 0 : v > height - 1 ? height - 1 : v);
  if (step <= 1.05) {
    for (let y = 0; y < 32; y++) {
      const fy = y0 + (y + 0.5) * step - 0.5, y1 = Math.floor(fy), ty = fy - y1;
      const ra = cy(y1) * width, rb = cy(y1 + 1) * width;
      for (let x = 0; x < 32; x++) {
        const fx = x0 + (x + 0.5) * step - 0.5, x1 = Math.floor(fx), tx = fx - x1;
        const a = cx(x1), b = cx(x1 + 1), o = y * 32 + x;
        for (let c = 0; c < 3; c++) {
          const top = data[(ra + a) * 4 + c] * (1 - tx) + data[(ra + b) * 4 + c] * tx;
          const bot = data[(rb + a) * 4 + c] * (1 - tx) + data[(rb + b) * 4 + c] * tx;
          out[c * 1024 + o] = (top * (1 - ty) + bot * ty) / 255;
        }
      }
    }
    return out;
  }
  for (let y = 0; y < 32; y++) {
    const ya = Math.max(0, Math.round(y0 + y * step)), yb = Math.max(ya + 1, Math.round(y0 + (y + 1) * step));
    for (let x = 0; x < 32; x++) {
      const xa = Math.max(0, Math.round(x0 + x * step)), xb = Math.max(xa + 1, Math.round(x0 + (x + 1) * step));
      let r = 0, g = 0, b = 0, n = 0;
      for (let v = ya; v < yb; v++) {
        let p = (cy(v) * width + cx(xa)) * 4;
        for (let u = xa; u < xb && u < width; u++, p += 4) { r += data[p]; g += data[p + 1]; b += data[p + 2]; n++; }
      }
      const o = y * 32 + x, k = 1 / (255 * (n || 1));
      out[o] = r * k; out[1024 + o] = g * k; out[2048 + o] = b * k;
    }
  }
  return out;
}

// Stretches the contrast of a crop, as done when training the label network.
export function normalise(x) {
  let m = 0, v = 0;
  for (const p of x) m += p;
  m /= x.length;
  for (const p of x) v += (p - m) * (p - m);
  const k = 1 / (Math.sqrt(v / x.length) + 0.02);
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - m) * k;
  return x;
}
