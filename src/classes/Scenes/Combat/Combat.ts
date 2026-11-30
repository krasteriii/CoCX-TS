/**
 * Placeholder for classes/Scenes/Combat/Combat.as (22,000 lines). The
 * prototype skips the fight and lets you pick the result, so the scene's
 * win path (Monster.defeated -> Bazaar.winAgainstGuard) still runs.
 */
import { BaseContent } from "../../BaseContent.ts";
import { CoC } from "../../CoC.ts";
import type { AnyFunction } from "../../EngineCore.ts";
import type { Monster } from "../../Monster.ts";

export class Combat extends BaseContent {
	beginCombat(monster: Monster): void {
		CoC.instance.monster = monster;
		this.outputText(`[pg]<b>You are fighting the ${monster.short}.</b> Combat isn't part of this prototype, so choose how it ends.`);
		this.menu();
		this.addButton(0, "Win", this.playerWins).hint("Skip the fight and win it.", "Win");
		this.addButton(1, "Lose", this.playerLoses).hint("Skip the fight and lose it.", "Lose");
	}

	playerWins(): void {
		CoC.instance.monster?.defeated(true);
	}

	playerLoses(): void {
		CoC.instance.monster?.won(true, false);
	}

	cleanupAfterCombatImpl(nextFunc: AnyFunction | null = null): void {
		CoC.instance.monster = null;
		this.doNext(nextFunc ?? this.camp.returnToCampUseOneHour);
	}
}
