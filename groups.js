/* App groups on the desktop: phone-style folders in Liquid Glass.
   One page per screen, covering its work area. A canvas draws the glass (a lens over a copy of
   the wallpaper), the icons are ordinary elements on top. Everything that moves is a spring, so
   any animation can be turned around half-way; when nothing moves, nothing is drawn. */
const api = window.groups;
const $ = (id) => document.getElementById(id);
const stage = $('stage');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ramp = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const ICON = 60;                    // icon size in an open group
const CELL_W = 94, CELL_H = 98;     // its grid
const PICK_W = 400, PICK_H = 520;
const MAX = 24;                     // apps in one group
const TILE = { s: 124, m: 148, l: 176 };

class Spring {
  constructor(x, k = 300, c = 29, eps = 0.0008) { this.x = this.t = x; this.v = 0; this.k = k; this.c = c; this.eps = eps; }
  to(t) { this.t = t; kick(); }
  set(x) { this.x = this.t = x; this.v = 0; }
  step(dt) {
    if (this.x === this.t && this.v === 0) return false;
    if (calm.matches) { this.set(this.t); return true; }
    const n = Math.ceil(dt / 0.004), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (this.k * (this.t - this.x) - this.c * this.v) * h; this.x += this.v * h; }
    if (Math.abs(this.t - this.x) < this.eps && Math.abs(this.v) < this.eps * 25) { this.x = this.t; this.v = 0; }
    return true;
  }
}
const px = (x, k = 380, c = 34) => new Spring(x, k, c, 0.08);

let S = { groups: [], size: 'm', glass: 45, names: true };
const folders = new Map();          // group id -> Folder (tiles on this desktop)
let visitor = null;                 // a group opened from the taskbar
let active = null;                  // the open folder
const away = new Spring(0, 260, 30);   // 1 = the other tiles are gone (while a group is open)
const dim = new Spring(0, 260, 30);    // what is behind an open group gets darker
// The window comes in front of the apps only while a group is open, and only once the other tiles
// are gone: a tile on the desktop never shows over an app. On closing it goes back first, and the
// tiles return when the main side says it is back at desktop level.
let raised = false, low = null, gone = 0, stay = null;
let drag = null;
let W = innerWidth, H = innerHeight;

/* ------------------------------------------------------------------ icons
   Windows icons come in every shape. To sit together like on a phone, each is put into the same
   rounded square: a picture that already fills a square is cut to it, anything else goes on a plate. */
const raw = new Map();              // key -> data URL from Windows
const baked = new Map();            // key -> finished picture (data URL)
const bakedImg = new Map();         // key -> the same as an image (for the taskbar icon)

function squircle(ctx, x, y, s) {
  const n = 5, c = s / 2;
  ctx.beginPath();
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    ctx.lineTo(x + c + c * Math.sign(ca) * Math.abs(ca) ** (2 / n), y + c + c * Math.sign(sa) * Math.abs(sa) ** (2 / n));
  }
  ctx.closePath();
}
function bake(img, name) {
  const N = 160, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d');
  c.imageSmoothingQuality = 'high';
  let plate = ['#6e7bff', '#4a55d8'], box = null, full = false;
  if (img) {
    const M = 64, t = document.createElement('canvas');
    t.width = t.height = M;
    const tc = t.getContext('2d', { willReadFrequently: true });
    tc.drawImage(img, 0, 0, M, M);
    const d = tc.getImageData(0, 0, M, M).data;
    let l = M, r = -1, tp = M, b = -1, lum = 0, sat = 0, n = 0;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const i = (y * M + x) * 4;
      if (d[i + 3] < 40) continue;
      l = Math.min(l, x); r = Math.max(r, x); tp = Math.min(tp, y); b = Math.max(b, y);
      lum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; n++;
      sat += (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255;
    }
    if (n) {
      const w = r - l + 1, h = b - tp + 1;
      box = [l / M, tp / M, w / M, h / M];
      // Filled right up to its edges and nearly square: an app-style icon.
      const edge = (f) => { let k = 0; for (let j = 0; j < 10; j++) if (d[f(0.25 + j * 0.05) + 3] > 200) k++; return k >= 9; };
      const at = (x, y) => (Math.round(clamp(y, 0, M - 1)) * M + Math.round(clamp(x, 0, M - 1))) * 4;
      full = Math.abs(w - h) <= 3 && n / (w * h) > 0.88
        && edge((f) => at(l + w * f, tp + 1)) && edge((f) => at(l + w * f, b - 1))
        && edge((f) => at(l + 1, tp + h * f)) && edge((f) => at(r - 1, tp + h * f));
      lum /= n; sat /= n;
      plate = lum > 0.78 && sat < 0.25 ? ['#4b4d55', '#2a2b30'] : ['#ffffff', '#e9ebf1'];
    } else img = null;
  }
  squircle(c, 1, 1, N - 2);
  c.save(); c.clip();
  if (!full) { const g = c.createLinearGradient(0, 0, 0, N); g.addColorStop(0, plate[0]); g.addColorStop(1, plate[1]); c.fillStyle = g; c.fillRect(0, 0, N, N); }
  if (img) {
    const iw = img.naturalWidth, ih = img.naturalHeight, [bx, by, bw, bh] = box;
    const s = full ? N * 1.03 : N * 0.68, k = s / Math.max(bw * iw, bh * ih);
    const dw = bw * iw * k, dh = bh * ih * k;
    c.drawImage(img, bx * iw, by * ih, bw * iw, bh * ih, (N - dw) / 2, (N - dh) / 2, dw, dh);
  } else {
    c.fillStyle = '#fff'; c.font = `600 ${N * 0.5}px "Segoe UI", "Nirmala UI"`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText([...(name || '?').trim()][0]?.toUpperCase() || '?', N / 2, N * 0.53);
  }
  c.restore();
  squircle(c, 1.5, 1.5, N - 3); c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 1.5; c.stroke();
  return cv;
}
const HUES = [[256, 72], [205, 78], [160, 60], [24, 85], [340, 72], [285, 60], [45, 85], [185, 70]];
function profilePicture(pic, logo, name) {
  const N = 160, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high';
  squircle(c, 1, 1, N - 2); c.save(); c.clip();
  if (pic) { const s = Math.min(pic.naturalWidth, pic.naturalHeight); c.drawImage(pic, (pic.naturalWidth - s) / 2, (pic.naturalHeight - s) / 2, s, s, 0, 0, N, N); }
  else {
    let h = 0; for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    const [hue, sat] = HUES[h % HUES.length], g = c.createLinearGradient(0, 0, 0, N);
    g.addColorStop(0, `hsl(${hue} ${sat}% 62%)`); g.addColorStop(1, `hsl(${hue} ${sat}% 44%)`);
    c.fillStyle = g; c.fillRect(0, 0, N, N);
    c.fillStyle = '#fff'; c.font = `600 ${N * 0.52}px "Segoe UI", "Nirmala UI"`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(([...name.trim()][0] || '?').toUpperCase(), N * 0.47, N * 0.5);
  }
  c.restore();
  if (logo) {
    const s = N * 0.36, x = N - s - 3, y = N - s - 3;
    c.beginPath(); c.arc(x + s / 2, y + s / 2, s / 2 + 5, 0, 7); c.fillStyle = '#fff'; c.fill();
    c.drawImage(logo, x, y, s, s);
  }
  return cv;
}
function picture(item) {
  const done = baked.get(item.key);
  if (done) return done;
  const url = bake(null, item.name).toDataURL();
  return url;
}
function loadImg(url) { return new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; }); }
async function gotIcon(key, url) {
  let cv, out;
  if (typeof url === 'object') {
    // A browser profile: its picture (or first letter) with the browser's logo in the corner.
    const [pic, logo] = await Promise.all([url.pic ? loadImg(url.pic) : null, url.badge ? loadImg(url.badge) : null]);
    cv = profilePicture(pic, logo, url.name);
    out = cv.toDataURL();
    raw.set(key, out);
  } else {
    if (raw.get(key) === url) return;
    raw.set(key, url);
    const img = await loadImg(url);
    if (!img) return;
    cv = bake(img, '');
    out = cv.toDataURL();
  }
  bakedImg.set(key, cv);
  // Decoded before it is shown, so an icon never blinks.
  const pre = new Image(); pre.src = out; await pre.decode().catch(() => {});
  baked.set(key, out);
  for (const f of everyFolder()) for (const ic of f.icons.values()) if (ic.item && ic.item.key === key) ic.img.src = out;
  document.querySelectorAll(`.app[data-key="${CSS.escape(key)}"]`).forEach(fillAppIcon);
  taskIconsSoon();
}

