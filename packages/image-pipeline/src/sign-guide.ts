import sharp from 'sharp';

/** Fits the complete photo inside the main diamond while preserving the original aspect ratio. */
export async function signGuide(normalized: Buffer) {
  const width = 1728;
  const height = 2304;
  const scale = width / 600;
  const metadata = await sharp(normalized).metadata();
  if (!metadata.width || !metadata.height) throw Error('Normalized photo dimensions missing');
  const fit = 272 * scale / (metadata.width + metadata.height);
  const photo = await sharp(normalized)
    .resize(Math.max(1, Math.floor(metadata.width * fit)), Math.max(1, Math.floor(metadata.height * fit)), { fit: 'inside' })
    .jpeg({ quality: 94 })
    .toBuffer({ resolveWithObject: true });
  const guide = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 600 800">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#9cbee0"/><stop offset="1" stop-color="#d7e9f7"/></linearGradient></defs>
    <rect width="600" height="800" fill="url(#sky)"/>
    <rect x="198" y="0" width="24" height="800" fill="#8f999d"/>
    <path d="M210 198 L360 348 L210 498 L60 348 Z" fill="#f5bf36" stroke="#24221e" stroke-width="6" stroke-linejoin="round"/>
    <rect x="97" y="516" width="226" height="60" rx="5" fill="#f5bf36" stroke="#24221e" stroke-width="5"/>
  </svg>`);
  return sharp(guide).composite([{
    input: photo.data,
    left: Math.round(210 * scale - photo.info.width / 2),
    top: Math.round(348 * scale - photo.info.height / 2),
  }]).jpeg({ quality: 94 }).toBuffer();
}
