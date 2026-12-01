// Declarations of the flash.events classes upstream uses, for the converter: like Flash's playerglobal.swc, they say
// what each class has, not what it does. src/as3/flash/events.ts implements them, and a test checks it has each member.
package flash.events {
	import flash.display.InteractiveObject;

	public class EventDispatcher {
		public native function EventDispatcher(target:Object = null);
		public native function addEventListener(type:String, listener:Function, useCapture:Boolean = false, priority:int = 0, useWeakReference:Boolean = false):void;
		public native function removeEventListener(type:String, listener:Function, useCapture:Boolean = false):void;
		public native function dispatchEvent(event:Event):Boolean;
		public native function hasEventListener(type:String):Boolean;
		public native function willTrigger(type:String):Boolean;
	}

	public class EventPhase {
		public static const CAPTURING_PHASE:uint = 1;
		public static const AT_TARGET:uint = 2;
		public static const BUBBLING_PHASE:uint = 3;
	}

	public class Event {
		public static const ADDED:String = "added";
		public static const ADDED_TO_STAGE:String = "addedToStage";
		public static const CANCEL:String = "cancel";
		public static const CHANGE:String = "change";
		public static const CLOSE:String = "close";
		public static const COMPLETE:String = "complete";
		public static const ENTER_FRAME:String = "enterFrame";
		public static const INIT:String = "init";
		public static const REMOVED:String = "removed";
		public static const REMOVED_FROM_STAGE:String = "removedFromStage";
		public static const RESIZE:String = "resize";
		public static const SCROLL:String = "scroll";
		public static const SELECT:String = "select";

		public native function Event(type:String, bubbles:Boolean = false, cancelable:Boolean = false);
		public var type:String;
		public var bubbles:Boolean;
		public var cancelable:Boolean;
		public var target:Object;
		public var currentTarget:Object;
		public var eventPhase:uint;
		public native function clone():Event;
		public native function toString():String;
		public native function formatToString(className:String, ...args):String;
		public native function isDefaultPrevented():Boolean;
		public native function preventDefault():void;
		public native function stopPropagation():void;
		public native function stopImmediatePropagation():void;
	}

	public class TextEvent extends Event {
		public static const LINK:String = "link";

		public native function TextEvent(type:String, bubbles:Boolean = false, cancelable:Boolean = false, text:String = "");
		public var text:String;
	}

	public class ErrorEvent extends TextEvent {
		public static const ERROR:String = "error";

		public native function ErrorEvent(type:String, bubbles:Boolean = false, cancelable:Boolean = false, text:String = "", id:int = 0);
		public var errorID:int;
	}

	public class IOErrorEvent extends ErrorEvent {
		public static const IO_ERROR:String = "ioError";

		public native function IOErrorEvent(type:String, bubbles:Boolean = false, cancelable:Boolean = false, text:String = "", id:int = 0);
	}

	public class MouseEvent extends Event {
		public static const CLICK:String = "click";
		public static const MOUSE_DOWN:String = "mouseDown";
		public static const MOUSE_MOVE:String = "mouseMove";
		public static const MOUSE_OUT:String = "mouseOut";
		public static const MOUSE_OVER:String = "mouseOver";
		public static const MOUSE_UP:String = "mouseUp";
		public static const MOUSE_WHEEL:String = "mouseWheel";
		public static const ROLL_OUT:String = "rollOut";
		public static const ROLL_OVER:String = "rollOver";

		public native function MouseEvent(type:String, bubbles:Boolean = true, cancelable:Boolean = false, localX:Number = NaN, localY:Number = NaN, relatedObject:InteractiveObject = null, ctrlKey:Boolean = false, altKey:Boolean = false, shiftKey:Boolean = false, buttonDown:Boolean = false, delta:int = 0);
		public var localX:Number;
		public var localY:Number;
		public var stageX:Number;
		public var stageY:Number;
		public var relatedObject:InteractiveObject;
		public var ctrlKey:Boolean;
		public var altKey:Boolean;
		public var shiftKey:Boolean;
		public var buttonDown:Boolean;
		public var delta:int;
		public native function updateAfterEvent():void;
	}

	public class KeyboardEvent extends Event {
		public static const KEY_DOWN:String = "keyDown";
		public static const KEY_UP:String = "keyUp";

		public native function KeyboardEvent(type:String, bubbles:Boolean = true, cancelable:Boolean = false, charCodeValue:uint = 0, keyCodeValue:uint = 0, keyLocationValue:uint = 0, ctrlKeyValue:Boolean = false, altKeyValue:Boolean = false, shiftKeyValue:Boolean = false);
		public var charCode:uint;
		public var keyCode:uint;
		public var keyLocation:uint;
		public var ctrlKey:Boolean;
		public var altKey:Boolean;
		public var shiftKey:Boolean;
		public native function updateAfterEvent():void;
	}

	public class TouchEvent extends Event {
		public static const TOUCH_BEGIN:String = "touchBegin";
		public static const TOUCH_END:String = "touchEnd";
		public static const TOUCH_MOVE:String = "touchMove";
		public static const TOUCH_TAP:String = "touchTap";

		public native function TouchEvent(type:String, bubbles:Boolean = true, cancelable:Boolean = false, touchPointID:int = 0, isPrimaryTouchPoint:Boolean = false, localX:Number = NaN, localY:Number = NaN);
		public var touchPointID:int;
		public var isPrimaryTouchPoint:Boolean;
		public var localX:Number;
		public var localY:Number;
		public var stageX:Number;
		public var stageY:Number;
		public native function updateAfterEvent():void;
	}

	public class TimerEvent extends Event {
		public static const TIMER:String = "timer";
		public static const TIMER_COMPLETE:String = "timerComplete";

		public native function TimerEvent(type:String, bubbles:Boolean = false, cancelable:Boolean = false);
		public native function updateAfterEvent():void;
	}
}
