// Declarations of the Flex easing functions upstream uses; src/as3/mx/effects/easing.ts implements them.
package mx.effects.easing {
	public class Exponential {
		public static native function easeIn(t:Number, b:Number, c:Number, d:Number):Number;
		public static native function easeOut(t:Number, b:Number, c:Number, d:Number):Number;
		public static native function easeInOut(t:Number, b:Number, c:Number, d:Number):Number;
	}

	public class Elastic {
		public static native function easeOut(t:Number, b:Number, c:Number, d:Number, a:Number = 0, p:Number = 0):Number;
	}
}
