/**
 * The flash.ui classes that src/as3/builtins.ts lacks: Multitouch, whose inputMode says whether touches also arrive
 * as TouchEvents (see Stage in display.ts), and its MultitouchInputMode values.
 */
export class MultitouchInputMode {
	static readonly NONE = "none";
	static readonly GESTURE = "gesture";
	static readonly TOUCH_POINT = "touchPoint";
}

export class Multitouch {
	/** Flash's default is GESTURE; TOUCH_POINT makes the stage dispatch TouchEvents. */
	static inputMode: string = MultitouchInputMode.GESTURE;
}
