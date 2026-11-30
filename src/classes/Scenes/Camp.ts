/**
 * Placeholder camp so the prototype has somewhere to start and return to.
 * The real classes/Scenes/Camp.as is 6,100 lines; none of it is ported.
 */
import { BaseContent } from "../BaseContent.ts";
import { SceneLib } from "./SceneLib.ts";

export class Camp extends BaseContent {
	campMenu(): void {
		const time = this.model.time;
		this.clearOutput();
		this.outputText(`<b>Day ${time.days}, ${time.hours}:00</b>[pg]`);
		this.outputText("You're at your camp. In this prototype, exploring always leads to the plains and the travelling bazaar.");
		this.menu();
		this.addButton(0, "Explore", this.explorePlains).hint("Search the plains.", "Explore");
	}

	explorePlains(): void {
		this.explorer.start();
		SceneLib.bazaar.findBazaar();
	}

	returnToCampUseOneHour(): void {
		const time = this.model.time;
		time.hours += 1;
		if (time.hours >= 24) {
			time.hours -= 24;
			time.days += 1;
		}
		this.campMenu();
	}
}