// The picture for a group's taskbar button: its first four apps on a glass plate.
const taskSig = new Map();
let taskT = null;
function taskIconsSoon() { clearTimeout(taskT); taskT = setTimeout(taskIcons, 250); }
function taskIcons() {
  for (const g of S.tasks || []) {
    const items = g.items.slice(0, 4);
    const sig = items.map((i) => i.key + (bakedImg.has(i.key) ? 1 : 0)).join();
    if (taskSig.get(g.id) === sig) continue;
    taskSig.set(g.id, sig);
    const pngs = [16, 24, 32, 48, 64, 256].map((n) => {
      const cv = document.createElement('canvas'); cv.width = cv.height = n;
      const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high';
      squircle(c, 0, 0, n);
      const gr = c.createLinearGradient(0, 0, n, n);
      gr.addColorStop(0, 'rgba(196,208,232,.95)'); gr.addColorStop(1, 'rgba(120,134,170,.95)');
      c.fillStyle = gr; c.fill();
      const pad = n * 0.1, gap = n * 0.06, s = (n - 2 * pad - gap) / 2;
      items.forEach((it, i) => c.drawImage(bakedImg.get(it.key) || bake(null, it.name), pad + (i % 2) * (s + gap), pad + (i >> 1) * (s + gap), s, s));
      return cv.toDataURL('image/png').split(',')[1];
    });
    api.taskIcon(g.id, pngs, items.every((i) => bakedImg.has(i.key)));
  }
}

/* ------------------------------------------------------------------ glass */
const canvas = $('glass');
let gl = null, prog = null, U = {}, texSharp = null, texSoft = null, wall = null;
const FRAG = `
precision highp float;
uniform sampler2D uS, uB;
uniform vec2 uWin, uMon, uOff, uPtr;
uniform vec4 uRect;
uniform float uDpr, uR, uA, uDark, uClear, uHas, uPtrA, uLift;
float sd(vec2 p) {
  vec2 q = abs(p) - uRect.zw + uR;
  vec2 m = max(q, 0.0001);
  return min(max(q.x, q.y), 0.0) + pow(pow(m.x, 2.5) + pow(m.y, 2.5), 0.4) - uR;
}
vec3 back(vec2 at, float m) {
  vec2 uv = clamp((at + uOff) / uMon, 0.001, 0.999);
  return mix(texture2D(uB, uv).rgb, texture2D(uS, uv).rgb, m);
}
void main() {
  vec2 at = vec2(gl_FragCoord.x / uDpr, uWin.y - gl_FragCoord.y / uDpr);
  vec2 p = at - uRect.xy;
  float d = sd(p), aa = 0.6 / uDpr;
  float in_ = smoothstep(aa, -aa, d);
  float sig = 4.5 + 15.0 * uLift;
  float ds = max(sd(p - vec2(0.0, 3.0 + 9.0 * uLift)), 0.0);
  float sh = exp(-ds * ds / (2.0 * sig * sig)) * (0.2 + 0.16 * uLift) * (1.0 - in_);
  if (in_ <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, sh * uA); return; }
  vec2 n = vec2(sd(p + vec2(0.5, 0.0)) - sd(p - vec2(0.5, 0.0)), sd(p + vec2(0.0, 0.5)) - sd(p - vec2(0.0, 0.5)));
  n = n / max(length(n), 0.001);
  float depth = max(-d, 0.0);
  float e = min(26.0, 0.42 * min(uRect.z, uRect.w));
  float t = clamp(1.0 - depth / e, 0.0, 1.0);
  float bend = 1.0 - sqrt(max(1.0 - t * t, 0.0));          // a rounded glass edge
  vec2 off = -n * bend * e * 1.7;
  float m = clamp(uClear + bend * 0.55, 0.0, 1.0);
  vec3 c;
  if (uHas > 0.5) {
    c = vec3(back(at + off * 0.93, m).r, back(at + off, m).g, back(at + off * 1.07, m).b);
    float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = clamp(mix(vec3(g), c, 1.3), 0.0, 1.0);
  } else c = vec3(0.42, 0.45, 0.5);
  c = mix(c, vec3(1.0), 0.17 * (1.0 - uDark));
  c = mix(c, vec3(0.09, 0.09, 0.11), 0.44 * uDark);
  // Light: a bright line where the edge faces it, a weaker one opposite, a soft glow inside.
  float f = dot(n, normalize(vec2(-0.55, -0.83)));
  float line = smoothstep(1.7, 0.3, depth);
  float spec = line * (0.16 + 0.75 * pow(max(f, 0.0), 2.2) + 0.42 * pow(max(-f, 0.0), 2.6));
  spec += 0.13 * pow(t, 2.5) * (0.35 + 0.65 * abs(f));
  float pd = length(at - uPtr);
  spec += uPtrA * (0.13 * exp(-pd * pd / 4200.0) + 0.35 * line * exp(-pd * pd / 3000.0));
  c = min(c + spec, 1.0);
  float body = uHas > 0.5 ? 1.0 : 0.62;
  gl_FragColor = vec4(c * in_ * body, in_ * body + sh) * uA;
}`;
function initGL() {
  gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a; uniform vec4 uQ; void main() { gl_Position = vec4(mix(uQ.xy, uQ.zw, a), 0.0, 1.0); }'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog); gl.useProgram(prog);
  U = {};
  for (const u of ['uQ', 'uS', 'uB', 'uWin', 'uMon', 'uOff', 'uPtr', 'uRect', 'uDpr', 'uR', 'uA', 'uDark', 'uClear', 'uHas', 'uPtrA', 'uLift']) U[u] = gl.getUniformLocation(prog, u);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'a');
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  texSharp = tex(); texSoft = tex();
}
canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => { initGL(); if (wall) useWallpaper(wall); kick(); });

