'use strict';

// The dialog of an update shows the release notes. Long notes were cut off on the TV: the dialog had no way to move the text with the
// remote. The title and the button now stay, the notes scroll between them with Up and Down, and the notes are laid out as the
// changelog writes them (groups with a heading, points under points).

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const index = read('wasm/platform/index.js');
const navigation = read('wasm/platform/navigation.js');
const messages = read('wasm/platform/messages.js');
const uiCss = read('wasm/static/css/ui.css');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, 'missing function ' + name);
  let depth = 0;
  for (let at = source.indexOf('{', start); at < source.length; at++) {
    if (source[at] === '{') depth++;
    if (source[at] === '}' && --depth === 0) return source.slice(start, at + 1);
  }
  throw new Error('unbalanced braces in ' + name);
}

// The notes of a release, as the release workflow and the changelog write them
{
  const context = {};
  vm.createContext(context);
  vm.runInContext(extractFunction(messages, 'escapeHTML') + '\n' + extractFunction(index, 'extractReleaseNotes'), context);
  const body = [
    '# Moonlight Tizen Modern v9.9.9',
    '',
    '- Needs a Samsung TV.',
    '',
    "## What's Changed:",
    '',
    '### Added',
    '- The changes of upstream, except those listed under "Not taken":',
    '  - The colour space follows the HDR switch',
    '  - A host option such as `host_adaptive_pacing` <b>is</b> named',
    '- Fix crash by @someone in https://example.invalid/pull/1',
    '',
    '### Fixed',
    '- One point that ends with a period.',
    '',
    '**Full Changelog**: https://example.invalid/CHANGELOG.md'
  ].join('\r\n');
  const html = context.extractReleaseNotes(body);
  assert.strictEqual(html, [
    '<span class="release-notes__heading">Added</span>',
    '<span class="release-notes__item">• The changes of upstream, except those listed under &quot;Not taken&quot;:</span>',
    '<span class="release-notes__item release-notes__item--nested">◦ The colour space follows the HDR switch.</span>',
    '<span class="release-notes__item release-notes__item--nested">◦ A host option such as host_adaptive_pacing &lt;b&gt;is&lt;/b&gt; named.</span>',
    '<span class="release-notes__item">• Fix crash.</span>',
    '<span class="release-notes__heading">Fixed</span>',
    '<span class="release-notes__item">• One point that ends with a period.</span>'
  ].join(''), 'headings without a bullet, points under points, text from the network shown as text');
  assert(!/###|`/.test(html), 'no marks of Markdown are left on the screen');
  assert.strictEqual(context.extractReleaseNotes('nothing of the kind'), null);
}

// Up and Down move the text by a third of what is visible, within its ends, and the edges say whether more waits
{
  const classes = new Set();
  const content = {
    clientHeight: 600, scrollHeight: 1500, scrollTop: 0,
    classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } }
  };
  const context = {
    Math: Math,
    document: { getElementById: (id) => id === 'updateAppDialog' ? { querySelector: (selector) => selector === '.mdl-dialog__content' ? content : null } : null }
  };
  vm.createContext(context);
  vm.runInContext(extractFunction(index, 'scrollDialogContent') + '\n' + extractFunction(index, 'updateDialogScrollHints'), context);

  context.updateDialogScrollHints(content);
  assert.deepStrictEqual(Array.from(classes), ['has-more-below'], 'at the top of long notes more waits below');
  context.scrollDialogContent('updateAppDialog', -1);
  assert.strictEqual(content.scrollTop, 0, 'Up at the top stays at the top');
  context.scrollDialogContent('updateAppDialog', 1);
  assert.strictEqual(content.scrollTop, 200);
  assert.deepStrictEqual(Array.from(classes).sort(), ['has-more-above', 'has-more-below']);
  for (let press = 0; press < 10; press++) context.scrollDialogContent('updateAppDialog', 1);
  assert.strictEqual(content.scrollTop, 900, 'Down stops at the end');
  assert.deepStrictEqual(Array.from(classes), ['has-more-above']);

  // Notes that fit: nothing moves and no edge fades
  content.scrollHeight = 400;
  content.scrollTop = 0;
  context.scrollDialogContent('updateAppDialog', 1);
  assert.strictEqual(content.scrollTop, 0);
  assert.deepStrictEqual(Array.from(classes), []);

  assert.doesNotThrow(() => context.scrollDialogContent('missingDialog', 1));
}

// The view of the dialog: Up and Down move the text and the Close button keeps the focus (they used to take the focus off it and put it back)
{
  const view = navigation.slice(navigation.indexOf('  UpdateMoonlightDialog: {'), navigation.indexOf('  RestoreDefaultsDialog: {'));
  assert(/up: function\(\) \{\s*scrollDialogContent\('updateAppDialog', -1\);\s*\}/.test(view));
  assert(/down: function\(\) \{\s*scrollDialogContent\('updateAppDialog', 1\);\s*\}/.test(view));
  assert(!/up: function\(\) \{\s*blurElement/.test(view));
  assert(/back: function\(\) \{\s*resolveElement\('closeUpdateApp'\)\.click\(\);/.test(view));
}

// Every opening starts at the top, and the notes are wrapped for their style
{
  const dialog = extractFunction(index, 'updateAppDialog');
  assert(/updateAppDialog\[0\]\.showModal\(\);[\s\S]*?updateAppDialogContent\.scrollTop = 0;\s*updateDialogScrollHints\(updateAppDialogContent\);/.test(dialog));
  assert(/'<span class="release-notes">' \+ releaseNotes \+ '<\/span>'/.test(dialog));
}

// The style: the dialog is a column whose middle scrolls. The rule is for the open dialog only, or it would show a closed one
assert(/#updateAppDialog\[open\] \{\s*display: flex;\s*flex-direction: column;[^}]*overflow: hidden;/.test(uiCss));
assert(!/#updateAppDialog \{[^}]*display:/.test(uiCss));
assert(/#updateAppDialog \.mdl-dialog__content \{\s*flex: 1 1 auto;\s*min-height: 0;\s*overflow-y: auto;/.test(uiCss));
assert(/#updateAppDialog \.mdl-dialog__actions \{\s*flex: none;/.test(uiCss));
assert(/#updateAppDialog \.mdl-dialog__content\.has-more-below \{[^}]*mask-image: linear-gradient\(to bottom, #000 calc\(100% - 72px\), transparent\);/.test(uiCss));
assert(/\.release-notes__heading, \.release-notes__item \{\s*display: block;/.test(uiCss));

console.log('update_dialog_tests: PASS');
