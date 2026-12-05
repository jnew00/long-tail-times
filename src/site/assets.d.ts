// Wrangler bundles .wasm imports as compiled modules and, by the site's rules, .ttf files as bytes.
declare module "*.wasm" {
  const module: import("@resvg/resvg-wasm").InitInput;
  export default module;
}
declare module "*.ttf" {
  const bytes: ArrayBuffer;
  export default bytes;
}