function sizeCanvas() {
  W = innerWidth; H = innerHeight;
  const w = Math.round(W * devicePixelRatio), h = Math.round(H * devicePixelRatio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

// The wallpaper the way Windows lays it out on this screen, once fairly sharp and once blurred.
async function useWallpaper(w) {
  wall = w;
  if (!gl) return;
  let img = null;
  if (w.data) { try { img = await createImageBitmap(new Blob([w.data])); } catch { /* a format the page can't read */ } }
  if (wall !== w) return;
  const k = 0.6, cv = document.createElement('canvas');
  cv.width = Math.round(w.mw * k); cv.height = Math.round(w.mh * k);
  const c = cv.getContext('2d');
  c.fillStyle = w.color || '#000'; c.fillRect(0, 0, cv.width, cv.height);
  if (img) {
    c.imageSmoothingQuality = 'high';
    c.scale(k, k);
    // (style names as in Windows: 0 centre, 1 tile, 2 stretch, 3 fit, 4 fill, 5 span)
    const area = w.style === 5 ? w.span : { x: 0, y: 0, w: w.mw, h: w.mh };
    const iw = img.width, ih = img.height, px1 = 1 / (w.scale || 1);
    if (w.style === 2) c.drawImage(img, 0, 0, w.mw, w.mh);
    else if (w.style === 1) for (let y = 0; y < w.mh; y += ih * px1) for (let x = 0; x < w.mw; x += iw * px1) c.drawImage(img, x, y, iw * px1, ih * px1);
    else {
      const s = w.style === 0 ? px1 : w.style === 3 ? Math.min(area.w / iw, area.h / ih) : Math.max(area.w / iw, area.h / ih);
      c.drawImage(img, area.x + (area.w - iw * s) / 2, area.y + (area.h - ih * s) / 2, iw * s, ih * s);
    }
    img.close();
  }
  const soft = document.createElement('canvas');
  soft.width = Math.round(w.mw / 5); soft.height = Math.round(w.mh / 5);
  const sc = soft.getContext('2d');
  sc.filter = 'blur(3.4px)';
  // (drawn a little larger, so the blur doesn't fade out at the screen's edges)
  sc.drawImage(cv, -6, -6, soft.width + 12, soft.height + 12);
  for (const [t, s] of [[texSharp, cv], [texSoft, soft]]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, s); }
  wall.ok = true;
  kick();
}

const ptr = { x: -999, y: -999, a: new Spring(0, 200, 28) };
function drawGlass(list) {
  if (!gl) return;
  gl.viewport(0, 0, canvas.width, canvas.height);
  // (what is behind an open group is dimmed here too: a layer of its own over the whole screen cost frames)
  gl.clearColor(0, 0, 0, dim.x > 0.001 ? clamp(dim.x, 0, 1) * 0.34 : 0); gl.clear(gl.COLOR_BUFFER_BIT);
  const has = !!(wall && wall.ok);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texSharp);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texSoft);
  gl.uniform1i(U.uS, 0); gl.uniform1i(U.uB, 1);
  gl.uniform1f(U.uHas, has ? 1 : 0);
  gl.uniform2f(U.uWin, W, canvas.height / devicePixelRatio);
  gl.uniform2f(U.uMon, has ? wall.mw : 1, has ? wall.mh : 1);
  gl.uniform2f(U.uOff, has ? wall.ox : 0, has ? wall.oy : 0);
  gl.uniform1f(U.uDpr, devicePixelRatio);
  gl.uniform2f(U.uPtr, ptr.x, ptr.y); gl.uniform1f(U.uPtrA, ptr.a.x);
  for (const g of list) {
    if (g.a <= 0.003 || g.w < 2 || g.h < 2) continue;
    const m = 14 + 50 * g.lift, x0 = g.x - m, y0 = g.y - m, x1 = g.x + g.w + m, y1 = g.y + g.h + m + 6;
    gl.uniform4f(U.uQ, (x0 / W) * 2 - 1, 1 - (y0 / H) * 2, (x1 / W) * 2 - 1, 1 - (y1 / H) * 2);
    gl.uniform4f(U.uRect, g.x + g.w / 2, g.y + g.h / 2, g.w / 2, g.h / 2);
    gl.uniform1f(U.uR, Math.min(g.r, g.w / 2, g.h / 2));
    gl.uniform1f(U.uA, g.a); gl.uniform1f(U.uDark, g.dark); gl.uniform1f(U.uLift, g.lift);
    gl.uniform1f(U.uClear, (S.glass / 100) * 0.8 * (1 - 0.75 * g.dark));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/* ------------------------------------------------------------------ folders */
const tileSize = () => TILE[S.size] || TILE.m;

class Icon {
  constructor(folder, item) {
    this.f = folder; this.item = item;
    const b = this.el = document.createElement('button');
    b.className = item ? 'ic' : 'ic plus';
    b.tabIndex = -1;
    if (item) { this.img = new Image(); b.append(this.img); } else b.append(document.createElement('i'));
    this.span = document.createElement('span');
    b.append(this.span);
    b._icon = this;
    this.sx = px(0); this.sy = px(0);            // place in the open group (from the panel's corner)
    this.press = new Spring(1, 520, 26);
    this.live = new Spring(folder.p.x > 0.5 ? 0 : 1, 340, 26);   // pops in when added while open
    if (this.live.x === 0) this.live.to(1);
    this.fresh = true;
    if (item) this.update(item);
    else { this.span.textContent = 'Add'; b.setAttribute('aria-label', 'Add apps'); }
    folder.el.append(b);
  }
  update(item) {
    this.item = item;
    this.span.textContent = item.name;
    this.el.setAttribute('aria-label', item.name);
    const p = picture(item);
    if (this.img.getAttribute('src') !== p) this.img.src = p;
  }
  springs() { return [this.sx, this.sy, this.press, this.live]; }
}

class Folder {
  constructor(g, from) {
    this.g = g; this.from = from;                // from: opened from the taskbar at this point
    this.el = document.createElement('div'); this.el.className = 'folder';
    this.tile = document.createElement('div'); this.tile.className = 'tile';
    this.name = document.createElement('div'); this.name.className = 'name';
    this.title = document.createElement('input'); this.title.className = 'title'; this.title.type = 'text';
    this.title.maxLength = 40; this.title.spellcheck = false; this.title.setAttribute('aria-label', 'Group name');
    this.el.append(this.tile, this.name, this.title);
    this.el._folder = this;
    this.x = px(0); this.y = px(0);
    this.p = new Spring(0, 290, 28.5);           // 0 = tile, 1 = open
    this.q = new Spring(0, 300, 31);             // 1 = the app picker is showing
    this.press = new Spring(1, 520, 28);
    this.lift = new Spring(0, 300, 28);          // picked up / something is dragged over it
    this.pop = new Spring(from ? 1 : 0, 300, 24); if (!from) this.pop.to(1);
    this.icons = new Map();
    this.plus = new Icon(this, null);
    this.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.title.blur(); if (e.key === 'Escape') { this.title.value = this.g.name; this.title.blur(); } e.stopPropagation(); });
    this.title.addEventListener('blur', () => { const v = this.title.value.trim(); if (v && v !== this.g.name) { this.g.name = v; this.name.textContent = v; api.rename(this.g.id, v); } else this.title.value = this.g.name; });
    this.update(g);
    stage.append(this.el);
  }
  update(g) {
    this.g = g;
    this.name.textContent = g.name;
    if (document.activeElement !== this.title) this.title.value = g.name;
    const keep = new Set(g.items.map((i) => i.id));
    for (const [id, ic] of this.icons) if (!keep.has(id)) { ic.el.remove(); this.icons.delete(id); if (drag && drag.icon === ic) endDrag(true); }
    for (const it of g.items) { const ic = this.icons.get(it.id); if (ic) ic.update(it); else this.icons.set(it.id, new Icon(this, it)); }
    this.place();
    kick();
  }
  order() { return this.g.items.map((i) => this.icons.get(i.id)).filter(Boolean); }
  rest() {
    if (this.from) return { x: this.from.x - 22, y: this.from.y - 10, w: 44, h: 44, r: 12 };
    const s = tileSize(), k = this.press.x * (0.6 + 0.4 * this.pop.x) * (1 + 0.06 * this.lift.x), w = s * k;
    return { x: this.x.x + (s - w) / 2, y: this.y.x + (s - w) / 2, w, h: w, r: s * 0.27 * k };
  }
  // The open group: a grid that grows with the apps, near its tile but always on the screen.
  openRect() {
    const n = this.g.items.length + (this.g.items.length < MAX ? 1 : 0);
    const cols = n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5, rows = Math.ceil(n / cols);
    const w = Math.max(cols * CELL_W + 28, 216), h = rows * CELL_H + 30;
    let cx, y;
    if (this.from) { cx = this.from.x; y = H - h - 12; } else { cx = this.x.t + tileSize() / 2; y = this.y.t + tileSize() / 2 - h / 2; }
    return { x: clamp(cx - w / 2, 14, Math.max(14, W - w - 14)), y: clamp(y, 58, Math.max(58, H - h - 14)), w, h, cols, r: 40 };
  }
  pickRect() {
    const o = this.openRect(), w = Math.min(PICK_W, W - 28), h = Math.min(PICK_H, H - 76);
    return { x: clamp(o.x + o.w / 2 - w / 2, 14, W - w - 14), y: clamp(this.from ? H - h - 12 : o.y + o.h / 2 - h / 2, 58, Math.max(58, H - h - 14)), w, h, r: 34 };
  }
  rect() {
    const a = this.rest(), o = this.openRect(), q = this.q.x, p = this.p.x;
    const b = q ? mixRect(o, this.pickRect(), q) : o;
    return p ? mixRect(a, b, p) : a;
  }
  slot(i, o = this.openRect()) {
    const side = (o.w - o.cols * CELL_W) / 2;
    return { x: side + (i % o.cols) * CELL_W + (CELL_W - ICON) / 2, y: 20 + Math.floor(i / o.cols) * CELL_H };
  }
  // Where icon i sits on the closed tile: three large ones, then a small 2 x 2.
  mini(i, n, a) {
    const pad = a.w * 0.098, gap = a.w * 0.076, big = (a.w - 2 * pad - gap) / 2;
    if (i < 3 || (i === 3 && n === 4)) return { x: pad + (i % 2) * (big + gap), y: pad + (i >> 1) * (big + gap), s: big, show: 1 };
    const j = Math.min(i - 3, 3), g = big * 0.1, s = (big - g) / 2;
    return { x: pad + big + gap + (j % 2) * (s + g), y: pad + big + gap + (j >> 1) * (s + g), s, show: i < 7 ? 1 : 0 };
  }
  place() {
    const o = this.openRect();
    [...this.order(), this.plus].forEach((ic, i) => {
      if (drag && drag.icon === ic) return;
      const s = this.slot(i, o);
      if (ic.fresh || this.p.x < 0.02) { ic.sx.set(s.x); ic.sy.set(s.y); ic.fresh = false; } else { ic.sx.to(s.x); ic.sy.to(s.y); }
    });
  }
  springs() { return [this.x, this.y, this.p, this.q, this.press, this.lift, this.pop, ...this.plus.springs(), ...[...this.icons.values()].flatMap((i) => i.springs())]; }

  draw() {
    const p = this.p.x, a = this.rest(), r = this.rect(), o = this.openRect(), q = this.q.x;
    const fade = this === active || this === stay || p > 0.001 ? 1 : 1 - clamp(away.x, 0, 1);
    const alpha = this.from ? ramp(p, 0, 0.35) : fade * ramp(this.pop.x, 0, 0.6);
    this.el.style.visibility = alpha < 0.01 ? 'hidden' : '';
    if (alpha < 0.01) return null;
    this.el.style.opacity = alpha > 0.995 ? '' : alpha;
    this.el.style.zIndex = p > 0.001 || (drag && drag.folder === this) ? 2 : 1;
    box(this.tile, r);

    const list = this.order(), n = list.length, scale = r.w / Math.max(1, lerp(a.w, o.w, p));
    const inner = 1 - ramp(q, 0.05, 0.45);
    const put = (ic, m, slot) => {
      const held = drag && drag.icon === ic;
      const s = lerp(m.s, ICON, p), k = ic.press.x * (0.4 + 0.6 * ic.live.x) * (held ? 1.12 : 1);
      let x = lerp(a.x + m.x, r.x + ic.sx.x * scale, p), y = lerp(a.y + m.y, r.y + ic.sy.x * scale, p);
      if (held) { x = drag.x; y = drag.y; }
      const sc = (s / ICON) * k;
      ic.el.style.transform = `translate(${x + (s * (1 - k)) / 2}px, ${y + (s * (1 - k)) / 2}px) scale(${sc})`;
      const op = lerp(m.show, 1, ramp(p, 0.1, 0.6)) * inner * clamp(ic.live.x * 1.5, 0, 1);
      ic.el.style.opacity = op > 0.995 ? '' : op;
      ic.el.style.visibility = op < 0.01 ? 'hidden' : '';
      ic.el.style.zIndex = held ? 5 : '';
      const lab = ramp(p, 0.55, 0.95) * (held ? 0 : 1);
      ic.span.style.opacity = lab; ic.span.style.visibility = lab < 0.01 ? 'hidden' : '';
      void slot;
    };
    list.forEach((ic, i) => put(ic, this.mini(i, n, a)));
    const full = n >= MAX;
    this.plus.el.style.display = full ? 'none' : '';
    if (!full) put(this.plus, n ? { ...this.mini(Math.min(n, 7), n, a), show: 0 } : { x: a.w * 0.3, y: a.w * 0.3, s: a.w * 0.4, show: 1 });

    // Name under the tile <-> title above the open group.
    const size = tileSize(), nm = S.names && !this.from ? 1 - ramp(p, 0, 0.3) : 0;
    this.name.style.width = `${size + 20}px`;
    this.name.style.transform = `translate(${this.x.x - 10}px, ${this.y.x + size + 7}px)`;
    this.name.style.opacity = nm; this.name.style.visibility = nm < 0.01 ? 'hidden' : '';
    const tt = ramp(p, 0.45, 0.95) * inner;
    this.title.style.transform = `translate(${clamp(r.x + r.w / 2 - 160, 4, W - 324)}px, ${r.y - 48 + (1 - Math.min(p, 1)) * 14}px)`;
    this.title.style.opacity = tt; this.title.style.visibility = tt < 0.01 ? 'hidden' : '';
    return { ...r, a: alpha, dark: clamp(p, 0, 1), lift: clamp(Math.max(p, this.lift.x * 0.6), 0, 1) };
  }
  destroy() { this.el.remove(); }
}
function mixRect(a, b, t) { return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: Math.max(4, lerp(a.w, b.w, t)), h: Math.max(4, lerp(a.h, b.h, t)), r: lerp(a.r, b.r, clamp(t, 0, 1)) }; }
function box(el, r) { el.style.transform = `translate(${r.x}px, ${r.y}px)`; el.style.width = `${r.w}px`; el.style.height = `${r.h}px`; }
const everyFolder = () => (visitor ? [...folders.values(), visitor] : [...folders.values()]);

