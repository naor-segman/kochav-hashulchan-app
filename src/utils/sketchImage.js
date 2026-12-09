/**
 * The venue sketch as the app stores it: a JPEG data URL no larger than
 * 1400px (it lives in localStorage), with its pixel size — detection asks the
 * model for pixels of exactly this image, and the hall is drawn in its
 * proportions (158). Moved out of FloorPlanEditor so the hall's own upload
 * stores the sketch the same way.
 */
export async function compressSketch(file, maxPx = 1400, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        let { naturalWidth: w, naturalHeight: h } = img;
        const scale = Math.min(1, maxPx / Math.max(w, h));
        w = Math.round(w * scale);
        h = Math.round(h * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas 2D context unavailable");
        ctx.drawImage(img, 0, 0, w, h);
        // The size goes with it (158): detection asks the model for pixels of
        // exactly this image, and the hall is drawn in its proportions.
        resolve({ dataUrl: canvas.toDataURL("image/jpeg", quality), width: w, height: h });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Failed to load image")); };
    img.src = url;
  });
}

/** Pixel size of a stored sketch (a data URL), or null when it cannot be read. */
export function imageSizeOf(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
