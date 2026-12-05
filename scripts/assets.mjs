import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
const output = 'apps/miniprogram/src/assets';
await mkdir(output, { recursive: true });
// Extract only illustration regions; application text, buttons and system UI remain native.
await Promise.all([
  // Keep the generated transparent cutout as the source; never reconstruct
  // the homepage artwork by cropping a rectangular screenshot again.
  sharp('asses/generated/cover-cutout-source.png')
    // Remove transparent canvas only, then keep an explicit clear border for
    // the complete torn label and its shadow. No opaque artwork is cropped.
    .trim({ background: '#00000000', threshold: 0 })
    .resize({ width: 650 })
    .extend({ top: 10, bottom: 30, left: 10, right: 10, background: '#00000000' })
    .png({ compressionLevel: 9 })
    .toFile(output + '/cover-cutout.png'),
  sharp('asses/01_灵感_选择样式.png')
    .extract({ left: 83, top: 520, width: 369, height: 454 })
    .resize({ width: 420 })
    .jpeg({ quality: 88 })
    .toFile(output + '/watercolor.jpg'),
  sharp('asses/01_灵感_选择样式.png')
    .extract({ left: 83, top: 1040, width: 369, height: 454 })
    .resize({ width: 420 })
    .jpeg({ quality: 88 })
    .toFile(output + '/lineart.jpg'),
  // Styles 3–4 preview their Seedream style references until real sample works replace them.
  sharp('packages/providers/src/seedream/collage/style.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/collage.jpg'),
  sharp('packages/providers/src/seedream/doodle/style_street.jpg')
    .extract({ left: 0, top: 0, width: 548, height: 731 })
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/doodle.jpg'),
  sharp('packages/providers/src/seedream/blackboard/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/blackboard.jpg'),
  sharp('packages/providers/src/seedream/oilpaint/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/oilpaint.jpg'),
  sharp('packages/providers/src/seedream/tile/v6/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/tile.jpg'),
  sharp('packages/providers/src/seedream/newspaper/v3/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/newspaper.jpg'),
  sharp('packages/providers/src/seedream/gentle-sign/v13/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/gentle-sign.jpg'),
  sharp('packages/providers/src/seedream/comic-angel/v15/preview.jpg')
    .resize(420, 560, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 86 })
    .toFile(output + '/comic-angel.jpg'),
  sharp('packages/providers/src/seedream/red-masthead/v2/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/red-masthead.jpg'),
  sharp('packages/providers/src/seedream/sketch-diary/v6-1/preview-v6-10.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/sketch-diary.jpg'),
  sharp('packages/providers/src/seedream/sugar-rush/v5/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/sugar-rush.jpg'),
  sharp('packages/providers/src/seedream/geometric-storybook/v7/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/geometric-storybook.jpg'),
  sharp('packages/providers/src/seedream/tag/review-v6/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/tag.jpg'),
  sharp('packages/providers/src/seedream/crayon/preview.jpg')
    .resize({ width: 420 })
    .jpeg({ quality: 86 })
    .toFile(output + '/crayon.jpg'),
  sharp('asses/02_创作_上传照片.png')
    .extract({ left: 80, top: 864, width: 732, height: 458 })
    .resize({ width: 1000 })
    .jpeg({ quality: 90 })
    .toFile(output + '/photo.jpg'),
  sharp('asses/00_选定封面.png')
    .extract({ left: 10, top: 520, width: 833, height: 984 })
    .resize({ width: 780 })
    .jpeg({ quality: 88 })
    .toFile(output + '/cover.jpg'),
  sharp('asses/04_生成结果.png')
    .extract({ left: 78, top: 444, width: 38, height: 38 })
    .resize(120, 120)
    .jpeg({ quality: 84 })
    .toFile(output + '/paper.jpg'),
]);
console.log('Extracted design illustration assets');
