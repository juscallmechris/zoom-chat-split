# Zoom Chat Split

Chrome add-on that splits Zoom web meeting chat into "Everyone" and one conversation per person who direct-messages you. Load it unpacked from this folder in chrome://extensions.

Test: `node test/run.js` loads the add-on in Chromium (needs Playwright) against `test/mock.html`, a stand-in for Zoom's chat.

## Changes

**1.2.0**
- Reply to a specific message, and add or remove emoji reactions, using Zoom's own buttons.
- Sending waits for Zoom's Send button and never types into an open reply box by mistake.
- Hosts can switch back from a direct message to Everyone.
- Threaded private replies stay in that person's conversation instead of showing under Everyone.
- Typing and scroll position survive incoming messages.

**1.1.2** First version kept here.
