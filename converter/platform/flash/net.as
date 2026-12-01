// Declarations of the flash.net classes upstream uses that src/as3/builtins.ts lacks;
// src/as3/flash/net.ts implements them.
package flash.net {
	import flash.events.EventDispatcher;
	import flash.utils.ByteArray;

	public class URLLoader extends EventDispatcher {
		public native function URLLoader(request:URLRequest = null);
		public var data:*;
		public var dataFormat:String;
		public native function load(request:URLRequest):void;
	}

	public class FileReference extends EventDispatcher {
		public native function FileReference();
		public var name:String;
		public var data:ByteArray;
		public native function browse(typeFilter:Array = null):Boolean;
		public native function load():void;
		public native function save(data:*, defaultFileName:String = null):void;
	}

	public class URLLoaderDataFormat {
		public static const BINARY:String = "binary";
		public static const TEXT:String = "text";
	}
}
