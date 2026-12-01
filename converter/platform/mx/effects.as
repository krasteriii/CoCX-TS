// Declarations of the Flex mx.effects classes upstream uses; src/as3/mx/effects.ts implements them.
package mx.effects {
	public class Tween {
		public native function Tween(listener:Object, startValue:Object, endValue:Object, duration:Number = -1, minFps:Number = -1, updateFunction:Function = null, endFunction:Function = null);
		public var listener:Object;
		public var duration:Number;
		public var easingFunction:Function;
		public native function endTween():void;
		public native function stop():void;
	}
}
