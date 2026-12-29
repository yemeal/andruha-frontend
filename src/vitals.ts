import { onCLS, onINP, onLCP, onTTFB, type Metric } from "web-vitals";

const values: Partial<
  Record<"TTFB" | "LCP" | "CLS" | "INP" | "CHATS", number>
> = {};
let listStart = 0;

export function startChatLoad(direct: boolean) {
  listStart = direct ? 0 : performance.now();
}

export function firstChatPaint() {
  if (values.CHATS !== undefined || document.hidden) return;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!document.hidden) values.CHATS ??= performance.now() - listStart;
    });
  });
}

function encode(value: number | undefined) {
  return value == null || !Number.isFinite(value) || value < 0
    ? "-"
    : String(Math.min(999999, Math.round(value)));
}

export function observeVitals() {
  // Один отчёт на документ. Не передаём URL, PerformanceEntry и идентификаторы.
  const entry = document.querySelector<HTMLScriptElement>(
    'script[type="module"][src]',
  )?.src;
  const build = entry?.match(/\/assets\/index-([\w-]{8})\.js$/)?.[1];
  if (!build || document.hidden || !("PerformanceObserver" in window)) return;
  const device = matchMedia("(max-width: 780px), (pointer: coarse)").matches
    ? "mobile"
    : "desktop";
  const page =
    location.pathname === "/app"
      ? "app"
      : location.pathname === "/"
        ? "home"
        : "auth";
  function save(metric: Metric) {
    switch (metric.name) {
      case "TTFB":
      case "LCP":
      case "INP":
        values[metric.name] = metric.value;
        break;
      case "CLS":
        values.CLS = metric.value * 1000;
    }
  }
  onTTFB(save);
  onLCP(save);
  onCLS(save);
  onINP(save);
  function flush() {
    if (!document.hidden) return;
    document.removeEventListener("visibilitychange", flush);
    const { TTFB, LCP, CLS, INP, CHATS } = values;
    if (!Object.keys(values).length) return;
    const series = [TTFB, LCP, CLS, INP, CHATS].map(encode).join("/");
    void fetch(`/_vitals/${build}/${device}/${page}/${series}`, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      mode: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  }
  document.addEventListener("visibilitychange", flush);
}
