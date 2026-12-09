// Removes the information stored inside a picture or video next to the picture itself:
// AI-generator tags and prompts, C2PA "content credentials", EXIF (camera, GPS, dates),
// XMP and IPTC. Nothing is re-encoded, so the picture and sound stay exactly the same.
// (A watermark woven into the pixels themselves, like Google's SynthID, is part of the
// picture and is not touched.)
'use strict';

const KINDS = {
  '.jpg': 'jpeg', '.jpeg': 'jpeg', '.jfif': 'jpeg',
  '.png': 'png', '.webp': 'webp',
  '.mp4': 'bmff', '.mov': 'bmff', '.m4v': 'bmff', '.3gp': 'bmff',
  '.webm': 'ebml', '.mkv': 'ebml',
};
const kindOf = (file) => KINDS[require('path').extname(file).toLowerCase()] || null;

// ---------------------------------------------------------------- JPEG
// Kept: JFIF (APP0), colour profile (APP2 ICC_PROFILE), Adobe colour info (APP14) and the
// picture. Gone: EXIF + XMP (APP1), C2PA / JUMBF (APP11), IPTC (APP13), comments, the rest.
function exifOrientation(seg) {   // seg: APP1 payload after "Exif\0\0"
  try {
    const le = seg.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? seg.readUInt16LE(o) : seg.readUInt16BE(o));
    const u32 = (o) => (le ? seg.readUInt32LE(o) : seg.readUInt32BE(o));
    const ifd = u32(4);
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) return u16(e + 8);
    }
  } catch { /* broken EXIF */ }
  return 1;
}
// An EXIF block holding nothing but the orientation, so a turned photo still shows upright.
function orientationOnly(o) {
  const b = Buffer.alloc(2 + 2 + 6 + 8 + 2 + 12 + 4);
  let p = 0;
  b.writeUInt16BE(0xffe1, p); p += 2;
  b.writeUInt16BE(b.length - 2, p); p += 2;
  b.write('Exif\0\0', p, 'latin1'); p += 6;
  b.write('MM', p, 'latin1'); b.writeUInt16BE(42, p + 2); b.writeUInt32BE(8, p + 4); p += 8;
  b.writeUInt16BE(1, p); p += 2;
  b.writeUInt16BE(0x0112, p); b.writeUInt16BE(3, p + 2); b.writeUInt32BE(1, p + 4); b.writeUInt16BE(o, p + 8); p += 12;
  b.writeUInt32BE(0, p);
  return b;
}
function cleanJpeg(buf) {
  if (buf.readUInt16BE(0) !== 0xffd8) throw new Error('Not a JPEG picture');
  const out = [buf.subarray(0, 2)];
  const removed = new Set();
  let orient = 1;
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) throw new Error('Broken JPEG');
    const m = buf[p + 1];
    if (m === 0xff) { p++; continue; }   // fill byte
    if (m === 0xda) { out.push(buf.subarray(p)); p = buf.length; break; }   // picture data to the end
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { out.push(buf.subarray(p, p + 2)); p += 2; continue; }
    const len = buf.readUInt16BE(p + 2);
    const seg = buf.subarray(p, p + 2 + len);
    const body = seg.subarray(4);
    const id = body.toString('latin1', 0, 14);
    let keep = true;
    if (m === 0xe1) {
      keep = false;
      if (id.startsWith('Exif')) { removed.add('EXIF'); const o = exifOrientation(body.subarray(6)); if (o >= 2 && o <= 8) orient = o; }
      else removed.add('XMP');
    } else if (m === 0xe2) { keep = id.startsWith('ICC_PROFILE'); if (!keep) removed.add('extra data'); }
    else if (m === 0xeb) { keep = false; removed.add('C2PA content credentials'); }
    else if (m === 0xed) { keep = false; removed.add('IPTC'); }
    else if (m === 0xfe) { keep = false; removed.add('comment'); }
    else if (m >= 0xe3 && m <= 0xef && m !== 0xee) { keep = false; removed.add('extra data'); }
    if (keep) out.push(seg);
    p += 2 + len;
  }
  if (orient !== 1) out.splice(1, 0, orientationOnly(orient));
  return { data: Buffer.concat(out), removed: [...removed] };
}