/* ------------------------------------------------------------------ places on the desktop
   Tiles sit on a grid. A place is kept as a fraction of the screen, so it still fits after the
   resolution or scaling changes; two tiles never share a cell. */
function grid() {
  const s = tileSize(), cw = s + 30, ch = s + (S.names ? 50 : 30);
  const cols = Math.max(1, Math.floor((W - 24) / cw)), rows = Math.max(1, Math.floor((H - 24) / ch));
  return { s, cw, ch, cols, rows, x0: (W - cols * cw) / 2, y0: 14 };
}
const cellPos = (G, c, r) => ({ x: G.x0 + c * G.cw + (G.cw - G.s) / 2, y: G.y0 + r * G.ch + 8 });
function freeCell(G, taken, x, y) {
  let best = null, bd = Infinity;
  for (let c = 0; c < G.cols; c++) for (let r = 0; r < G.rows; r++) {
    if (taken.has(`${c},${r}`)) continue;
    const p = cellPos(G, c, r), d = x == null ? (G.cols - 1 - c) * 100 + r : Math.hypot(p.x - x, p.y - y);
    if (d < bd) { bd = d; best = { c, r, ...p }; }
  }
  return best || { c: 0, r: 0, ...cellPos(G, 0, 0) };
}
function layout(snap) {
  const G = grid(), taken = new Set();
  // (a tile just put down gets its place first)
  const list = [...S.groups].sort((a, b) => (b.id === layout.first) - (a.id === layout.first));
  for (const g of list) {
    const f = folders.get(g.id);
    if (!f || (drag && drag.folder === f)) continue;
    const known = typeof g.fx === 'number';
    const at = freeCell(G, taken, known ? g.fx * W - G.s / 2 : null, known ? g.fy * H - G.s / 2 : null);
    taken.add(`${at.c},${at.r}`);
    if (snap || f.unplaced) { f.x.set(at.x); f.y.set(at.y); f.unplaced = false; } else { f.x.to(at.x); f.y.to(at.y); }
    if (!known) { g.fx = (at.x + G.s / 2) / W; g.fy = (at.y + G.s / 2) / H; api.move(g.id, g.fx, g.fy); }
    f.place();
  }
  layout.first = null;
  kick();
}

