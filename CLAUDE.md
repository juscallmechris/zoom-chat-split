# Release rules

- Every change bumps the version in BOTH `manifest.json` and `VERSION` in `split.js`, and adds an entry under Changes in `README.md`.
- Then run `node build.js` and commit `dist/zoom-chat-split.user.js` and `dist/zoom-chat-split.meta.js` with the change. Installed userscripts update from those two files on `main`.
- This repo is public: no real names, emails, meeting links or chat messages, including in tests.
