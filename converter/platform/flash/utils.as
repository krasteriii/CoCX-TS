// Declarations of the flash.utils classes and functions upstream uses that src/as3/builtins.ts lacks;
// src/as3/flash/utils.ts implements them.
package flash.utils {
	import flash.events.EventDispatcher;

	public class Timer extends EventDispatcher {
		public native function Timer(delay:Number, repeatCount:int = 0);
		public var delay:Number;
		public var repeatCount:int;
		public var currentCount:int;
		public var running:Boolean;
		public native function start():void;
		public native function stop():void;
		public native function reset():void;
	}

	public native function getTimer():int;
}