/* ------------------------------------------------------------------ frame loop */
let raf = 0, last = 0, layerSent = '';
function kick() { if (!raf) { last = 0; stage.classList.add('anim'); raf = requestAnimationFrame(frame); } }
function frame(now) {
  raf = 0;
  const dt = last ? Math.min(0.034, (now - last) / 1000) : 1 / 120;
  last = now;
  let moving = away.step(dt);
  moving = dim.step(dt) || moving;
  moving = ptr.a.step(dt) || moving;
  for (const f of everyFolder()) for (const s of f.springs()) moving = s.step(dt) || moving;
  if (active && active.p.t === 0 && active.p.x < 0.004 && Math.abs(active.p.v) < 0.4) {
    const f = active; f.p.set(0); f.q.set(0); active = null;
    if (f === visitor) { f.destroy(); visitor = null; }
    else { f.place(); stay = f; }
  }
  const glass = [];
  // (the open one is drawn last, over the others)
  for (const f of everyFolder().sort((a, b) => (a === active || (drag && drag.folder === a)) - (b === active || (drag && drag.folder === b)))) { const g = f.draw(); if (g) glass.push(g); }
  drawGlass(glass);
  drawPicker();
  drawExtras();
  syncLayer();
  if (moving || drag || (active && !raised)) { raf = requestAnimationFrame(frame); } else stage.classList.remove('anim');
}

