// Declarations of the Adobe AIR flash.filesystem classes upstream uses; src/as3/flash/filesystem.ts implements them.
package flash.filesystem {
	import flash.net.FileReference;
	import flash.utils.ByteArray;

	// In AIR, a File is a FileReference, so it can be loaded like one.
	public class File extends FileReference {
		public native function File(path:String = null);
		public static var documentsDirectory:File;
		public var url:String;
		public native function resolvePath(path:String):File;
		public native function getDirectoryListing():Array;
		public native function createDirectory():void;
	}

	public class FileMode {
		public static const READ:String = "read";
		public static const WRITE:String = "write";
	}

	public class FileStream {
		public native function FileStream();
		public native function open(file:File, fileMode:String):void;
		public native function close():void;
		public native function readBytes(bytes:ByteArray, offset:uint = 0, length:uint = 0):void;
		public native function writeBytes(bytes:ByteArray, offset:uint = 0, length:uint = 0):void;
	}
}
