/**
 * Port of classes/Scenes/Places/Bazaar.as: the entrance flow and the main
 * Bazaar menu (about the first 130 of its 1,300 lines).
 *
 * Written by hand, but in the shape an automated converter should produce:
 * same method names in the same order, same flag IDs, same strings, same
 * loose `==` comparisons. The only edits are the ones TypeScript forces:
 * `this.` in front of members (`Utils.` for Utils's statics, such as rand),
 * and types on signatures. Anything the Bazaar links to that isn't ported
 * goes to a placeholder screen.
 */
import { BaseContent } from "../../BaseContent.ts";
import { kFLAGS } from "../../GlobalFlags/kFLAGS.ts";
import { Utils } from "../../internals/Utils.ts";
import { SceneLib } from "../SceneLib.ts";
import { BazaarGatekeeper } from "./Bazaar/BazaarGatekeeper.ts";
import { BlackCock, Benoit, Cinnabar, FapArena, Lilium, Roxanne } from "./Bazaar/notPorted.ts";

export class Bazaar extends BaseContent {
	blackCock = new BlackCock();
	benoit = new Benoit();
	cinnabar = new Cinnabar();
	fapArena = new FapArena();
	lilium = new Lilium();
	roxanne = new Roxanne();

	//[Find Travelling Bazaar]
	findBazaar(): void {
		this.clearOutput();
		if (this.flags[kFLAGS.BAZAAR_ENCOUNTERED] == 0) {
			this.flags[kFLAGS.BAZAAR_ENCOUNTERED]++;
			this.outputText("Warm, earthy breezes drift by as you explore the wind-blown grasses of the plains.  Though it seems you can see for miles, with the grasses subtly shifting between a few feet and over a dozen feet tall, it's impossible to tell what you'll stumble into next.  You trust your ears and your nose as much as your oft-blocked vision at this point, and before long you catch a whiff of blackened meat and aromatic spices.  There's some kind of camp not far away!\n\n");
			this.outputText("You raise your [weapon] and cautiously creep through the towering vegetation, trying not to give your position away until you've ascertained just what type of people inhabit this camp.  Bright light flickers through the grass in front of you, and you part it to peek from between the blowing stalks.  There's a ring of brightly colored wagons set up here, with a tall, picketed fence erected around them.  Smoke curls up from the camp's center, twisting in the air like a viper in the grass.  Each of the wagons appears to be expanded, deployed into a small, self-contained structure.  Clearly this is some kind of traveling caravan or bazaar.\n\n");
			this.outputText("There's only one gap in the fence – a narrow gate watched by a ten-foot tall man with red skin and a pale, almost sky-blue turban.  He has a pair of scimitars that hang from a simple, leather belt.  The crimson-skinned man's clothing is a simple tunic and loose-fitting pants, but neither can conceal his obviously well-muscled frame.  He looks alert and attentive – a good sign since demons would have little need to post guards.");
		}
		else this.outputText("Once again you smell a campfire through the tall grass, and as you close the distance you hear the familiar sounds of the traveling bazaar.  You peek through the weeds and behold the caravan's gate-keeper - a red-skinned, muscular giant of a man.");
		this.outputText("\n\nDo you approach?");
		//[YES] [NOOOO]
		this.doYesNo(this.approachBazaarGuard, this.explorer.done);
	}

	private approachBazaarGuard(): void {
		this.clearOutput();
		this.outputText("You step from concealment and walk up to the strange man, calling out in greeting.  He folds his arms across his chest and looks you up and down, peering at you with intense, black eyes.  They aren't solid onyx, but his irises are just as dark as the seemingly bottomless depths of his pupils.  His appraising gaze watches you, unblinking as second after second ticks by.  Just when you start to wonder if he speaks your language, he interrupts you by saying, \"<i>");
		if (this.player.cor < 33 - this.player.corruptionTolerance) this.outputText("Leave at once.  You are not yet ready for the wonders of the Bazaar.");
		else this.outputText("Welcome to the Bizarre Bazaar.  Enter, but be mindful of your actions within.");
		this.outputText("</i>\"");
		this.menu();
		if (this.player.cor < 33 - this.player.corruptionTolerance) this.addButton(1, "FIGHT!", this.initiateFightGuard);
		else this.addButton(1, "Enter", this.enterTheBazaar);
		this.addButton(3, "Leave", this.explorer.done);
	}

	enterTheBazaar(): void {
		this.explorer.stopExploring();
		if (this.model.time.hours == 19 || this.model.time.hours == 20) {
			this.flags[kFLAGS.COUNTDOWN_TO_NIGHT_RAPE]++;
			if (this.flags[kFLAGS.COUNTDOWN_TO_NIGHT_RAPE] % 16 == 0 && (this.player.gender == 1 || (this.player.gender == 3 && this.player.mf("m", "f") == "m")) || this.flags[kFLAGS.LOW_STANDARDS_FOR_ALL]) {
				this.nightBazaarButtfuck();
				return;
			}
		}
		this.enterTheBazaarAndMenu();
	}

	//Pure? You'll have to fight!
	initiateFightGuard(): void {
		this.clearOutput();
		this.outputText("You ready your [weapon] and assume a combat stance! He grabs his dual scimitars! It's a fight!");
		this.startCombat(new BazaarGatekeeper());
	}

