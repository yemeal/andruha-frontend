export function cornerStops(stops, angle) {
  const corners =
    stops.length === 2
      ? [...stops, ...stops]
      : stops.length === 3
        ? [...stops, stops[0]]
        : stops;
  const offset = Math.round((angle - 90) / 90);
  return corners.map((color, i) => ({ color, position: (i + offset + 4) % 4 }));
}
