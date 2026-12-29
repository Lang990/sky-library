const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scrollCss = css.match(/\.week-tabs \{([^}]+)\}/)[1];
assert.match(scrollCss, /max-height:\s*min\(320px, 45vh\)/);
assert.match(scrollCss, /overflow-y:\s*auto/);
assert.match(scrollCss, /overscroll-behavior-y:\s*contain/);
assert.match(html, /id="weekTabs"[^>]*tabindex="0"/);
assert.match(source, /\}\);\s*revealSelectedWeek\(\);/);

let button = {top: 140, bottom: 176};
const tabs = {
  scrollTop: 200,
  querySelector: () => button && {getBoundingClientRect: () => button},
  getBoundingClientRect: () => ({top: 100, bottom: 420})
};
const context = vm.createContext({tabs});
vm.runInContext(source.slice(source.indexOf('function revealSelectedWeek'), source.indexOf('function escapeHtml')), context);
context.revealSelectedWeek();
assert.equal(tabs.scrollTop, 200, 'Visible selected week must not move');
button = {top: 500, bottom: 536};
context.revealSelectedWeek();
assert.equal(tabs.scrollTop, 316, 'Reveal an older week below the viewport');
button = {top: 40, bottom: 76};
context.revealSelectedWeek();
assert.equal(tabs.scrollTop, 256, 'Reveal a newer week above the viewport');
button = null;
context.revealSelectedWeek();
assert.equal(tabs.scrollTop, 256, 'Collapsed list can omit an older selected week');
console.log('Week picker: bounded scrolling and selected-week visibility checks passed.');