// Tell the main side which parts of the window take clicks, and whether it has to be in front.
function syncLayer() {
  let l;
  if (active) {
    // (two frames with the others gone, so that is what's on screen when it comes forward)
    gone = away.x > 0.985 || everyFolder().length < 2 ? gone + 1 : 0;
    if (gone > 2 && active.p.t === 1) raised = true;      // (not for one that is already closing)
    l = { up: raised, soon: true, rects: null };
  } else if (drag) l = { up: false, rects: null };
  else {
    gone = 0;
    if (raised && dim.x > 0.01) return;
    if (raised) { raised = false; clearTimeout(low); low = setTimeout(lowered, 1500); }
    else if (!low) lowered();
    const s = tileSize();
    l = { up: false, rects: [...folders.values()].map((f) => ({ x: Math.floor(f.x.t - 14), y: Math.floor(f.y.t - 14), width: s + 28, height: s + 14 + (S.names ? 30 : 20) })) };
    for (const f of folders.values()) if (Math.abs(f.x.x - f.x.t) > 1 || Math.abs(f.y.x - f.y.t) > 1) return;
  }
  const sig = JSON.stringify(l);
  if (sig !== layerSent) { layerSent = sig; api.layer(l); }
}

function lowered() {
  clearTimeout(low); low = null;
  if (active) return;
  stay = null;
  if (away.t !== 0) { away.k = 260; away.c = 30; away.to(0); }
}

/* ------------------------------------------------------------------ opening and closing */
function open(f, opt = {}) {
  if (active && active !== f) { active.p.set(0); active.q.set(0); if (active === visitor) { visitor.destroy(); visitor = null; } active = null; }
  active = f;
  f.place();
  f.p.k = 290; f.p.c = 28.5;
  f.p.to(1); f.press.to(1);
  clearTimeout(low); low = null; stay = null;
  if (f === visitor) away.set(1); else { away.k = 2600; away.c = 102; away.to(1); }
  dim.k = 260; dim.c = 30; dim.to(1);
  if (opt.pick) showPicker(f);
  if (opt.rename) setTimeout(() => { f.title.focus(); f.title.select(); }, 260);
  sel = -1;
}
function close() {
  if (!active) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  hideToast();
  setSel(-1);
  // Closing is a little quicker than opening, straight from wherever it is now.
  active.p.k = 400; active.p.c = 37;
  active.p.to(0); active.q.to(0);
  dim.k = 480; dim.c = 44; dim.to(0);
}

