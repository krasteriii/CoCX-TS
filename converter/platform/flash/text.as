// Declarations of the flash.text classes upstream uses; src/as3/flash/text.ts implements them.
package flash.text {
	import flash.display.InteractiveObject;

	public class TextField extends InteractiveObject {
		public var text:String;
		public var htmlText:String;
		public var textColor:uint;
		public var defaultTextFormat:TextFormat;
		public var autoSize:String;
		public var wordWrap:Boolean;
		public var multiline:Boolean;
		public var selectable:Boolean;
		public var type:String;
		public var embedFonts:Boolean;
		public var antiAliasType:String;
		public var textWidth:Number;
		public var textHeight:Number;
		public var numLines:int;
		public var maxChars:int;
		public var restrict:String;
		public var displayAsPassword:Boolean;
		public var border:Boolean;
		public var background:Boolean;
		public var borderColor:uint;
		public var backgroundColor:uint;
		public var scrollV:int;
		public var maxScrollV:int;
		public native function setTextFormat(format:TextFormat, beginIndex:int = -1, endIndex:int = -1):void;
	}

	public class TextFormat {
		public native function TextFormat(font:String = null, size:Object = null, color:Object = null, bold:Object = null, italic:Object = null, underline:Object = null, url:String = null, target:String = null, align:String = null, leftMargin:Object = null, rightMargin:Object = null, indent:Object = null, leading:Object = null);
		public var font:String;
		public var size:Object;
		public var color:Object;
		public var bold:Object;
		public var italic:Object;
		public var underline:Object;
		public var url:String;
		public var target:String;
		public var align:String;
		public var leftMargin:Object;
		public var rightMargin:Object;
		public var indent:Object;
		public var leading:Object;
	}

	public class TextFieldAutoSize {
		public static const NONE:String = "none";
		public static const LEFT:String = "left";
		public static const RIGHT:String = "right";
		public static const CENTER:String = "center";
	}

	public class TextFieldType {
		public static const DYNAMIC:String = "dynamic";
		public static const INPUT:String = "input";
	}

	public class TextFormatAlign {
		public static const LEFT:String = "left";
		public static const RIGHT:String = "right";
		public static const CENTER:String = "center";
		public static const JUSTIFY:String = "justify";
	}

	public class AntiAliasType {
		public static const NORMAL:String = "normal";
		public static const ADVANCED:String = "advanced";
	}

	public class Font {
		public var fontName:String;
	}
}
