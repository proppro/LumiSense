import sharp from 'sharp';

/** Candidate tag v8 input layout, never selected by current v6 jobs.
 * Fits the entire upright photo into the print area; no detection, segmentation,
 * cropping, per-photo coordinates or extra model call. Same guide for every photo.
 */
export async function tagLayoutGuide(normalized: Buffer) {
  const width = 1728, height = 2304;
  const area = { left: 466, top: 728, width: 796, height: 1083 };
  const photo = await sharp(normalized, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(area.width, area.height, { fit: 'inside' })
    .removeAlpha()
    .jpeg({ quality: 94 })
    .toBuffer({ resolveWithObject: true });
  // A neutral placement guide, not the final artwork or a generated style reference.
  const paper = Buffer.from(`<svg width="1728" height="2304" xmlns="http://www.w3.org/2000/svg">
    <rect width="1728" height="2304" fill="#eeeae3"/>
    <path d="M522 196 H1206 L1416 406 V2040 Q1416 2096 1360 2096 H368 Q312 2096 312 2040 V406 Z" fill="#faf7f0"/>
    <circle cx="864" cy="340" r="61" fill="#ded8cb"/>
    <path d="M864 340 C838 270 803 180 825 87 C840 30 904 37 900 87 C896 150 845 234 864 340" fill="none" stroke="#b49a75" stroke-width="20" stroke-linecap="round"/>
  </svg>`);
  return sharp(paper).composite([{ input: photo.data,
    left: area.left + Math.floor((area.width - photo.info.width) / 2),
    top: area.top + Math.floor((area.height - photo.info.height) / 2),
  }]).jpeg({ quality: 94 }).toBuffer();
}
