export type ImageMediaType = 'image/png' | 'image/jpeg';

export interface CheckedImage {
  base64: string;
  mediaType: ImageMediaType;
  bytes: number;
}

export class ImageRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageRejected';
  }
}

const MAX_SIDE = 4096;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Accepts a PNG or JPEG data URL (or bare base64) and verifies what is actually inside:
 * the decoded size, the magic bytes, and for PNG the pixel dimensions.
 */
export function checkImage(input: string, maxBytes: number): CheckedImage {
  const base64 = input.replace(/^data:image\/(?:png|jpeg);base64,/, '');
  if (!BASE64.test(base64) || base64.length % 4 !== 0) {
    throw new ImageRejected('image must be base64 encoded');
  }

  const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (bytes > maxBytes) throw new ImageRejected(`image is larger than ${maxBytes} bytes`);

  const head = Buffer.from(base64.slice(0, 64), 'base64');
  if (head.length >= 24 && head.readUInt32BE(0) === 0x89504e47) {
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    if (width < 8 || height < 8 || width > MAX_SIDE || height > MAX_SIDE) {
      throw new ImageRejected('image dimensions are out of range');
    }
    return { base64, mediaType: 'image/png', bytes };
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { base64, mediaType: 'image/jpeg', bytes };
  }
  throw new ImageRejected('image must be a PNG or JPEG');
}
