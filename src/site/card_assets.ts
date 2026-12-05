/** The share card's renderer and fonts as the Worker bundles them: Wrangler compiles .wasm
 * imports and, by the rule in wrangler.site.jsonc, loads .ttf files as bytes. */
import wasm from "../../node_modules/@resvg/resvg-wasm/index_bg.wasm";
import barlowExt from "./fonts/barlow-600-latin-ext.ttf";
import barlow from "./fonts/barlow-600-latin.ttf";
import semiExt from "./fonts/barlow-semi-condensed-800-latin-ext.ttf";
import semi from "./fonts/barlow-semi-condensed-800-latin.ttf";
import lilexExt from "./fonts/lilex-latin-ext.ttf";
import lilex from "./fonts/lilex-latin.ttf";
import patua from "./fonts/patua-one-400-latin.ttf";

export const WASM = wasm;
export const FONTS = [patua, barlow, barlowExt, semi, semiExt, lilex, lilexExt].map((b) => new Uint8Array(b));
