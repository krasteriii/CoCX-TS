/**
 * The global game object, like classes/CoC.as without the Flash display code.
 *
 * Player.ts imports this module and this module imports Player.ts. That cycle
 * is safe only because Player reads CoC.instance inside methods, never while
 * its module is first loading. The real codebase is full of cycles like this;
 * see Scenes/SceneLib.ts for the kind that is not safe.
 */
import { createDefaultDict, type FlagDict } from "../as3/DefaultDict.ts";
import type { Monster } from "./Monster.ts";
import { Player } from "./Player.ts";

export class TimeModel {
	days = 1;
	hours = 12;
	minutes = 0;
}

export class GameModel {
	time = new TimeModel();
}

export class CoC {
	static #instance: CoC | null = null;

	static get instance(): CoC {
		return (CoC.#instance ??= new CoC());
	}

	/** Start a fresh game state (tests call this before every run). */
	static reset(): CoC {
		CoC.#instance = new CoC();
		return CoC.#instance;
	}

	player = new Player();
	monster: Monster | null = null;
	flags: FlagDict = createDefaultDict();
	model = new GameModel();
}