/* ------------------------------------------------------------------ app picker */
const picker = $('picker');
let apps = null, pickFor = null;
function showPicker(f) {
  pickFor = f; hideToast();
  $('search').value = '';
  f.q.to(1);
  if (apps) drawApps(); else { $('list').replaceChildren(note('Looking for your apps…')); }
  api.apps().then((a) => { if (a) { apps = a; drawApps(); } });
  setTimeout(() => $('search').focus(), 120);
}
function hidePicker() { if (active) active.q.to(0); $('search').blur(); }
function note(t) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = t; return d; }
function fillAppIcon(row) {
  const u = raw.get(row.dataset.key);
  if (!u) return;
  const i = row.querySelector('img') || new Image();
  i.src = u; i.alt = '';
  if (!i.parentNode) row.firstChild.replaceWith(i);
}
function drawApps() {
  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = [];
  for (const a of apps || []) {
    const nm = (a.label || a.name).toLowerCase();
    if (!words.every((w) => nm.includes(w))) continue;
    const b = document.createElement('button');
    b.className = 'app'; b.dataset.key = a.key; b._app = a;
    const no = document.createElement('i'); no.className = 'noimg';
    const t = document.createElement('b'); t.textContent = a.label || a.name;
    b.append(no, t, document.createElement('em'));
    fillAppIcon(b);
    rows.push(b);
  }
  $('list').replaceChildren(...(rows.length ? rows : [note(apps && apps.length ? 'No app with that name' : 'No apps found')]));
  markApps();
}
function markApps() {
  if (!pickFor) return;
  const have = new Set(pickFor.g.items.map((i) => i.key));
  document.querySelectorAll('.app').forEach((b) => { const on = have.has(b.dataset.key); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const n = pickFor.g.items.length;
  $('count').textContent = n >= MAX ? `${n} apps: this group is full` : `${n} ${n === 1 ? 'app' : 'apps'} in ${pickFor.g.name}`;
}
$('search').addEventListener('input', drawApps);
$('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const b = document.querySelector('.app'); if (b) b.click(); } });
$('done').addEventListener('click', hidePicker);
$('browse').addEventListener('click', () => pickFor && api.browse(pickFor.g.id));
$('list').addEventListener('click', (e) => {
  const b = e.target.closest('.app');
  if (!b || !pickFor) return;
  const it = pickFor.g.items.find((i) => i.key === b._app.key);
  if (it) api.remove(pickFor.g.id, it.id);
  else if (pickFor.g.items.length < MAX) api.add(pickFor.g.id, b._app);
});
function drawPicker() {
  const f = active, q = f ? f.q.x : 0, a = f ? ramp(q, 0.35, 0.9) * ramp(f.p.x, 0.4, 0.9) : 0;
  picker.hidden = a < 0.01;
  if (a < 0.01) return;
  const r = f.rect(), t = f.pickRect();
  picker.style.width = `${t.w}px`; picker.style.height = `${t.h}px`;
  picker.style.transform = `translate(${r.x + (r.w - t.w) / 2}px, ${r.y + (r.h - t.h) / 2}px) scale(${lerp(0.94, 1, a)})`;
  picker.style.opacity = a;
  picker.style.pointerEvents = q > 0.6 ? '' : 'none';
}

/* ------------------------------------------------------------------ undo */
let toastT = null;
function toast(text, id) {
  $('toast').firstElementChild.textContent = text; $('toast').hidden = false; $('toast').dataset.id = id;
  clearTimeout(toastT); toastT = setTimeout(hideToast, 6000); kick();
}
function hideToast() { clearTimeout(toastT); $('toast').hidden = true; }
$('undo').addEventListener('click', () => { api.undo($('toast').dataset.id); hideToast(); });
function drawExtras() {
  const t = $('toast');
  if (!t.hidden && active) {
    const r = active.rect(), below = r.y + r.h + 12;
    t.style.transform = `translate(${clamp(r.x + r.w / 2 - t.offsetWidth / 2, 8, W - t.offsetWidth - 8)}px, ${below + 40 < H ? below : r.y + r.h - 50}px)`;
  }
  const d = $('drophint');
  const out = !!(drag && drag.icon && drag.out);
  d.hidden = !out;
  if (out) d.style.transform = `translate(${drag.x + ICON / 2 - d.offsetWidth / 2}px, ${drag.y - 32}px)`;
}

/* ------------------------------------------------------------------ mouse */
let down = null;
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('#picker, #toast')) return;
  if (e.button !== 0) return;
  const f = e.target.closest('.folder')?._folder, ic = e.target.closest('.ic')?._icon;
  if (e.target.classList.contains('title')) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (active && f !== active) { close(); return; }
  if (!f) return;
  e.preventDefault();
  down = { x: e.clientX, y: e.clientY, f, ic, id: e.pointerId, open: f === active && f.p.t === 1 };
  if (ic) ic.press.to(down.open ? 0.88 : 0.9);
  if (!down.open && (!ic || isMini(f, ic))) f.press.to(0.94);
  document.documentElement.setPointerCapture(e.pointerId);
});
// The small icons of a closed tile open the group instead of an app.
function isMini(f, ic) { const l = f.order(), i = l.indexOf(ic); return i < 0 || !(i < 3 || (i === 3 && l.length === 4)); }

document.addEventListener('pointermove', (e) => {
  ptr.x = e.clientX; ptr.y = e.clientY;
  const over = drag || e.target.closest?.('.folder, #picker');
  ptr.a.to(over ? 1 : 0);
  if (!folders.size && !active) return;
  kick();
  if (down && !drag && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) startDrag(e);
  if (!drag) return;
  if (drag.folder) { drag.folder.x.set(e.clientX - drag.dx); drag.folder.y.set(e.clientY - drag.dy); return; }
  drag.x = e.clientX - drag.dx; drag.y = e.clientY - drag.dy;
  const f = active, r = f.rect(), m = 26;
  drag.out = e.clientX < r.x - m || e.clientX > r.x + r.w + m || e.clientY < r.y - m || e.clientY > r.y + r.h + m;
  if (drag.out) return;
  // Make room where the icon would land.
  const o = f.openRect(), n = f.g.items.length;
  const c = clamp(Math.floor((e.clientX - r.x - (o.w - o.cols * CELL_W) / 2) / CELL_W), 0, o.cols - 1), row = Math.max(0, Math.floor((e.clientY - r.y - 14) / CELL_H));
  const to = clamp(row * o.cols + c, 0, n - 1), from = f.g.items.findIndex((i) => i.id === drag.icon.item.id);
  if (to !== from && from >= 0) { const [it] = f.g.items.splice(from, 1); f.g.items.splice(to, 0, it); drag.moved = true; f.place(); }
});
document.addEventListener('pointerleave', () => { ptr.a.to(0); });

