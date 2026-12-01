/**
 * Plan #4 r3: structure-validate PNG/JPEG/WEBP uploads, then decode and
 * re-encode every accepted picture with sharp so every chunk and segment is
 * dropped (custom PNG chunks, tEXt/iTXt/eXIf, WEBP extras, JPEG APPn/COM,
 * and any bytes in the entropy stream before EOI). sharp.rotate() with no
 * argument applies EXIF Orientation to the pixels and then strips the tag,
 * so phone photos store upright. Metadata is not copied. Output stays in
 * the same format: PNG lossless (compressionLevel 9), JPEG quality 90, WEBP quality 90 or lossless when the source has a VP8L chunk.
 * If decode or re-encode fails, the upload is rejected (415). Never logs
 * file contents. sharp must be packed with its linux-x64 binaries (see
 * netlify.toml external_node_modules).
 */
import { crc32 } from "node:zlib";
import sharp from "sharp";

export const SANITIZE_ENCODER = "sharp";
export const SANITIZE_JPEG_QUALITY = 90;

export const PNG_ERR = "That file isn't a real PNG picture. Save it again as PNG and retry.";
export const JPEG_ERR = "That file isn't a real JPEG picture. Save it again as JPEG and retry.";
export const WEBP_ERR = "That file isn't a real WEBP picture. Save it again as WEBP and retry.";

const HTML_RE = /<\s*(?:html|script|iframe|svg|body|head|img|link|meta|style|object|embed|form|xhtml)[\s>/]/i;
const JS_RE = /javascript\s*:|on(?:error|load|click|mouseover)\s*=/i;

function hasHtmlOrScript(buf) {
  if (!buf || !buf.length) return false;
  const s = Buffer.isBuffer(buf) ? buf.toString("latin1") : Buffer.from(buf).toString("latin1");
  return HTML_RE.test(s) || JS_RE.test(s);
}

function errFor(ext) {
  if (ext === "png") return PNG_ERR;
  if (ext === "jpg" || ext === "jpeg") return JPEG_ERR;
  return WEBP_ERR;
}

export function isPng(b) {
  return (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  );
}

