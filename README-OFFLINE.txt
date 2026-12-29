NebulaConvert — offline bundle
==============================

The easiest way to run the converter with no internet and no install:

  macOS : unzip  NebulaConvert-mac.zip  first, then double-click
          NebulaConvert.command inside it
          (first time, macOS may ask you to right-click → Open because the
           file was downloaded; after that it opens Terminal, starts a tiny
           local server and your browser shows the converter)
          NOTE: use the ZIP, not the bare .command file — browsers strip the
          executable bit from a direct .command download and macOS then says
          "could not be executed because you do not have appropriate access
          privileges". The ZIP preserves it. (Or run
          chmod +x NebulaConvert.command  in Terminal once.)

  Linux / Windows-WSL : run  bash NebulaConvert.command
          or serve this 'site' folder any way you like, e.g.
          python3 -m http.server 8765 --bind 127.0.0.1  (from inside 'site')

The launcher is self-extracting: the entire website is embedded inside that
one file. Everything runs on YOUR machine — no uploads, no accounts.

If you want the plain folder too (to browse/modify the site, or serve it
yourself), use  nebulaconvert-offline.zip  — it contains the launcher's
source files (the whole site, folder form) and nothing else.
