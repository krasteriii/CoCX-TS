// Declarations of the flash.display classes upstream uses; src/as3/flash/display.ts implements them.
package flash.display {
	import flash.events.EventDispatcher;
	import flash.geom.Matrix;
	import flash.geom.Point;
	import flash.geom.Rectangle;
	import flash.net.URLRequest;

	public class DisplayObject extends EventDispatcher {
		public var x:Number;
		public var y:Number;
		public var width:Number;
		public var height:Number;
		public var scaleX:Number;
		public var scaleY:Number;
		public var rotation:Number;
		public var alpha:Number;
		public var visible:Boolean;
		public var name:String;
		public var parent:DisplayObjectContainer;
		public var stage:Stage;
		public var mask:DisplayObject;
		public var filters:Array;
		public var mouseX:Number;
		public var mouseY:Number;
		public native function getBounds(targetCoordinateSpace:DisplayObject):Rectangle;
		public native function getRect(targetCoordinateSpace:DisplayObject):Rectangle;
		public native function localToGlobal(point:Point):Point;
		public native function globalToLocal(point:Point):Point;
	}

	public class InteractiveObject extends DisplayObject {
		public var mouseEnabled:Boolean;
		public var tabEnabled:Boolean;
	}

	public class DisplayObjectContainer extends InteractiveObject {
		public var numChildren:int;
		public var mouseChildren:Boolean;
		public native function addChild(child:DisplayObject):DisplayObject;
		public native function addChildAt(child:DisplayObject, index:int):DisplayObject;
		public native function removeChild(child:DisplayObject):DisplayObject;
		public native function removeChildAt(index:int):DisplayObject;
		public native function removeChildren(beginIndex:int = 0, endIndex:int = 0x7fffffff):void;
		public native function getChildAt(index:int):DisplayObject;
		public native function getChildByName(name:String):DisplayObject;
		public native function getChildIndex(child:DisplayObject):int;
		public native function contains(child:DisplayObject):Boolean;
	}

	public class Sprite extends DisplayObjectContainer {
		public var graphics:Graphics;
		public var buttonMode:Boolean;
		public var useHandCursor:Boolean;
		public var dropTarget:DisplayObject;
		public native function startDrag(lockCenter:Boolean = false, bounds:Rectangle = null):void;
		public native function stopDrag():void;
		public native function startTouchDrag(touchPointID:int, lockCenter:Boolean = false, bounds:Rectangle = null):void;
		public native function stopTouchDrag(touchPointID:int):void;
	}

	public class Shape extends DisplayObject {
		public var graphics:Graphics;
	}

	// Dynamic, as in Flash: code can set any property on one. Upstream's have no timeline.
	public dynamic class MovieClip extends Sprite {
		public native function stop():void;
		public native function addFrameScript(...args):void;
	}

	public class Stage extends DisplayObjectContainer {
		public var stageWidth:int;
		public var stageHeight:int;
		public var focus:InteractiveObject;
		public var align:String;
		public var scaleMode:String;
	}

	public class StageAlign {
		public static const TOP_LEFT:String = "TL";
	}

	public class StageScaleMode {
		public static const NO_SCALE:String = "noScale";
	}

	public class Graphics {
		public native function clear():void;
		public native function beginFill(color:uint, alpha:Number = 1.0):void;
		public native function beginBitmapFill(bitmap:BitmapData, matrix:Matrix = null, repeat:Boolean = true, smooth:Boolean = false):void;
		public native function endFill():void;
		public native function lineStyle(thickness:Number = NaN, color:uint = 0, alpha:Number = 1.0, pixelHinting:Boolean = false, scaleMode:String = "normal", caps:String = null, joints:String = null, miterLimit:Number = 3):void;
		public native function moveTo(x:Number, y:Number):void;
		public native function lineTo(x:Number, y:Number):void;
		public native function drawRect(x:Number, y:Number, width:Number, height:Number):void;
		public native function drawRoundRect(x:Number, y:Number, width:Number, height:Number, ellipseWidth:Number, ellipseHeight:Number = NaN):void;
		public native function drawCircle(x:Number, y:Number, radius:Number):void;
	}

	public class Bitmap extends DisplayObject {
		public native function Bitmap(bitmapData:BitmapData = null, pixelSnapping:String = "auto", smoothing:Boolean = false);
		public var bitmapData:BitmapData;
	}

	public class BitmapData {
		public native function BitmapData(width:int, height:int, transparent:Boolean = true, fillColor:uint = 0xFFFFFFFF);
		public var width:int;
		public var height:int;
		public var rect:Rectangle;
		public native function getPixel32(x:int, y:int):uint;
		public native function setPixel32(x:int, y:int, color:uint):void;
		public native function fillRect(rect:Rectangle, color:uint):void;
		public native function copyPixels(sourceBitmapData:BitmapData, sourceRect:Rectangle, destPoint:Point, alphaBitmapData:BitmapData = null, alphaPoint:Point = null, mergeAlpha:Boolean = false):void;
		public native function draw(source:Object, matrix:Matrix = null, colorTransform:Object = null, blendMode:String = null, clipRect:Rectangle = null, smoothing:Boolean = false):void;
	}

	public class Loader extends DisplayObjectContainer {
		public var contentLoaderInfo:LoaderInfo;
		public native function load(request:URLRequest, context:Object = null):void;
	}

	public class LoaderInfo extends EventDispatcher {
		public var content:DisplayObject;
		public var url:String;
	}
}