export function isJpeg(b) {
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

export function isWebp(b) {
  return (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  );
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Ancillary / metadata chunks to drop when sanitizing. Visual and critical
// chunks (IHDR, PLTE, IDAT, IEND, tRNS, gAMA, cHRM, sRGB, iCCP, sBIT, pHYs,
// bKGD, acTL, fcTL, fdAT) are kept.
const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME", "dSIG", "sPLT", "hIST", "eXif"]);

function parsePng(buf) {
  if (!isPng(buf)) return { error: PNG_ERR };
  const chunks = [];
  let i = 8;
  let sawIHDR = false;
  let sawIDAT = false;
  let sawIEND = false;
  while (i + 12 <= buf.length) {
    const length = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString("latin1");
    if (!/^[A-Za-z]{4}$/.test(type)) return { error: PNG_ERR };
    if (i + 12 + length > buf.length) return { error: PNG_ERR };
    const data = buf.subarray(i + 8, i + 8 + length);
    const crcGot = buf.readUInt32BE(i + 8 + length);
    const crcWant = crc32(buf.subarray(i + 4, i + 8 + length)) >>> 0;
    if (crcGot !== crcWant) return { error: PNG_ERR };
    if (chunks.length === 0 && type !== "IHDR") return { error: PNG_ERR };
    if (type === "IHDR") {
      if (length !== 13 || sawIHDR) return { error: PNG_ERR };
      const width = data.readUInt32BE(0);
      const height = data.readUInt32BE(4);
      if (!width || !height) return { error: PNG_ERR };
      sawIHDR = true;
    }
    if (type === "IDAT") sawIDAT = true;
    if (type === "IEND") {
      if (length !== 0) return { error: PNG_ERR };
      sawIEND = true;
      chunks.push({ type, data, start: i, end: i + 12 + length });
      i += 12 + length;
      break;
    }
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      if (hasHtmlOrScript(data)) return { error: PNG_ERR };
    }
    chunks.push({ type, data, start: i, end: i + 12 + length });
    i += 12 + length;
  }
  if (!sawIHDR || !sawIDAT || !sawIEND) return { error: PNG_ERR };
  if (i < buf.length) return { error: PNG_ERR }; // trailing bytes after IEND (polyglot)
  return { chunks, end: i };
}

function writePng(chunks) {
  const parts = [PNG_SIG];
  for (const c of chunks) {
    const type = Buffer.from(c.type, "latin1");
    const data = c.data;
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
    parts.push(len, type, data, crc);
  }
  return Buffer.concat(parts);
}

function parseJpeg(buf) {
  if (!isJpeg(buf) || buf.length < 4) return { error: JPEG_ERR };
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return { error: JPEG_ERR };
  const segments = [{ marker: 0xd8, start: 0, end: 2, data: buf.subarray(0, 2) }];
  let i = 2;
  let sawSOF = false;
  let sawSOS = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return { error: JPEG_ERR };
    while (i < buf.length && buf[i] === 0xff) i++;
    if (i >= buf.length) return { error: JPEG_ERR };
    const marker = buf[i];
    i++;
    if (marker === 0xd9) {
      segments.push({ marker, start: i - 2, end: i, data: buf.subarray(i - 2, i) });
      if (!sawSOF || !sawSOS) return { error: JPEG_ERR };
      if (i < buf.length) return { error: JPEG_ERR }; // trailing after EOI
      return { segments, end: i };
    }
    if (marker === 0xd8) return { error: JPEG_ERR };
    // RST / TEM have no length, and must not appear outside entropy.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return { error: JPEG_ERR };
    if (i + 2 > buf.length) return { error: JPEG_ERR };
    const seglen = buf.readUInt16BE(i);
    if (seglen < 2 || i + seglen > buf.length) return { error: JPEG_ERR };
    const data = buf.subarray(i + 2, i + seglen);
    const start = i - 2; // includes FF marker
    if (marker === 0xfe && hasHtmlOrScript(data)) return { error: JPEG_ERR };
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      sawSOF = true;
    }
    if (marker === 0xda) {
      // Entropy-coded data follows the SOS header, until EOI.
      let j = i + seglen;
      let eoi = -1;
      while (j < buf.length) {
        if (buf[j] !== 0xff) {
          j++;
          continue;
        }
        let k = j;
        while (k < buf.length && buf[k] === 0xff) k++;
        if (k >= buf.length) return { error: JPEG_ERR };
        const m = buf[k];
        if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) {
          j = k + 1;
          continue;
        }
        if (m === 0xd9) {
          eoi = k + 1;
          break;
        }
        return { error: JPEG_ERR };
      }
      if (eoi < 0) return { error: JPEG_ERR };
      sawSOS = true;
      segments.push({ marker, start, end: eoi, data: buf.subarray(start, eoi) });
      if (eoi < buf.length) return { error: JPEG_ERR };
      return { segments, end: eoi };
    }
    segments.push({ marker, start, end: i + seglen, data: buf.subarray(start, i + seglen) });
    i += seglen;
  }
  return { error: JPEG_ERR };
}

function writeJpeg(segments) {
  return Buffer.concat(segments.map((s) => s.data));
}

function shouldDropJpegMarker(marker) {
  // APP1 EXIF/XMP, APP13 IPTC/Photoshop IRB, COM comments.
  return marker === 0xe1 || marker === 0xed || marker === 0xfe;
}

function readU32LE(buf, off) {
  return buf.readUInt32LE(off);
}

function parseWebp(buf) {
  if (!isWebp(buf) || buf.length < 20) return { error: WEBP_ERR };
  const riffSize = readU32LE(buf, 4);
  const declaredEnd = 8 + riffSize;
  if (declaredEnd > buf.length) return { error: WEBP_ERR };
  if (buf.length > declaredEnd) return { error: WEBP_ERR }; // trailing after RIFF end
  const chunks = [];
  let i = 12;
  let sawBitstream = false;
  while (i + 8 <= declaredEnd) {
    const id = buf.subarray(i, i + 4).toString("latin1");
    const size = readU32LE(buf, i + 4);
    const dataStart = i + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > declaredEnd) return { error: WEBP_ERR };
    const data = buf.subarray(dataStart, dataEnd);
    const pad = size & 1;
    const end = dataEnd + pad;
    if (end > declaredEnd) return { error: WEBP_ERR };
    if ((id === "EXIF" || id === "XMP ") && hasHtmlOrScript(data)) return { error: WEBP_ERR };
    if (id === "VP8 " || id === "VP8L" || id === "ANMF") sawBitstream = true;
    chunks.push({ id, data, start: i, end });
    i = end;
  }
  if (i !== declaredEnd) return { error: WEBP_ERR };
  if (!sawBitstream) return { error: WEBP_ERR };
  return { chunks, riffSize, end: declaredEnd };
}

