import type { GradientBackground } from "../../api";
import { avatarTone, avatarToneColors } from "../../messaging/presentation";

type Hsl = [hue: number, saturation: number, lightness: number];
type Rgb = [red: number, green: number, blue: number];

function rgb(hex: string): Rgb {
  return [1, 3, 5].map((index) =>
    parseInt(hex.slice(index, index + 2), 16),
  ) as Rgb;
}

function hex(channels: Rgb) {
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

function toHsl(color: string): Hsl {
  const [r, g, b] = rgb(color).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (!delta) return [0, 0, lightness * 100];
  const hue =
    max === r
      ? (g - b) / delta
      : max === g
        ? 2 + (b - r) / delta
        : 4 + (r - g) / delta;
  return [
    (hue * 60 + 360) % 360,
    (delta / (1 - Math.abs(2 * lightness - 1))) * 100,
    lightness * 100,
  ];
}

function fromHsl([hue, saturation, lightness]: Hsl) {
  const h = ((hue % 360) + 360) % 360;
  const s = Math.min(100, Math.max(0, saturation)) / 100;
  const l = Math.min(100, Math.max(0, lightness)) / 100;
  const amplitude = s * Math.min(l, 1 - l);
  const channel = (offset: number) => {
    const k = (offset + h / 30) % 12;
    return 255 * (l - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return hex([channel(0), channel(8), channel(4)]);
}

function distance(first: Rgb, second: Rgb) {
  return Math.hypot(
    first[0] - second[0],
    first[1] - second[1],
    first[2] - second[2],
  );
}

function companion(color: string) {
  const [hue, saturation, lightness] = toHsl(color);
  return fromHsl([
    hue + (saturation < 12 ? 215 : 34),
    Math.max(32, Math.min(76, saturation + 9)),
    lightness > 54
      ? Math.max(26, lightness - 24)
      : Math.min(78, lightness + 24),
  ]);
}

function gradient(
  colors: string[],
  angle = 90,
  format: GradientBackground["format"] = "linear",
): GradientBackground {
  return { kind: "gradient", colors, format, angle };
}

export function sameGradient(
  first: GradientBackground,
  second: GradientBackground,
) {
  return (
    first.format === second.format &&
    first.angle === second.angle &&
    first.colors.length === second.colors.length &&
    first.colors.every(
      (color, index) =>
        color.toLowerCase() === second.colors[index].toLowerCase(),
    )
  );
}

export function gradientFromColor(color: string, angle: number) {
  return gradient([color, companion(color)], angle);
}

export function addGradientColor(value: GradientBackground) {
  if (value.colors.length >= 4) return value.colors;
  const colors = [...value.colors];
  const last = colors.at(-1)!;
  const neighbor = value.format === "corners" ? colors[0] : colors.at(-2)!;
  const first = rgb(neighbor);
  const second = rgb(last);
  const mixed =
    distance(first, second) < 24
      ? companion(last)
      : hex(
          first.map((channel, index) => (channel + second[index]) / 2) as Rgb,
        );
  colors.splice(
    value.format === "corners" ? colors.length : colors.length - 1,
    0,
    mixed,
  );
  return colors;
}

export function removeGradientColor(value: GradientBackground) {
  if (value.colors.length <= 2) return value.colors;
  const colors = [...value.colors];
  colors.splice(
    value.format === "corners" ? colors.length - 1 : colors.length - 2,
    1,
  );
  return colors;
}

export function randomGradient(random = Math.random) {
  const hue = Math.floor(random() * 360);
  const saturation = 44 + random() * 28;
  const shift = [26, 48, 105, 155][Math.floor(random() * 4)];
  const first = fromHsl([hue, saturation, 32 + random() * 14]);
  const last = fromHsl([hue + shift, saturation - 7, 62 + random() * 15]);
  const colors =
    random() < 0.4
      ? [first, fromHsl([hue + shift / 2, saturation, 53]), last]
      : [first, last];
  return gradient(colors, Math.floor(random() * 8) * 45);
}

export function randomColor(random = Math.random) {
  return fromHsl([
    Math.floor(random() * 360),
    48 + random() * 24,
    42 + random() * 18,
  ]);
}

// Группируем похожие пиксели уменьшенной копии, чтобы одиночные
// яркие пиксели и прозрачные края не задавали палитру целиком.
export function avatarGradients(pixels: Uint8ClampedArray) {
  const bins = new Map<number, { count: number; sum: Rgb }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const channels: Rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const key =
      (channels[0] >> 5) * 64 + (channels[1] >> 5) * 8 + (channels[2] >> 5);
    let bin = bins.get(key);
    if (!bin) {
      bin = { count: 0, sum: [0, 0, 0] };
      bins.set(key, bin);
    }
    bin.count++;
    for (let j = 0; j < 3; j++) bin.sum[j] += channels[j];
  }
  const total = [...bins.values()].reduce((sum, bin) => sum + bin.count, 0);
  const colors = [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .filter((bin, index) => index === 0 || bin.count >= total * 0.035)
    .map(({ count, sum }) => sum.map((value) => value / count) as Rgb);
  if (!colors.length) return [];
  const primary = hex(colors[0]);
  const secondary = colors.find((color) => distance(color, colors[0]) >= 72);
  const accent = secondary ? hex(secondary) : companion(primary);
  return matchingGradients(primary, accent);
}

export function initialsGradients(userId: string) {
  const tone = avatarToneColors[avatarTone(userId)];
  return matchingGradients(tone.fill, tone.ink);
}

function matchingGradients(primary: string, accent: string) {
  const [hue, saturation, lightness] = toHsl(primary);
  const [accentHue, accentSaturation] = toHsl(accent);
  return [
    { name: "цвета аватарки", value: gradient([primary, accent], 135) },
    {
      name: "мягкий",
      value: gradient(
        [
          fromHsl([hue, saturation * 0.65, 72]),
          fromHsl([accentHue, accentSaturation * 0.7, 88]),
        ],
        90,
      ),
    },
    {
      name: "тёмный",
      value: gradient(
        [
          fromHsl([hue, Math.max(25, saturation), Math.min(34, lightness)]),
          fromHsl([accentHue, Math.max(22, accentSaturation), 50]),
        ],
        135,
      ),
    },
    {
      name: "контрастный",
      value: gradient(
        [
          fromHsl([hue, Math.max(35, saturation), 30]),
          fromHsl([hue + 145, 54, 72]),
        ],
        45,
      ),
    },
    {
      name: "яркий",
      value: gradient(
        [
          fromHsl([hue, Math.min(100, saturation + 22), 44]),
          fromHsl([hue + 78, Math.max(58, accentSaturation + 8), 64]),
        ],
        120,
      ),
    },
    {
      name: "монохромный",
      value: gradient(
        [fromHsl([hue, saturation, 28]), fromHsl([hue, saturation * 0.8, 77])],
        90,
      ),
    },
  ];
}

export async function readAvatarGradients(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 40;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return avatarGradients(
      context.getImageData(0, 0, canvas.width, canvas.height).data,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