// ---------------------------------------------------------------- PNG
// Only the chunks that draw the picture (and its colours / animation) are kept: text chunks
// (where AI tools write the prompt and settings), EXIF, C2PA (caBX) and the rest go.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'cICP', 'mDCv', 'cLLi', 'acTL', 'fcTL', 'fdAT']);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function cleanPng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('Not a PNG picture');
  const out = [PNG_SIG];
  const removed = new Set();
  let p = 8;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const end = p + 12 + len;
    if (end > buf.length) throw new Error('Broken PNG');
    if (PNG_KEEP.has(type)) out.push(buf.subarray(p, end));
    else removed.add(type === 'caBX' ? 'C2PA content credentials' : type === 'eXIf' ? 'EXIF' : /^[tzi]TXt$/.test(type) ? 'text (prompt / settings)' : 'extra data');
    p = end;
    if (type === 'IEND') break;
  }
  return { data: Buffer.concat(out), removed: [...removed] };
}

// ---------------------------------------------------------------- WebP
function cleanWebp(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') throw new Error('Not a WebP picture');
  const keep = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
  const out = [];
  const removed = new Set();
  let p = 12;
  while (p + 8 <= buf.length) {
    const type = buf.toString('latin1', p, p + 4);
    const len = buf.readUInt32LE(p + 4);
    const end = p + 8 + len + (len & 1);
    if (keep.has(type)) out.push(Buffer.from(buf.subarray(p, Math.min(end, buf.length))));
    else removed.add(type === 'EXIF' ? 'EXIF' : type === 'XMP ' ? 'XMP' : type === 'C2PA' ? 'C2PA content credentials' : 'extra data');
    p = end;
  }
  const x = out.find((c) => c.toString('latin1', 0, 4) === 'VP8X');
  if (x) x[8] &= ~0x0c;   // no EXIF / XMP any more
  const body = Buffer.concat(out);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return { data: Buffer.concat([head, body]), removed: [...removed] };
}

// Videos can be gigabytes: they are copied as they are, then only the few bytes of the
// metadata are overwritten in the copy (read and written through a file handle).
const fs = require('fs');
function fileIO(fd) {
  const size = fs.fstatSync(fd).size;
  const read = (pos, len) => { const b = Buffer.alloc(Math.max(0, Math.min(len, size - pos))); if (b.length) fs.readSync(fd, b, 0, b.length, pos); return b; };
  const write = (pos, b) => fs.writeSync(fd, b, 0, b.length, pos);
  const zero = (pos, len) => { const chunk = Buffer.alloc(Math.min(len, 1 << 20)); for (let p = pos, end = pos + len; p < end; p += chunk.length) write(p, chunk.subarray(0, Math.min(chunk.length, end - p))); };
  return { size, read, write, zero };
}

// ---------------------------------------------------------------- MP4 / MOV
// Metadata boxes (udta: tags, encoder, location; meta: item list; uuid: XMP and C2PA) are
// turned into "free" (empty) boxes of the same size, so nothing else in the file moves and
// the video and sound need no changes at all.
const BMFF_DIVE = new Set(['moov', 'trak', 'mdia', 'minf']);
function cleanBmff(io) {
  const removed = new Set();
  if (io.read(4, 4).toString('latin1') !== 'ftyp') throw new Error('Not an MP4 / MOV video');
  const walk = (from, to, depth) => {
    let p = from;
    while (p + 8 <= to) {
      const h = io.read(p, 32);
      let size = h.readUInt32BE(0);
      const type = h.toString('latin1', 4, 8);
      let head = 8;
      if (size === 1) { size = Number(h.readBigUInt64BE(8)); head = 16; }
      else if (size === 0) size = to - p;
      if (size < head || p + size > to) break;
      if (type === 'udta' || type === 'uuid' || type === 'XMP_' || (type === 'meta' && depth > 0)) {
        let what = 'tags';
        if (type === 'uuid') {
          const u = h.toString('hex', head, head + 16);
          what = u === 'd8fec3d61b0e483c92975828877ec481' ? 'C2PA content credentials' : u === 'be7acfcb97a942e89c71999491e3afac' ? 'XMP' : 'extra data';
        }
        removed.add(what);
        io.write(p + 4, Buffer.from('free', 'latin1'));
        io.zero(p + head, size - head);
      } else if (BMFF_DIVE.has(type)) walk(p + head, p + size, depth + 1);
      p += size;
    }
  };
  walk(0, io.size, 0);
  return [...removed];
}