	winAgainstGuard(): void {
		this.explorer.stopExploring();
		this.clearOutput();
		this.outputText("With the gatekeeper defeated, you walk right past the unconscious guard and enter...");
		this.cleanupAfterCombat(this.enterTheBazaarAndMenu);
	}

	//[Enter]
	enterTheBazaarAndMenu(demons: boolean = true): void {
		this.clearOutput();
		this.spriteSelect(null);
		this.outputText(this.images.showImage("location-bazaar"));
		//Make sure flags to allow entrance is set.
		if (this.flags[kFLAGS.BAZAAR_ENTERED] == 0) this.flags[kFLAGS.BAZAAR_ENTERED] = 1;
		if (this.flags[kFLAGS.THE_TRENCH_ENTERED] == 13) this.eventLiquidDiamond();
		else {
			this.outputText("You breeze past the crimson guard and enter the interior of the Bizarre Bazaar.  The ground is hard-packed, trampled as if walked over by hundreds of hooves, paws, and feet.  A massive bonfire rages in the center of the clearing, crackling and popping as it consumes its fuel gluttonously.  Surrounding the blazing behemoth are tiny, wheeled food-carts with vendors hawking everything from sausage to something called a 'marshmallow'.  Huge wagons ring the clearing, many set up to display exotic wares or services.  You can see everything from dancing centaurs to demons browsing the wares, but it seems an uneasy truce of sorts reigns here.  Then again, maybe the demons have just not had the chance to openly attack this place yet.");
			this.outputText("\n\nOne of the wagons proudly proclaims itself to be \"Greta's Garments,\" though both 'G's are emphasized with cute, stylized devil horns, and the 'S' is shaped in the form of a spaded, demonic tail.  Obviously it must some kind of clothing shop.");
			this.roxanne.RoxanneAppearance();
			this.benoit.setBenoitShop();
			this.fapArena.fapAppearance();
			this.blackCock.blackCockDescription();
			this.menu();//Set menu. The top row is always available.
			this.addButton(0, "Shops", this.shopMenu);
			this.addButton(1, (this.flags[kFLAGS.FAP_ARENA_RULES_EXPLAINED] > 0 ? "Fap Arena" : "Tent"), this.fapArena.fapArenaGOOOO);
			this.addButton(2, "Food Tent", this.blackCock.enterTheBlackCock).hint("The incredible smell seems to come from that tent.", "The Black Cock");
			//Cinnabar
			if (this.model.time.hours >= 15 && this.model.time.hours <= 20) this.addButton(5, (this.flags[kFLAGS.CINNABAR_NUMBER_ENCOUNTERS] > 0 ? "Cinnabar" : "Rat"), this.cinnabar.cinnabarAppearance(false));
			//Griping Demons
			if (this.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] == 0 && Utils.rand(4) == 0 && demons) {
				this.overHearDemonsAboutSyrena();
				return;
			}
			if ((this.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] == 1 || this.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] == 2) && demons && Utils.rand(10) == 0) {
				//[Repeat Variant]
				this.outputText("\n\n<b>The familiar sounds of the two griping demons can be heard nearby.  Do you listen in again?</b>");
				this.addButton(6, "GripingDemons", this.overHearDemonsAboutSyrena).hint("Overhear the conversation of the two griping demons.", "Griping Demons");
			}
			//Lilium
			if (this.lilium.LiliumText(false) != null) {
				this.addButton(7, (this.flags[kFLAGS.TIMES_FUCKED_LILIUM] > 0 ? "Lilium" : "Demon"), this.lilium.LiliumText(false));
			}
			//Roxanne
			this.addButton(8, (this.flags[kFLAGS.ROXANNE_MET] > 0 ? "Roxanne" : "Lizans"), (this.flags[kFLAGS.ROXANNE_MET] > 0 ? this.roxanne.RoxanneChooseApproachOrRepeat : this.roxanne.Roxanne1stApproach));
			//Bimbo Niamh
			// Not ported: Niamh lives under SceneLib.telAdre, which the prototype doesn't have.
			// if (this.flags[kFLAGS.NIAMH_STATUS] == 2 && this.flags[kFLAGS.NIAMH_MOVED_OUT_COUNTER] == -1) { ... addButton(9, "Niamh", SceneLib.telAdre.niamh.bazaarNiamh); }
			if (this.flags[kFLAGS.JINX_LVL_UP] < 1) {
				if (this.flags[kFLAGS.JINX_LVL_UP] > 0) this.addButton(10, "Minx", SceneLib.jinxFollower.bazaarEncounters);
				else this.addButton(10, "???", SceneLib.jinxFollower.bazaarEncounters);
			}
			this.addButton(14, "Leave", this.camp.returnToCampUseOneHour);
		}
	}

	// ---- Defined further down Bazaar.as and not ported. ----

	shopMenu(): void {
		this.notPorted("The shops");
	}

	overHearDemonsAboutSyrena(): void {
		this.notPorted("The griping demons' conversation");
	}

	nightBazaarButtfuck(): void {
		this.notPorted("The night-time event");
	}

	private eventLiquidDiamond(): void {
		this.notPorted("The Liquid Diamond event");
	}

	private notPorted(what: string): void {
		this.clearOutput();
		this.outputText(`<i>${what} isn't part of this prototype.</i>`);
		this.doNext(this.enterTheBazaarAndMenu, false);
	}
}
