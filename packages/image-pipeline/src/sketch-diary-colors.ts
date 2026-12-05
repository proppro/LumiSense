type Color = {
  red: number;
  green: number;
  blue: number;
  hue: number;
};

const hueBins = 24;
const binWidth = 360 / hueBins;

function hue(red: number, green: number, blue: number) {
  const light = Math.max(red, green, blue);
  const chroma = light - Math.min(red, green, blue);
  if (chroma < 24 || light < 65) return undefined;
  let angle = (red - green) / chroma + 4;
  if (light === red) angle = (green - blue) / chroma;
  else if (light === green) angle = (blue - red) / chroma + 2;
  return (angle * 60 + 360) % 360;
}

function dominantColor(data: Buffer, width: number, [start, end]: [number, number], minShare: number): Color | undefined {
  const bins = Array.from({ length: hueBins }, () => ({ count: 0, red: 0, green: 0, blue: 0 }));
  let ink = 0;
  for (let y = start; y < end; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * 3;
      const red = data[i], green = data[i + 1], blue = data[i + 2];
      if (Math.min(red, green, blue) > 235) continue;
      ink++;
      const angle = hue(red, green, blue);
      if (angle === undefined) continue;
      const bin = bins[Math.floor(angle / binWidth)];
      bin.count++;
      bin.red += red;
      bin.green += green;
      bin.blue += blue;
    }
  }
  let best = 0;
  let bestBins = bins.slice(0, 0);
  for (let i = 0; i < hueBins; i++) {
    const neighbors = [bins[(i + hueBins - 1) % hueBins], bins[i], bins[(i + 1) % hueBins]];
    const count = neighbors.reduce((sum, bin) => sum + bin.count, 0);
    if (count <= best) continue;
    best = count;
    bestBins = neighbors;
  }
  if (best < 12 || best < ink * minShare) return undefined;
  const average = (channel: 'red' | 'green' | 'blue') =>
    bestBins.reduce((sum, bin) => sum + bin[channel], 0) / best;
  const red = average('red'), green = average('green'), blue = average('blue');
  const angle = hue(red, green, blue);
  return angle === undefined ? undefined : { red, green, blue, hue: angle };
}

function hueDistance(first: number, second: number) {
  const distance = Math.abs(first - second);
  return Math.min(distance, 360 - distance);
}

/** Recolor the dominant lettering ink from the middle of the illustration's palette. */
export function harmonizeTitleInk(data: Buffer, width: number, title: [number, number], artwork: [number, number]) {
  const ink = dominantColor(data, width, title, 0.55);
  const inset = Math.floor((artwork[1] - artwork[0]) * 0.13);
  const accent = dominantColor(data, width, [artwork[0] + inset, artwork[1] - inset], 0.14);
  if (!ink || !accent || hueDistance(ink.hue, accent.hue) <= 12) return;

  const brightness = 0.2126 * accent.red + 0.7152 * accent.green + 0.0722 * accent.blue;
  const intensity = Math.min(1, 165 / brightness);
  const adjustment = [
    accent.red * intensity - ink.red,
    accent.green * intensity - ink.green,
    accent.blue * intensity - ink.blue,
  ];
  const inkChroma = Math.max(ink.red, ink.green, ink.blue) - Math.min(ink.red, ink.green, ink.blue);
  for (let y = title[0]; y < title[1]; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const red = data[i], green = data[i + 1], blue = data[i + 2];
      const angle = hue(red, green, blue);
      if (angle === undefined || hueDistance(angle, ink.hue) > 27) continue;
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      const strength = Math.min(1, chroma / inkChroma);
      for (let channel = 0; channel < 3; channel++) {
        const value = Math.round(data[i + channel] + adjustment[channel] * strength);
        data[i + channel] = Math.max(0, Math.min(255, value));
      }
    }
  }
}
