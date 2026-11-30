/**
 * Browser entry point. A desktop or mobile build (Tauri, Electron, Capacitor)
 * would load this same page.
 */
import { boot } from "./boot.ts";
import { EngineCore } from "./classes/EngineCore.ts";
import { SceneLib } from "./classes/Scenes/SceneLib.ts";
import { DomView } from "./ui/DomView.ts";

const view = new DomView(document, (index) => {
	try {
		EngineCore.press(index);
	}
	catch (error) {
		// Same recovery as CoCButton.clickErrorHandler in CoC.as: show the error and offer a way out.
		console.error(error);
		const message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
		EngineCore.rawOutputText(`\n----\nError in scene: ${message}\n----\n`);
		EngineCore.menu();
		EngineCore.addButton(0, "Rescue", SceneLib.camp.campMenu);
	}
	view.render(EngineCore.snapshot());
});

boot(Date.now());
view.render(EngineCore.snapshot());
