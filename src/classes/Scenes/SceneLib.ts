/**
 * Registry of scene singletons, like classes/Scenes/SceneLib.as.
 *
 * AS3 builds each one in a static initializer (`public static var camp:Camp =
 * new Camp()`) the first time anything touches SceneLib. Copying that directly
 * breaks in JavaScript: Bazaar imports BaseContent, BaseContent imports
 * SceneLib, and if SceneLib also imported Bazaar to construct it, whichever
 * module loaded first would hit "Cannot access 'Bazaar' before initialization"
 * or "Class extends value undefined".
 *
 * So this module imports only types (erased at runtime) and boot.ts fills the
 * slots once at startup. A converter applies the same rewrite to the roughly
 * 4,400 static fields in the codebase that construct objects.
 */
import type { Camp } from "./Camp.ts";
import type { Combat } from "./Combat/Combat.ts";
import type { ExplorationEngine } from "./API/ExplorationEngine.ts";
import type { Bazaar } from "./Places/Bazaar.ts";
import type { JinxFollower } from "./Places/Bazaar/notPorted.ts";

export class SceneLib {
	static camp: Camp;
	static combat: Combat;
	static explorationEngine: ExplorationEngine;
	static bazaar: Bazaar;
	static jinxFollower: JinxFollower;
}
