Corruption of Champions X, converted to TypeScript (CoCX-TS)
============================================================

The game contains mature content: adults only.

This is a test build of CoCX converted from Flash to run in a web browser. It may have bugs that the Flash game
doesn't. version.txt says which versions of CoCX-TS and CoCX it was built from: include it when you report one.


To play
-------

On Windows, double-click play.cmd. It opens the game in your browser. Keep its window open while you play, and close
it when you're done.

Anywhere else, or if play.cmd doesn't start: in a terminal in this folder, start any web server, such as

    python3 -m http.server 8420

and open http://localhost:8420/ in your browser.

Opening index.html itself doesn't work: browsers won't run the game from a file, only from a web server.


Saves
-----

The browser keeps your saves for the address you played at, such as http://localhost:8420/. Use the same address
each time, and the same browser, to find them again. Clearing the browser's data for that site deletes them.


Who made it
-----------

Corruption of Champions is by Fenoxo (fenoxo.com), and CoCX by the contributors at https://github.com/Ormael13/CoCX.
Everything that comes from the game is theirs: see NOTICE. The converter and the browser runtime are CoCX-TS's own,
released under the Unlicense: see LICENSE.
