/** The blocklist's death words, for what the site prints without a story's news beside it: the
 * share card, the follow-up box, the archive and link previews. The builder lets a death-word
 * story onto the front page only with a headline reporting the death; these places carry no
 * headline, so they leave such a theme out. */
import { Blocklist, complete, deathWords, parse } from "../builder/blocklist.ts";

let words: Blocklist | null = null;

/** Load builder/blocklist.txt. The Worker's entry does this once; tests do it themselves. */
export function useBlocklist(text: string): void {
  words = deathWords(new Blocklist(parse(complete(text))));
}

/** Whether text has a death word. Throws until the blocklist is loaded, so nothing prints unchecked. */
export function hasDeathWord(text: string | null | undefined): boolean {
  if (!words) throw new Error("the blocklist is not loaded");
  return words.hit(text) !== null;
}
