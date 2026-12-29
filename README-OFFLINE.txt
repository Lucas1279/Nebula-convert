NebulaConvert — offline bundle
==============================

The easiest way to run the converter with no internet and no install:

  macOS : double-click  NebulaConvert.command
          (first time, macOS may ask you to right-click → Open because the
           file was downloaded; after that it opens Terminal, starts a tiny
           local server and your browser shows the converter)

  Linux / Windows-WSL : run  bash NebulaConvert.command
          or serve this 'site' folder any way you like, e.g.
          python3 -m http.server 8765 --bind 127.0.0.1  (from inside 'site')

The launcher is self-extracting: the entire website is embedded inside that
one file. Everything runs on YOUR machine — no uploads, no accounts.

If your browser blocks the .command download, use the zip instead:
same launcher plus the plain 'site' folder inside.
