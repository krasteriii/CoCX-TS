/**
 * Port of the win and loss handlers in classes/Scenes/Places/Bazaar/BazaarGatekeeper.as.
 * Its combat stats and attacks aren't ported, since combat isn't.
 */
import { Monster } from "../../../Monster.ts";
import { SceneLib } from "../../SceneLib.ts";

export class BazaarGatekeeper extends Monster {
	override short = "guard";

	override defeated(_hpVictory: boolean): void {
		this.outputText("You manage to knock the guard off his feet. With the guard unconscious, you manage to check for loot before you head in.", true);
		this.doNext(SceneLib.bazaar.winAgainstGuard);
	}

	override won(hpVictory: boolean, _pcCameWorms: boolean): void {
		if (hpVictory) {
			this.outputText("You collapse, too weak to continue fighting. You are covered in cuts and bruises. The world blacks out. When you wake up, you realize that you are in a random location in the plains. You make your way back to your camp.", true);
		}
		else {
			this.outputText("You collapse from your overwhelming desires and black out. When you wake up, you realize that you are in a random location in the plains. You make your way back to your camp.", true);
		}
		this.doNext(this.cleanupAfterCombat);
	}
}
