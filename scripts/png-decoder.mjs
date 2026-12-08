import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodificador PNG puro em Node.js (suporta 8-bit Grayscale, RGB, Grayscale+Alpha,
 * RGBA e paleta indexada, sem dependências externas).
 */
export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Assinatura PNG inválida.');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;
    const chunk = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(`PNG não suportado (bitDepth=${bitDepth}, interlace=${interlace}).`);
      }
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = channelsMap[colorType];
  if (!bpp) throw new Error(`ColorType PNG não suportado: ${colorType}`);

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const raw = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = inflated[rowStart];
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = inflated[rowStart + 1 + x];
      const left = x >= bpp ? raw[dstOff + x - bpp] : 0;
      const up = y > 0 ? raw[prevOff + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[prevOff + x - bpp] : 0;

      let recon = val;
      if (filterType === 1) recon = (val + left) & 0xff;
      else if (filterType === 2) recon = (val + up) & 0xff;
      else if (filterType === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      raw[dstOff + x] = recon;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++) {
    if (colorType === 6) {
      // Compõe alfa sobre fundo branco (papel)
      const a = raw[p + 3] / 255;
      rgba[i * 4] = Math.round(raw[p] * a + 255 * (1 - a));
      rgba[i * 4 + 1] = Math.round(raw[p + 1] * a + 255 * (1 - a));
      rgba[i * 4 + 2] = Math.round(raw[p + 2] * a + 255 * (1 - a));
      rgba[i * 4 + 3] = 255;
      p += 4;
    } else if (colorType === 2) {
      rgba[i * 4] = raw[p];
      rgba[i * 4 + 1] = raw[p + 1];
      rgba[i * 4 + 2] = raw[p + 2];
      rgba[i * 4 + 3] = 255;
      p += 3;
    } else if (colorType === 0) {
      const g = raw[p++];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    } else if (colorType === 4) {
      const g = raw[p];
      const a = raw[p + 1] / 255;
      const comp = Math.round(g * a + 255 * (1 - a));
      rgba[i * 4] = comp;
      rgba[i * 4 + 1] = comp;
      rgba[i * 4 + 2] = comp;
      rgba[i * 4 + 3] = 255;
      p += 2;
    } else if (colorType === 3 && palette) {
      const idx = raw[p++] * 3;
      rgba[i * 4] = palette[idx];
      rgba[i * 4 + 1] = palette[idx + 1];
      rgba[i * 4 + 2] = palette[idx + 2];
      rgba[i * 4 + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Codificador PNG 8-bit grayscale puro em Node.js (para alimentar tesseract.js offline sem DOM/Canvas).
 */
export function encodeGrayPng(gray, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (width + 1);
    raw[dst] = 0; // filter None
    const src = y * width;
    for (let x = 0; x < width; x++) {
      raw[dst + 1 + x] = gray[src + x];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
