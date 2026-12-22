/**
 * Utility functions for handling media upload (Images and Videos)
 * Converts files into optimized Data URLs (Base64) or Object URLs
 * to store in database.
 */

const MAX_IMAGE_BYTES = 300 * 1024;

/**
 * Kompres gambar ke WebP (kualitas 80) dengan resolusi asli.
 * Resolusi baru diperkecil bertahap hanya jika hasil masih > 300 KB,
 * supaya file tetap kecil tanpa mengorbankan resolusi yang wajar.
 * Fallback JPEG jika browser tidak mendukung encode WebP.
 */
export async function convertImageFileToBase64(
  file: File,
  maxDimension = 1600,
  quality = 0.8
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (readerEvent) => {
      const img = new Image();
      img.onload = () => {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          // Fallback ke file asli jika canvas 2d context gagal
          resolve(readerEvent.target?.result as string);
          return;
        }

        const encode = (w: number, h: number, q: number): string => {
          canvas.width = w;
          canvas.height = h;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const webp = canvas.toDataURL('image/webp', q);
          if (webp.startsWith('data:image/webp')) return webp;
          return canvas.toDataURL('image/jpeg', q);
        };
        const bytesOf = (dataUrl: string) =>
          Math.ceil((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);

        // 1) Resolusi asli, kualitas tinggi.
        let best = encode(srcW, srcH, quality);
        if (bytesOf(best) <= MAX_IMAGE_BYTES) {
          resolve(best);
          return;
        }

        // 2) Resolusi tetap, kualitas sedikit diturunkan.
        best = encode(srcW, srcH, Math.max(0.65, quality - 0.1));
        if (bytesOf(best) <= MAX_IMAGE_BYTES) {
          resolve(best);
          return;
        }

        // 3) Terakhir, kecilkan dimensi bertahap sampai masuk target.
        let scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
        for (let i = 0; i < 5; i++) {
          const w = Math.max(1, Math.round(srcW * scale));
          const h = Math.max(1, Math.round(srcH * scale));
          best = encode(w, h, quality);
          if (bytesOf(best) <= MAX_IMAGE_BYTES) break;
          scale *= 0.8;
        }
        resolve(best);
      };

      img.onerror = () => {
        reject(new Error('Gagal memproses gambar. Pastikan format file valid.'));
      };

      img.src = readerEvent.target?.result as string;
    };

    reader.onerror = () => {
      reject(new Error('Gagal membaca file gambar.'));
    };

    reader.readAsDataURL(file);
  });
}

export async function convertVideoFileToUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    // If file is very small (< 4MB), we can store as Base64 DataURL
    if (file.size <= 4 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(reader.result as string);
      };
      reader.onerror = () => {
        reject(new Error('Gagal membaca file video.'));
      };
      reader.readAsDataURL(file);
    } else {
      // For larger files, create an Object URL for current session preview
      const objectUrl = URL.createObjectURL(file);
      resolve(objectUrl);
    }
  });
}