function startDrag(e) {
  const { f, ic, open: isOpen } = down;
  if (isOpen) {
    if (!ic || !ic.item || f.q.t) return;
    const r = f.rect();
    drag = { icon: ic, dx: down.x - (r.x + ic.sx.x), dy: down.y - (r.y + ic.sy.x), x: 0, y: 0, out: false, moved: false };
    ic.press.to(1); hideToast();
  } else {
    drag = { folder: f, dx: down.x - f.x.x, dy: down.y - f.y.x };
    f.press.to(1); f.lift.to(1); if (ic) ic.press.to(1);
  }
  document.body.style.cursor = 'grabbing';
  void e;
}
function endDrag(cancel, e) {
  const d = drag; drag = null; down = null;
  document.body.style.cursor = '';
  if (!d) return;
  if (d.folder) {
    const f = d.folder, s = tileSize();
    f.lift.to(0);
    const cx = f.x.x + s / 2, cy = f.y.x + s / 2;
    if (!cancel) {
      f.g.fx = clamp(cx / W, 0, 1); f.g.fy = clamp(cy / H, 0, 1); layout.first = f.g.id;
      const off = e && (e.clientX < 0 || e.clientX >= W || e.clientY < 0 || e.clientY >= H);
      api.move(f.g.id, f.g.fx, f.g.fy, !!off);     // (off: maybe put down on another screen)
    }
    layout();
    return;
  }
  const ic = d.icon, f = ic.f, r = f.rect();
  ic.sx.set(d.x - r.x); ic.sy.set(d.y - r.y);
  if (d.out && !cancel) { ic.live.to(0); api.remove(f.g.id, ic.item.id); toast(`${ic.item.name} removed`, f.g.id); return; }
  f.place();
  if (d.moved) api.order(f.g.id, f.g.items.map((i) => i.id));
}
document.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  const d = down;
  if (drag) { endDrag(false, e); return; }
  down = null;
  if (!d) return;
  d.f.press.to(1); if (d.ic) d.ic.press.to(1);
  if (!d.open) {
    if (d.ic && d.ic.item && !isMini(d.f, d.ic)) launch(d.f, d.ic);
    else open(d.f, { pick: !d.f.g.items.length });
    return;
  }
  if (!d.ic || d.f.q.t) return;
  if (d.ic === d.f.plus) showPicker(d.f); else launch(d.f, d.ic);
});
document.addEventListener('pointercancel', () => { if (down) { down.f.press.to(1); if (down.ic) down.ic.press.to(1); } if (drag) endDrag(true); down = null; });
function launch(f, ic) {
  ic.press.v = 3.2; ic.press.to(1);       // a small hop: it's starting
  api.launch(f.g.id, ic.item.id);
  if (f === active) setTimeout(close, 70);
}
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const f = e.target.closest('.folder')?._folder, ic = e.target.closest('.ic')?._icon;
  if (!f || e.target.classList.contains('title')) return;
  const one = ic && ic.item && (f === active || !isMini(f, ic));
  api.menu(f.g.id, one ? ic.item.id : null);
});

/* files dragged from Explorer onto a tile (or the open group) */
let over = null;
function setOver(f) { if (over === f) return; if (over) over.lift.to(0); over = f; if (f) f.lift.to(1); }
addEventListener('dragover', (e) => {
  e.preventDefault();
  const f = e.target.closest?.('.folder')?._folder || (active && active.p.t ? active : null);
  setOver(f && f.g.items.length < MAX ? f : null);
  e.dataTransfer.dropEffect = over ? 'link' : 'none';
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) setOver(null); });
addEventListener('drop', (e) => { e.preventDefault(); const f = over; setOver(null); if (f && e.dataTransfer.files.length) api.drop(f.g.id, [...e.dataTransfer.files]); });

/* ------------------------------------------------------------------ keyboard */
let sel = -1;
function setSel(i) {
  document.querySelectorAll('.ic.key').forEach((b) => b.classList.remove('key'));
  sel = i;
  if (active && i >= 0) [...active.order(), active.plus][i]?.el.classList.add('key');
}
document.addEventListener('keydown', (e) => {
  if (!active) return;
  if (e.key === 'Escape') { if (active.q.t) hidePicker(); else close(); return; }
  if (active.q.t || e.target.tagName === 'INPUT') return;
  const n = active.g.items.length + (active.g.items.length < MAX ? 1 : 0), cols = active.openRect().cols;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  if (step) { setSel(sel < 0 ? 0 : clamp(sel + step, 0, n - 1)); e.preventDefault(); }
  if ((e.key === 'Enter' || e.key === ' ') && sel >= 0) { const ic = [...active.order(), active.plus][sel]; if (ic === active.plus) showPicker(active); else launch(active, ic); e.preventDefault(); }
});

/* ------------------------------------------------------------------ from the main side */
api.onIcons((map) => { for (const [k, u] of Object.entries(map)) gotIcon(k, u); });
api.onWallpaper((w) => useWallpaper(w));
api.onApps((a) => { apps = a; if (active && active.q.t) drawApps(); });
api.onState((s) => {
  const first = !folders.size, sized = s.size !== S.size || s.names !== S.names;
  S = s;
  const ids = new Set(s.groups.map((g) => g.id));
  for (const [id, f] of folders) if (!ids.has(id)) { if (active === f) { active = null; dim.to(0); } if (stay === f) stay = null; if (drag && drag.folder === f) { drag = null; down = null; document.body.style.cursor = ''; } f.destroy(); folders.delete(id); }
  for (const g of s.groups) { const f = folders.get(g.id); if (f) f.update(g); else { const n = new Folder(g); n.unplaced = true; folders.set(g.id, n); } }
  if (visitor) { const g = (s.all || []).find((x) => x.id === visitor.g.id); if (g) visitor.update(g); else { if (active === visitor) { active = null; dim.to(0); } visitor.destroy(); visitor = null; } }
  layout(first || sized);
  markApps();
  taskIconsSoon();
});
api.onOpen(({ id, from, pick, rename }) => {
  let f = folders.get(id);
  if (from || !f) {
    const g = (S.all || []).find((x) => x.id === id);
    if (!g) return;
    if (visitor && visitor.g.id === id && active === visitor) { visitor.p.t === 1 ? close() : open(visitor); return; }
    if (visitor) visitor.destroy();
    visitor = new Folder(g, from || { x: W / 2, y: H });
    f = visitor;
  }
  open(f, { pick, rename });
});
api.onClose(close);
api.onLowered(lowered);
addEventListener('resize', () => { sizeCanvas(); layout(true); });

sizeCanvas();
initGL();
api.ready();
