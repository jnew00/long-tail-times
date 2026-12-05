/** SVG to PNG with resvg's WebAssembly build, in the Worker and under Node alike. */
import { Resvg, initWasm } from "@resvg/resvg-wasm";

let ready: Promise<void> | null = null;

/** wasm: resvg's compiled module (the Worker) or its bytes (Node). fonts: TTF files; the
 * renderer sees no other fonts. */
export async function toPng(svg: string, wasm: Parameters<typeof initWasm>[0], fonts: Uint8Array[]): Promise<Uint8Array> {
  ready ??= initWasm(wasm);
  await ready;
  // resvg's objects live in WebAssembly memory, which is not garbage collected: free them.
  const r = new Resvg(svg, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Barlow SemiBold" } });
  try {
    const image = r.render();
    try {
      return image.asPng();
    } finally {
      image.free();
    }
  } finally {
    r.free();
  }
}

export const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** A token image as a square PNG of px pixels, cropped to fill, or null when resvg draws nothing
 * from it (a format it cannot read). Only the pixels survive: no metadata, no other frames. */
export async function thumbnail(bytes: Uint8Array, type: string, px: number, wasm: Parameters<typeof initWasm>[0]): Promise<Uint8Array | null> {
  ready ??= initWasm(wasm);
  await ready;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${px}" height="${px}">` +
    `<image width="${px}" height="${px}" preserveAspectRatio="xMidYMid slice" xlink:href="data:${type};base64,${base64(bytes)}"/></svg>`;
  const r = new Resvg(svg, { font: { loadSystemFonts: false } });
  try {
    const image = r.render();
    try {
      const pixels = image.pixels;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return image.asPng();
      return null;
    } finally {
      image.free();
    }
  } finally {
    r.free();
  }
}
