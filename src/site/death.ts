/** The blocklist's death words, for what the site prints without a story's news beside it: the
 * share card, the follow-up box, the archive and link previews. The builder lets a death-word
 * story onto the front page only with a headline reporting the death; these places carry no
 * headline, so they leave such a theme out. */
import { Blocklist, complete, deathWords, namesBlocklist, parse } from "../builder/blocklist.ts";

let words: Blocklist | null = null;
let names: Blocklist | null = null;

/** Load builder/blocklist.txt. The Worker's entry does this once; tests do it themselves. */
export function useBlocklist(text: string): void {
  const b = new Blocklist(parse(complete(text)));
  words = deathWords(b);
  names = namesBlocklist(b);
}

/** Whether search leaves a word out, as the word counts do (wordCounts in the builder): the
 * blocklist hits it, death words included. */
export function notCounted(word: string): boolean {
  if (!words || !names) throw new Error("the blocklist is not loaded");
  return names.hit(word) !== null || words.hit(word) !== null;
}

/** Whether text has a death word. Throws until the blocklist is loaded, so nothing prints unchecked. */
export function hasDeathWord(text: string | null | undefined): boolean {
  if (!words) throw new Error("the blocklist is not loaded");
  return words.hit(text) !== null;
}