function writeWebp(chunks) {
  // VP8X flags: bit 3 = EXIF, bit 4 = XMP. Clear them if those chunks were dropped.
  const kept = chunks.map((c) => {
    if (c.id !== "VP8X" || c.data.length < 1) return c;
    const data = Buffer.from(c.data);
    const hasExif = chunks.some((x) => x.id === "EXIF");
    const hasXmp = chunks.some((x) => x.id === "XMP ");
    if (!hasExif) data[0] = data[0] & ~(1 << 3);
    if (!hasXmp) data[0] = data[0] & ~(1 << 4);
    return { id: c.id, data };
  });
  const payload = [];
  for (const c of kept) {
    const id = Buffer.from(c.id, "latin1");
    const size = Buffer.alloc(4);
    size.writeUInt32LE(c.data.length);
    payload.push(id, size, c.data);
    if (c.data.length & 1) payload.push(Buffer.from([0]));
  }
  const body = Buffer.concat(payload);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0);
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8);
  return Buffer.concat([header, body]);
}

/**
 * Structure-validate an image. Rejects truncated files and any bytes after the
 * image end marker (PNG IEND, JPEG EOI, WEBP RIFF size), including HTML/script polyglots.
 * Returns { error } or { ok: true }.
 */
export function validateImage(ext, buf) {
  const kind = ext === "jpeg" ? "jpg" : ext;
  if (kind === "png") {
    const p = parsePng(buf);
    return p.error ? { error: p.error } : { ok: true };
  }
  if (kind === "jpg") {
    const p = parseJpeg(buf);
    return p.error ? { error: p.error } : { ok: true };
  }
  if (kind === "webp") {
    const p = parseWebp(buf);
    return p.error ? { error: p.error } : { ok: true };
  }
  return { error: errFor(ext) };
}

/**
 * Validate structure first (trailing polyglots, over-declared WEBP, and
 * other malformed files stay 415), then decode, apply EXIF Orientation,
 * and re-encode. Only the re-encoded buffer is returned. Returns
 * { error } or { buffer, changed, encoder, width, height, format }.
 */
export async function sanitizeImage(ext, buf) {
  const kind = ext === "jpeg" ? "jpg" : ext;
  const v = validateImage(kind, buf);
  if (v.error) return { error: v.error };
  try {
    const pipeline = sharp(buf, { failOn: "error", limitInputPixels: 268402689 }).rotate();
    let out;
    if (kind === "png") {
      out = await pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
    } else if (kind === "jpg") {
      out = await pipeline.jpeg({ quality: SANITIZE_JPEG_QUALITY }).toBuffer();
    } else if (kind === "webp") {
      const parsed = parseWebp(buf);
      const lossless = !parsed.error && parsed.chunks.some((c) => c.id === "VP8L");
      out = await pipeline.webp(lossless ? { lossless: true, effort: 4 } : { quality: 90, effort: 4 }).toBuffer();
    } else {
      return { error: errFor(ext) };
    }
    const again = validateImage(kind, out);
    if (again.error) return { error: errFor(kind) };
    const meta = await sharp(out).metadata();
    const want = kind === "jpg" ? "jpeg" : kind;
    if (meta.format !== want || !meta.width || !meta.height) return { error: errFor(kind) };
    return {
      buffer: out,
      changed: true,
      encoder: SANITIZE_ENCODER,
      width: meta.width,
      height: meta.height,
      format: meta.format,
    };
  } catch {
    return { error: errFor(kind) };
  }
}

/** True if a JPEG still contains an APP1 EXIF segment with a GPS IFD pointer. */
export function jpegHasGpsExif(buf) {
  const p = parseJpeg(buf);
  if (p.error) return false;
  for (const s of p.segments) {
    if (s.marker !== 0xe1) continue;
    const body = s.data.subarray(4); // skip FF E1 len
    if (body.length < 10) continue;
    if (body.subarray(0, 6).toString("latin1") !== "Exif\u0000\u0000") continue;
    const tiff = body.subarray(6);
    if (tiff.length < 8) continue;
    const le = tiff[0] === 0x49 && tiff[1] === 0x49;
    const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
    if (!le && !be) continue;
    const u16 = (off) => (le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off));
    const u32 = (off) => (le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off));
    const ifd0 = u32(4);
    if (ifd0 + 2 > tiff.length) continue;
    const n = u16(ifd0);
    for (let k = 0; k < n; k++) {
      const off = ifd0 + 2 + k * 12;
      if (off + 12 > tiff.length) break;
      if (u16(off) === 0x8825) return true;
    }
  }
  return false;
}

export { hasHtmlOrScript, parsePng, parseJpeg, parseWebp };
