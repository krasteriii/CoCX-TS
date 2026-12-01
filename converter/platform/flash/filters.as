// Declarations of the flash.filters classes upstream uses; src/as3/flash/filters.ts implements them.
package flash.filters {
	public class DropShadowFilter {
		public native function DropShadowFilter(distance:Number = 4.0, angle:Number = 45, color:uint = 0, alpha:Number = 1.0, blurX:Number = 4.0, blurY:Number = 4.0, strength:Number = 1.0, quality:int = 1, inner:Boolean = false, knockout:Boolean = false, hideObject:Boolean = false);
		public var distance:Number;
		public var angle:Number;
		public var color:uint;
		public var alpha:Number;
		public var blurX:Number;
		public var blurY:Number;
		public var strength:Number;
		public var quality:int;
		public var inner:Boolean;
		public var knockout:Boolean;
		public var hideObject:Boolean;
	}
}
