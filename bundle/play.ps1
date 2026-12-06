# Plays the game in this folder: serves the folder at http://localhost:8420/ and opens that in the default browser.
# Browsers won't run the game's modules from a page opened as a file, so the game needs a web server, and this one
# comes with Windows (HttpListener). Close the window, or press Ctrl+C, to stop it.
#
# The game keeps its saves in the browser, under the address it was played at, so this always tries port 8420 first.
# Keep this file ASCII: Windows PowerShell reads a script without a byte order mark in the system's code page.
$ErrorActionPreference = "Stop"
$root = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd("\") + "\"
$preferred = 8420
$types = @{
	".html" = "text/html; charset=utf-8"
	".js" = "text/javascript; charset=utf-8"
	".json" = "application/json"
	".xml" = "text/xml; charset=utf-8"
	".txt" = "text/plain; charset=utf-8"
	".css" = "text/css; charset=utf-8"
	".png" = "image/png"
	".jpg" = "image/jpeg"
	".gif" = "image/gif"
	".svg" = "image/svg+xml"
	".ttf" = "font/ttf"
	".otf" = "font/otf"
	".mp3" = "audio/mpeg"
}

$listener = $null
foreach ($port in $preferred..($preferred + 19)) {
	$candidate = [Net.HttpListener]::new()
	$candidate.Prefixes.Add("http://localhost:$port/")
	try {
		$candidate.Start()
		$listener = $candidate
		break
	}
	catch {
		$candidate.Close()
	}
}
if (-not $listener) { throw "Ports $preferred to $($preferred + 19) are all in use, so the game can't be served." }
$url = "http://localhost:$port/"
Write-Host "Corruption of Champions is at $url"
if ($port -ne $preferred) {
	Write-Host "Port $preferred was in use, so saves made at http://localhost:$preferred/ won't show here." -ForegroundColor Yellow
}
Write-Host "Keep this window open while you play. Close it, or press Ctrl+C, to stop."
Start-Process $url

try {
	while ($listener.IsListening) {
		$pending = $listener.GetContextAsync()
		# Short waits rather than one long one, so Ctrl+C stops the server.
		while (-not $pending.AsyncWaitHandle.WaitOne(200)) { }
		$context = $pending.GetAwaiter().GetResult()
		$response = $context.Response
		try {
			$path = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart("/")
			if ($path -eq "") { $path = "index.html" }
			$file = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $path))
			if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($file)) {
				$bytes = [IO.File]::ReadAllBytes($file)
				$type = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
				$response.ContentType = if ($type) { $type } else { "application/octet-stream" }
				$response.ContentLength64 = $bytes.Length
				$response.OutputStream.Write($bytes, 0, $bytes.Length)
			}
			else {
				$response.StatusCode = 404
			}
		}
		catch {
			# The browser gave up on this file (a reload, say). The next request is served as usual.
		}
		finally {
			$response.Close()
		}
	}
}
finally {
	$listener.Close()
}
