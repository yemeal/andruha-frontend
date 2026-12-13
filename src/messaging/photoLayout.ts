// Координаты в долях кадра. Зазоры в пикселях добавляет компонент.
type Cell = { x: number; y: number; width: number; height: number };
type Layout = { ratio: number; cells: Cell[] };

const PANORAMA = 2;
const MAX_TILE_RATIO = 2.8;
const TARGET_HEIGHT = 1.25;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}
function sum(weights: readonly number[]) {
  return weights.reduce((total, value) => total + value, 0);
}

// В каждом ряду 2–3 фото. До десяти снимков достаточно перебрать все
// разбиения по порядку. Предпочитаем близкую к целевой высоту без узкого
// последнего ряда и без чередования длинных и коротких рядов.
export function albumRows<T>(
  photos: readonly T[],
  weight: (photo: T) => number = () => 1,
) {
  if (photos.length < 2) return photos.length ? [photos.slice()] : [];
  let best: T[][] = [];
  let bestScore = Infinity;
  const rows: T[][] = [];
  function visit(at: number, height: number, penalty: number) {
    if (at === photos.length) {
      const score = Math.abs(height - TARGET_HEIGHT) + penalty;
      if (score < bestScore) {
        bestScore = score;
        best = rows.slice();
      }
      return;
    }
    for (const size of [2, 3]) {
      const remaining = photos.length - at - size;
      if (remaining < 0 || remaining === 1) continue;
      const row = photos.slice(at, at + size);
      const rowHeight = 1 / sum(row.map(weight));
      const shrinking = (rows.at(-1)?.length ?? 0) > size;
      rows.push(row);
      visit(
        at + size,
        height + rowHeight,
        penalty + (shrinking ? 0.15 : 0) + Math.max(0, 0.2 - rowHeight),
      );
      rows.pop();
    }
  }
  visit(0, 0, 0);
  return best;
}

// Для боковой колонки меняем местами оси и работаем с высотой / шириной.
function compose(bands: number[][], sizes: number[], columns = false): Layout {
  const total = sum(sizes);
  const cells: Cell[] = [];
  let offset = 0;
  bands.forEach((band, index) => {
    const height = sizes[index] / total;
    const length = sum(band);
    let start = 0;
    for (const weight of band) {
      const width = weight / length;
      cells.push(
        columns
          ? { x: offset, y: start, width: height, height: width }
          : { x: start, y: offset, width, height },
      );
      start += width;
    }
    offset += height;
  });
  return { ratio: columns ? total : 1 / total, cells };
}

function pair(a: number, b: number) {
  if (Math.min(a, b) > 1.35 && Math.abs(a - b) < 0.25) {
    return compose([[a], [b]], [1 / Math.max(2, a), 1 / Math.max(2, b)]);
  }
  const split = clamp(a / (a + b), 0.25, 0.75);
  return compose([[split, 1 - split]], [1 / (a + b)]);
}

function triple([first, second, third]: number[]) {
  if (first < 0.85) {
    const side = [1 / second, 1 / third];
    const left = clamp(first / (first + 1 / sum(side)), 0.5, 0.66);
    return compose([[1], side], [left, 1 - left], true);
  }
  const top = Math.min(1 / first, 2 / 3);
  const bottom = Math.min(1 - top, 0.5 / Math.max(second, third));
  return compose([[1], [1, 1]], [top, Math.max(0.25, bottom)]);
}

function quartet([first, ...rest]: number[]) {
  if (first > 1.2) {
    return compose([[1], rest], [1 / first, 1 / sum(rest)]);
  }
  const side = rest.map((ratio) => 1 / ratio);
  const right = clamp(1 / (1 + first * sum(side)), 0.36, 0.5);
  const height = clamp(right * sum(side), 0.8, 1.3);
  return compose([[1], side], [(1 - right) / height, right / height], true);
}

export function photoLayout(input: readonly number[]): Layout {
  const ratios = input.map((value) =>
    value > 0 && Number.isFinite(value) ? value : 1,
  );
  if (!ratios.length) return { ratio: 1, cells: [] };
  if (ratios.length === 1) return compose([[1]], [1 / ratios[0]]);

  const tiles = ratios.map((value) => clamp(value, 0.5, MAX_TILE_RATIO));
  if (tiles.length === 2) return pair(tiles[0], tiles[1]);
  const panorama = tiles.some((ratio) => ratio > PANORAMA);
  if (!panorama && tiles.length === 3) return triple(tiles);
  if (!panorama && tiles.length === 4) return quartet(tiles);

  // В смешанной группе ограничиваем крайние пропорции миниатюр,
  // чтобы соседство с панорамой не превращало портрет в полоску.
  const landscape = panorama || sum(tiles) > tiles.length;
  const weights = tiles.map((value) =>
    landscape ? Math.max(1, value) : clamp(value, 2 / 3, 1),
  );
  const rows =
    weights.length <= 4
      ? [weights.slice(0, 1), weights.slice(1)]
      : albumRows(weights, (value) => value);
  return compose(
    rows,
    rows.map((row) => 1 / sum(row)),
  );
}
