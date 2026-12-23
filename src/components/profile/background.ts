import type {
  Background,
  Banner,
  ColorBackground,
  GradientBackground,
} from "../../api";

export const DEFAULT_BACKGROUND: ColorBackground = {
  kind: "color",
  color: "#656bd1",
};
export const DEFAULT_GRADIENT: GradientBackground = {
  kind: "gradient",
  colors: ["#656bd1", "#eeacc3"],
  format: "linear",
  angle: 90,
};
export const DEFAULT_QR_BACKGROUND: GradientBackground = {
  ...DEFAULT_GRADIENT,
  angle: 135,
};
export type BackgroundDraft = {
  mode: "color" | "gradient" | "photo";
  color: ColorBackground;
  gradient: GradientBackground;
  gradientInitialized?: boolean;
  customizingGradient?: boolean;
  history?: BackgroundHistory;
};
export type BackgroundHistory = Record<
  Background["kind"],
  { past: Background[]; future: Background[] }
>;
export const BANNERS = [
  "полярная ночь",
  "у маяка",
  "северное сияние",
  "попутный ветер",
  "на орбите",
  "вечерние крыши",
  "цветение",
  "красный каньон",
  "течения",
  "переливы",
  "я всё слышу",
  "багов нет",
  "печатает с 2017 года",
  "я дома",
  "я в ресурсе",
  "я один дома",
].map((name, index) => ({
  name,
  key: `banner-${String(index + 1).padStart(2, "0")}`,
  meme: index >= 10,
}));

export function backgroundCss(value?: Banner | null): string | undefined {
  if (!value) return;
  switch (value.kind) {
    case "color":
      return value.color;
    case "collection":
      return /^banner-(0[1-9]|1[0-6])$/.test(value.key)
        ? `center / cover url('/profile-banners/${value.key}.svg')`
        : undefined;
    case "gradient": {
      const { colors, angle, format } = value;
      if (format === "linear")
        return `linear-gradient(${angle}deg, ${colors.join(", ")})`;
      if (format === "radial")
        return `radial-gradient(ellipse at center, ${colors.join(", ")})`;
      const corners =
        colors.length === 2
          ? [...colors, ...colors]
          : colors.length === 3
            ? [...colors, colors[0]]
            : colors;
      const places = ["top left", "top right", "bottom right", "bottom left"];
      const offset = Math.round((angle - 90) / 90);
      return [
        ...corners.map(
          (color, i) =>
            `radial-gradient(ellipse 104% 116% at ${places[(i + offset + 4) % 4]}, ${color} 2%, ${color}00 88%)`,
        ),
        colors.at(-1),
      ].join(", ");
    }
  }
}

export function qrStyle(value: Background) {
  return value.kind === "color"
    ? {
        mode: "color",
        color: value.color,
        stops: [value.color, value.color],
        angle: 90,
        format: "linear",
      }
    : {
        mode: "gradient",
        color: value.colors[0],
        stops: value.colors,
        angle: value.angle,
        format: value.format,
      };
}
