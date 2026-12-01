Resume Builder launchers
=======================

These files start and manage Resume Builder. They live on the Desktop, not in the repo.
The app itself is in C:\repos\resume-builder and opens at http://127.0.0.1:4312

Resume Builder has its own port (4312), distinct from AI Media Tool (4310) and Vision Studio
(4311), so all three can be installed and run side by side without touching or stopping each
other.

START HERE
----------
Double-click "1 Launch Resume Builder" (the shortcut with the icon).
Keep its window open while you use the app. Closing the window stops the app.
You can drag the shortcut to your Desktop or pin it to the taskbar.
The first start takes a minute while Next.js compiles; later starts are quick.

THE FILES
---------
1 Launch Resume Builder   (.cmd and .lnk shortcut)
   Fast-forwards the latest main, starts the app, and opens it in your browser.
   If the repo is on a branch other than main, it asks:
     M = switch to main, then update and launch
     C = launch the current branch as it is (no update)
   If it cannot switch to main (for example you have uncommitted changes) or cannot update,
   it says so and launches what is in the folder.

2 Open Resume Builder   (.cmd and .lnk shortcut)
   Opens the app in your browser if it is already running.

3 Stop Resume Builder   (.cmd and .lnk shortcut)
   Stops the running app. It only stops a process that identifies itself as Resume Builder,
   so it can never stop another local app.

4 Update Resume Builder   (.cmd and .lnk shortcut)
   Stops the app and fast-forwards the latest main. It does not start the app again.
   The pull only works on main, so if the repo is on another branch this switches to main
   for you and says so when it finishes. If the switch fails (uncommitted changes, or main
   is checked out in another worktree) nothing is updated and it tells you why.

5 Health Check
   Runs the app's own setup check (npm run doctor): Node version, dependencies, the MCP
   bundle, provider keys, data folder and port. It reports how many providers were found and
   where the key file lives. It never prints a key.

6 Run Tests
   Runs the full test suite (npm test). This can take a couple of minutes.

7 Open in VS Code
   Opens C:\repos\resume-builder in VS Code.

8 Open Key Folder
   Opens the folder that holds provider-keys.json in File Explorer.
   It only opens the folder. It never reads or shows the keys.

9 Install Dependencies
   Runs npm ci. Use it after a fresh clone, or if the app says a package is missing.
   Stop the app first, because it replaces the node_modules folder.
   It also rebuilds mcp/server.mjs, which ships with the app.

ResumeBuilder.ico
   The icon used by the shortcuts, drawn from the app's own brand colour and document mark.

ResumeBuilder-Shortcut.svg
   The same mark as a vector, for the repo or documentation.

_port.ps1
   Finds the port the app is actually on. Resume Builder records the port it took in its own
   data folder, so an app that moved to a free port is still found. The record is trusted only
   when that port answers /api/health as "resume-builder", which is how these launchers can
   never open, or stop, another app by mistake.

NOTES
-----
- The .cmd files are the real tools. The .lnk shortcuts only add the icon.
- The repo path (C:\repos\resume-builder) and port (4312) are set at the top of each .cmd file.
  If the repo has a .env file with a PORT= line, the launchers use that port instead.
- Port 4312 is deliberately different from its neighbours, so all three local apps can run at once.
- The app keeps its data in %APPDATA%\ResumeIntelligence. Contact details live in a separate
  file there, and are kept out of model calls.
- Rule of thumb: launch from main unless you are testing new work on a feature branch.
