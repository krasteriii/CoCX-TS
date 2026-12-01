// Declarations of the flash.ui classes upstream uses that src/as3/builtins.ts lacks; src/as3/flash/ui.ts implements them.
package flash.ui {
	public class Multitouch {
		public static var inputMode:String;
	}

	public class MultitouchInputMode {
		public static const NONE:String = "none";
		public static const GESTURE:String = "gesture";
		public static const TOUCH_POINT:String = "touchPoint";
	}
}
