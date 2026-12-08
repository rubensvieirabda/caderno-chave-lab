export interface MagicBytesValidation {
  valid: boolean;
  format: 'image/png' | 'image/jpeg' | null;
  label: string;
}

/**
 * Valida a assinatura binária real (Magic Bytes) de arquivos PNG ou JPEG,
 * bloqueando SVG, HTML, XML, scripts ou containers adulterados.
 */
export function validateImageMagicBytes(bytes: Uint8Array): MagicBytesValidation {
  const headAscii = Array.from(bytes.slice(0, 64))
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ''))
    .join('')
    .toLowerCase();

  const isSvgOrText =
    headAscii.includes('<svg') ||
    headAscii.includes('<?xml') ||
    headAscii.includes('<html') ||
    headAscii.includes('<script');

  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;

  const isJpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;

  if (isSvgOrText || (!isPng && !isJpeg)) {
    return { valid: false, format: null, label: 'INVALID' };
  }

  return isPng
    ? { valid: true, format: 'image/png', label: 'PNG (89 50 4E 47)' }
    : { valid: true, format: 'image/jpeg', label: 'JPEG (FF D8 FF)' };
}
