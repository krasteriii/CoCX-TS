/**
 * Placeholder for classes/Scenes/API/ExplorationEngine.as. Keeps the two
 * entry points the Bazaar calls: done() and stopExploring().
 */
import { BaseContent } from "../../BaseContent.ts";

export class ExplorationEngine extends BaseContent {
	#exploring = false;

	get exploring(): boolean {
		return this.#exploring;
	}

	start(): void {
		this.#exploring = true;
	}

	stopExploring(): void {
		this.#exploring = false;
	}

	/**
	 * End the encounter and go back to camp. Content passes this straight to a
	 * button (`addButton(3, "Leave", explorer.done)`), so it must not receive
	 * the click event as `timePassedMinutes`.
	 */
	done(timePassedMinutes: number = -1): void {
		this.#exploring = false;
		if (timePassedMinutes > 0) this.model.time.minutes += timePassedMinutes;
		this.camp.returnToCampUseOneHour();
	}
}
