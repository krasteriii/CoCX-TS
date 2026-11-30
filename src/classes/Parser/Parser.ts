/**
 * A tiny slice of classes/Parser: only the [tags] the Bazaar entrance uses.
 *
 * The real parser also handles conditionals, nested tags and per-NPC tags
 * ([sheilaname] and so on). Those would be ported as their own step; the tag
 * table in ParserTags.as is already plain functions, so it converts directly.
 */
import { CoC } from "../CoC.ts";

type TagFunction = () => string;

/** Same shape and same lookups as the matching entries in ParserTags.as. */
const defaultTagLookups: Record<string, TagFunction> = {
	"name": () => CoC.instance.player.short,
	"pg": () => "\n\n",
	"weapon": () => CoC.instance.player.weaponName,
};

export class Parser {
	static recursiveParser(text: string): string {
		return text.replace(/\[([a-z]+)\]/gi, (_whole, tag: string) => {
			const lookup = defaultTagLookups[tag.toLowerCase()];
			// Prototype choice: show unknown tags loudly so a missed port is easy to spot.
			return lookup ? lookup() : `<b>!Unknown tag "${tag}"!</b>`;
		});
	}
}
