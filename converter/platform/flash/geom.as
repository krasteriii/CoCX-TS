// Declarations of the flash.geom classes upstream uses; src/as3/flash/geom.ts implements them.
package flash.geom {
	public class Point {
		public native function Point(x:Number = 0, y:Number = 0);
		public var x:Number;
		public var y:Number;
		public var length:Number;
		public native function add(v:Point):Point;
		public native function subtract(v:Point):Point;
		public native function clone():Point;
		public native function equals(toCompare:Point):Boolean;
		public native function offset(dx:Number, dy:Number):void;
		public native function setTo(xa:Number, ya:Number):void;
		public native function toString():String;
		public static native function distance(pt1:Point, pt2:Point):Number;
		public static native function interpolate(pt1:Point, pt2:Point, f:Number):Point;
	}

	public class Rectangle {
		public native function Rectangle(x:Number = 0, y:Number = 0, width:Number = 0, height:Number = 0);
		public var x:Number;
		public var y:Number;
		public var width:Number;
		public var height:Number;
		public var left:Number;
		public var right:Number;
		public var top:Number;
		public var bottom:Number;
		public var topLeft:Point;
		public var bottomRight:Point;
		public native function contains(x:Number, y:Number):Boolean;
		public native function containsPoint(point:Point):Boolean;
		public native function intersects(toIntersect:Rectangle):Boolean;
		public native function intersection(toIntersect:Rectangle):Rectangle;
		public native function union(toUnion:Rectangle):Rectangle;
		public native function inflate(dx:Number, dy:Number):void;
		public native function offset(dx:Number, dy:Number):void;
		public native function isEmpty():Boolean;
		public native function setEmpty():void;
		public native function clone():Rectangle;
		public native function equals(toCompare:Rectangle):Boolean;
		public native function setTo(xa:Number, ya:Number, widtha:Number, heighta:Number):void;
		public native function toString():String;
	}

	public class Matrix {
		public native function Matrix(a:Number = 1, b:Number = 0, c:Number = 0, d:Number = 1, tx:Number = 0, ty:Number = 0);
		public var a:Number;
		public var b:Number;
		public var c:Number;
		public var d:Number;
		public var tx:Number;
		public var ty:Number;
		public native function identity():void;
		public native function translate(dx:Number, dy:Number):void;
		public native function scale(sx:Number, sy:Number):void;
		public native function rotate(angle:Number):void;
		public native function concat(m:Matrix):void;
		public native function invert():void;
		public native function transformPoint(point:Point):Point;
		public native function deltaTransformPoint(point:Point):Point;
		public native function createBox(scaleX:Number, scaleY:Number, rotation:Number = 0, tx:Number = 0, ty:Number = 0):void;
		public native function createGradientBox(width:Number, height:Number, rotation:Number = 0, tx:Number = 0, ty:Number = 0):void;
		public native function clone():Matrix;
		public native function setTo(aa:Number, ba:Number, ca:Number, da:Number, txa:Number, tya:Number):void;
		public native function toString():String;
	}
}
