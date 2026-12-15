const PHOTO_EDGE = 2048;
const PHOTO_QUALITY = 0.82;
const VIDEO_EDGE = 1280;
const VIDEO_BITRATE = 1_600_000;

function smaller(file: File, data: Blob, type: string) {
  if (!data.size || data.type !== type || data.size >= file.size) return file;
  return new File([data], file.name, { type, lastModified: file.lastModified });
}

async function animatedImage(file: File, type: string) {
  if (type === "image/gif") return true;
  if (type === "image/webp") {
    const bytes = new Uint8Array(await file.slice(0, 21).arrayBuffer());
    return bytes[12] === 86 && bytes[15] === 88 && !!(bytes[20] & 2);
  }
  if (type !== "image/png") return false;
  // У APNG блок acTL предшествует первому IDAT. Не теряем кадры анимации.
  const header = new DataView(await file.slice(0, 65536).arrayBuffer());
  for (
    let at = 8;
    at + 8 <= header.byteLength;
    at += 12 + header.getUint32(at)
  ) {
    const chunk = header.getUint32(at + 4);
    if (chunk === 0x6163544c) return true;
    if (chunk === 0x49444154) return false;
  }
  return true;
}

export async function compressPhoto(
  file: File,
  type: string,
  signal: AbortSignal,
) {
  if (await animatedImage(file, type)) return file;
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    signal.throwIfAborted();
    const scale = Math.min(
      1,
      PHOTO_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, PHOTO_QUALITY),
    );
    signal.throwIfAborted();
    if (!blob) throw new Error("photo encoding failed");
    return smaller(file, blob, type);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

export async function compressVideo(
  file: File,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const {
    Input,
    MP4,
    BlobSource,
    Output,
    BufferTarget,
    Mp4OutputFormat,
    Conversion,
    Quality,
  } = await import("mediabunny");
  signal.throwIfAborted();
  const input = new Input({ formats: [MP4], source: new BlobSource(file) });
  try {
    if (!(await input.getPrimaryVideoTrack()))
      throw new Error("video track missing");
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat(), target });
    const conversion = await Conversion.init({
      input,
      output,
      showWarnings: false,
      video: async (track) => {
        const w = await track.getDisplayWidth(),
          h = await track.getDisplayHeight();
        const scale = Math.min(1, VIDEO_EDGE / Math.max(w, h));
        const even = (size: number) =>
          Math.max(2, Math.round((size * scale) / 2) * 2);
        return {
          width: even(w),
          height: even(h),
          fit: "contain",
          codec: "avc",
          quality: new Quality({ bitrate: VIDEO_BITRATE }),
        };
      },
    });
    // Отказ кодека не должен превращать видео со звуком в немой ролик.
    if (
      !conversion.isValid ||
      conversion.discardedTracks.some(
        ({ track }) => track.isAudioTrack() || track.isVideoTrack(),
      )
    )
      throw new Error("media tracks unsupported");
    signal.throwIfAborted();
    const cancel = () => {
      void conversion.cancel();
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      conversion.onProgress = progress;
      await conversion.execute();
      signal.throwIfAborted();
      if (!target.buffer?.byteLength) throw new Error("video encoding failed");
      return smaller(
        file,
        new Blob([target.buffer], { type: "video/mp4" }),
        "video/mp4",
      );
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  } finally {
    input.dispose();
  }
}