// ---------------------------------------------------------------- WebM / MKV
// Tags and attachments (cover pictures, notes) become Void elements of the same size.
function vint(io, p, isId) {
  const h = io.read(p, 8);
  if (!h.length) throw new Error('Broken WebM / MKV');
  const b = h[0];
  let n = 1;
  while (n <= 8 && !(b & (0x80 >> (n - 1)))) n++;
  if (n > 8) throw new Error('Broken WebM / MKV');
  let v = isId ? b : b & (0xff >> n);
  for (let i = 1; i < n; i++) v = v * 256 + h[i];
  return { v, n, unknown: !isId && v === 2 ** (7 * n) - 1 };
}
function cleanEbml(io) {
  const removed = new Set();
  const voidOut = (p, total) => {
    // ID 0xEC, its size (1 byte when small, else 8), then zeros: the same total length as
    // what it replaces.
    io.zero(p, total);
    if (total - 2 < 127) { io.write(p, Buffer.from([0xec, 0x80 | (total - 2)])); return; }
    const h = Buffer.alloc(9);
    h[0] = 0xec; h[1] = 0x01;
    const size = total - 9;
    for (let i = 0; i < 7; i++) h[2 + i] = Math.floor(size / 256 ** (6 - i)) % 256;
    io.write(p, h);
  };
  if (vint(io, 0, true).v !== 0x1a45dfa3) throw new Error('Not a WebM / MKV video');
  let p = 0;
  while (p < io.size) {
    const id = vint(io, p, true);
    const sz = vint(io, p + id.n, false);
    const head = id.n + sz.n;
    if (id.v === 0x18538067) {   // Segment: look through its children
      const end = sz.unknown ? io.size : Math.min(io.size, p + head + sz.v);
      let q = p + head;
      while (q < end) {
        const cid = vint(io, q, true);
        const csz = vint(io, q + cid.n, false);
        const total = cid.n + csz.n + (csz.unknown ? end - q - cid.n - csz.n : csz.v);
        if ((cid.v === 0x1254c367 || cid.v === 0x1941a469) && total >= 2) {   // Tags, Attachments
          removed.add(cid.v === 0x1254c367 ? 'tags' : 'attachments');
          voidOut(q, total);
        } else if (cid.v === 0x1549a966 && !csz.unknown) {   // Info: its Title
          for (let r = q + cid.n + csz.n; r < q + total;) {
            const iid = vint(io, r, true);
            const isz = vint(io, r + iid.n, false);
            const itotal = iid.n + isz.n + isz.v;
            if (isz.unknown || itotal < 2) break;
            if (iid.v === 0x7ba9) { removed.add('title'); voidOut(r, itotal); }
            r += itotal;
          }
        }
        if (csz.unknown) break;
        q += total;
      }
    }
    if (sz.unknown) break;
    p += head + sz.v;
  }
  return [...removed];
}

// (async: copying a big video must not freeze the notch.)
// Writes a cleaned copy of `file` to `out` (never touching `file`). Returns what was removed.
async function cleanFile(file, out) {
  const kind = kindOf(file);
  if (!kind) throw new Error('Only pictures (JPG, PNG, WebP) and videos (MP4, MOV, WebM, MKV)');
  const tmp = out + '.isle-tmp';
  try {
    let removed;
    if (kind === 'bmff' || kind === 'ebml') {
      await fs.promises.copyFile(file, tmp);
      const fd = fs.openSync(tmp, 'r+');
      try { removed = (kind === 'bmff' ? cleanBmff : cleanEbml)(fileIO(fd)); } finally { fs.closeSync(fd); }
    } else {
      const r = { jpeg: cleanJpeg, png: cleanPng, webp: cleanWebp }[kind](await fs.promises.readFile(file));
      await fs.promises.writeFile(tmp, r.data);
      removed = r.removed;
    }
    await fs.promises.rename(tmp, out);   // only now: a failure never leaves a half-written file at `out`
    return removed;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* not there */ }
    throw e;
  }
}

module.exports = { kindOf, cleanFile };
