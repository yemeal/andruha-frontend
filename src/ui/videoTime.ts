export function videoTime(value: number) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    (hours ? hours + ":" + pad(minutes) : minutes) + ":" + pad(seconds % 60)
  );
}
