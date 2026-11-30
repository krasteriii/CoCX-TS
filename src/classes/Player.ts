/**
 * Only the parts of classes/Player.as (9,400 lines) that the Bazaar entrance reads.
 */
import { int } from "../as3/coerce.ts";
import { CoC } from "./CoC.ts";
import { kFLAGS } from "./GlobalFlags/kFLAGS.ts";

export class Player {
	/** The player's name, shown by the [name] tag. */
	short = "Champion";
	weaponName = "fists";
	cor = 0;
	/** Same codes as AS3: 0 genderless, 1 male, 2 female, 3 herm. */
	gender = 1;
	/** Stands in for perkv1(PerkLib.AscensionTolerance). */
	ascensionToleranceRank = 0;

	/** The real version inspects the body; the prototype uses the gender code. */
	looksFemale(): boolean {
		return this.gender == 2;
	}

	mf(male: string, female: string): string {
		return this.looksFemale() ? female : male;
	}

	corruptionMultii(): number {
		return 1;
	}

	// AS3: public function get corruptionTolerance():int
	// The ":int" return type truncated the result on the way out. TypeScript has
	// no int type, so the converter wraps the returned expression in int().
	// (The AS3 version doubles the multiplier when a SceneHunter option is on; left out here.)
	get corruptionTolerance(): number {
		const flags = CoC.instance.flags;
		if (flags[kFLAGS.CORRUPTION_TOLERANCE_MODE] == 1) return 0;
		if (flags[kFLAGS.CORRUPTION_TOLERANCE_MODE] == 2) return 400;
		return int(this.ascensionToleranceRank * this.corruptionMultii() * 10);
	}
}
