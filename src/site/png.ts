/** SVG to PNG with resvg's WebAssembly build, in the Worker and under Node alike. */
import { Resvg, initWasm } from "@resvg/resvg-wasm";

let ready: Promise<void> | null = null;

/** wasm: resvg's compiled module (the Worker) or its bytes (Node). fonts: TTF files; the
 * renderer sees no other fonts. */
export async function toPng(svg: string, wasm: Parameters<typeof initWasm>[0], fonts: Uint8Array[]): Promise<Uint8Array> {
  ready ??= initWasm(wasm);
  await ready;
  const r = new Resvg(svg, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Barlow SemiBold" } });
  return r.render().asPng();
}
