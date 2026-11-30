/**
 * Prototype stand-in for classes/internals/Utils.as, with only what the
 * Bazaar uses. Upstream's Utils is a class of static helpers; scenes inherit
 * from it through BaseContent and call them without a prefix, which the
 * converter turns into `Utils.rand(...)`.
 */
import { rand } from "../../as3/random.ts";

export class Utils {
	/** A whole number from 0 to max - 1, from the seeded generator so playthroughs can be replayed. */
	static rand(max: number): number {
		return rand(max);
	}
}
