// Builds dist/zoom-chat-split.user.js (Tampermonkey, Violentmonkey) from the add-on files.
const fs = require('fs');
const path = require('path');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8'));
const app = fs.readFileSync(path.join(__dirname, 'split.js'), 'utf8');

const inApp = (app.match(/var VERSION = "([^"]+)"/) || [])[1];
if (inApp !== manifest.version) throw new Error(`Version mismatch: manifest.json ${manifest.version}, split.js ${inApp}`);

const RAW = 'https://raw.githubusercontent.com/juscallmechris/zoom-chat-split/main/dist';
const matches = manifest.content_scripts[0].matches.map((m) => `// @match        ${m}`).join('\n');

// No @noframes: like the add-on (all_frames), this must also run when Zoom puts the meeting in a frame.
const header = `// ==UserScript==
// @name         Zoom Chat Split
// @version      ${manifest.version}
// @description  ${manifest.description}
${matches}
// @run-at       document-idle
// @inject-into  content
// @grant        none
// @updateURL    ${RAW}/zoom-chat-split.meta.js
// @downloadURL  ${RAW}/zoom-chat-split.user.js
// ==/UserScript==
`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
const out = path.join(__dirname, 'dist', 'zoom-chat-split.user.js');
fs.writeFileSync(out, header + '\n' + app);
fs.writeFileSync(path.join(__dirname, 'dist', 'zoom-chat-split.meta.js'), header);
console.log('wrote', out, fs.statSync(out).size, 'bytes');
