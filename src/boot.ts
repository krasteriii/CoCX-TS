/**
 * Start a game: seed the dice, reset state, and build the scene singletons
 * in an explicit order (see Scenes/SceneLib.ts for why this isn't automatic).
 * The browser entry point and the tests both start here.
 */
import { seedRandom } from "./as3/random.ts";
import { CoC } from "./classes/CoC.ts";
import { EngineCore } from "./classes/EngineCore.ts";
import { ExplorationEngine } from "./classes/Scenes/API/ExplorationEngine.ts";
import { Camp } from "./classes/Scenes/Camp.ts";
import { Combat } from "./classes/Scenes/Combat/Combat.ts";
import { Bazaar } from "./classes/Scenes/Places/Bazaar.ts";
import { JinxFollower } from "./classes/Scenes/Places/Bazaar/notPorted.ts";
import { SceneLib } from "./classes/Scenes/SceneLib.ts";

export function boot(seed: number): CoC {
	seedRandom(seed);
	EngineCore.reset();
	const game = CoC.reset();
	SceneLib.camp = new Camp();
	SceneLib.combat = new Combat();
	SceneLib.explorationEngine = new ExplorationEngine();
	SceneLib.bazaar = new Bazaar();
	SceneLib.jinxFollower = new JinxFollower();
	SceneLib.camp.campMenu();
	return game;
}
