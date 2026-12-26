# Zoom Chat Split

Chrome add-on that splits Zoom web meeting chat into "Everyone" and one conversation per person who direct-messages you.

**Install (updates itself):** with Tampermonkey, open [zoom-chat-split.user.js](https://raw.githubusercontent.com/juscallmechris/zoom-chat-split/main/dist/zoom-chat-split.user.js) and click Install.

**Or as a Chrome add-on (no auto-update):** load this folder unpacked in chrome://extensions. Use only one of the two at a time.

Build the userscript: `node build.js` writes `dist/`.

Test: `node test/run.js` loads the add-on in Chromium (needs Playwright) against `test/mock.html`, a stand-in for Zoom's chat.

## Changes

**1.2.0**
- Reply to a specific message, and add or remove emoji reactions, using Zoom's own buttons.
- Sending waits for Zoom's Send button and never types into an open reply box by mistake.
- Hosts can switch back from a direct message to Everyone.
- Threaded private replies stay in that person's conversation instead of showing under Everyone.
- Typing and scroll position survive incoming messages.

**1.1.2** First version kept here.
