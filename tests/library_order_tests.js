'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const libraryOrderSource = fs.readFileSync('wasm/platform/library_order.js', 'utf8').replace(/\r\n/g, '\n');
const utilsSource = fs.readFileSync('wasm/static/js/utils.js', 'utf8').replace(/\r\n/g, '\n');
const indexSource = fs.readFileSync('wasm/platform/index.js', 'utf8').replace(/\r\n/g, '\n');
const navigationSource = fs.readFileSync('wasm/platform/navigation.js', 'utf8').replace(/\r\n/g, '\n');

// Full-file syntax check
new vm.Script(libraryOrderSource, { filename: 'wasm/platform/library_order.js' });
new vm.Script(utilsSource, { filename: 'wasm/static/js/utils.js' });
new vm.Script(indexSource, { filename: 'wasm/platform/index.js' });

const support = require('../wasm/platform/library_order.js');

// parseAppSortOrder including legacy boolean migration
assert.strictEqual(support.parseAppSortOrder('az'), 'az');
assert.strictEqual(support.parseAppSortOrder('za'), 'za');
assert.strictEqual(support.parseAppSortOrder('recent'), 'recent');
assert.strictEqual(support.parseAppSortOrder('host'), 'host');
assert.strictEqual(support.parseAppSortOrder(true), 'za');
assert.strictEqual(support.parseAppSortOrder(false), 'az');
assert.strictEqual(support.parseAppSortOrder(null), 'az');
assert.strictEqual(support.parseAppSortOrder(undefined), 'az');
assert.strictEqual(support.parseAppSortOrder('unknown'), 'az');

function makeStorage(initial) {
  const data = Object.assign({}, initial || {});
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    dump: () => Object.assign({}, data)
  };
}

// Per-host favorites and recent storage, seeding from legacy lastOpenedApp_<uid>
{
  const storage = makeStorage({ lastOpenedApp_hostA: '20' });
  const app1 = { id: '10', uuid: 'u-10', title: 'Zeta' };
  const app2 = { id: '20', uuid: 'u-20', title: 'Alpha' };
  const app3 = { id: '30', title: 'beta' };

  const seeded = support.loadRecentApps('hostA', storage);
  assert.deepStrictEqual(seeded, [{ id: '20', title: '' }]);
  assert.deepStrictEqual(support.loadRecentApps('hostB', storage), []);

  let favsA = support.loadFavoriteApps('hostA', storage);
  assert.strictEqual(favsA.length, 0);
  const added = support.toggleFavoriteApp(favsA, app1);
  assert.strictEqual(added.favorite, true);
  support.saveFavoriteApps('hostA', added.favorites, storage);

  // Scoped per host
  assert.strictEqual(support.isAppFavorite(support.loadFavoriteApps('hostA', storage), app1), true);
  assert.strictEqual(support.isAppFavorite(support.loadFavoriteApps('hostB', storage), app1), false);

  // UUID match takes precedence even if numeric id changed
  assert.strictEqual(
    support.isAppFavorite(support.loadFavoriteApps('hostA', storage), { id: '999', uuid: 'u-10', title: 'Renamed' }),
    true
  );
  // Conflicting UUID does NOT match by id/title
  assert.strictEqual(
    support.isAppFavorite(support.loadFavoriteApps('hostA', storage), { id: '10', uuid: 'u-other', title: 'Zeta' }),
    false
  );
  // Title fallback only matches when an ID is missing, never across unequal IDs
  const dupTitleFavs = support.toggleFavoriteApp([], { id: '6', title: 'Desktop' }).favorites;
  assert.strictEqual(support.isAppFavorite(dupTitleFavs, { id: '6', title: 'Desktop' }), true);
  assert.strictEqual(support.isAppFavorite(dupTitleFavs, { id: '7', title: 'Desktop' }), false);

  // Removing favorite cleans storage key
  const removed = support.toggleFavoriteApp(support.loadFavoriteApps('hostA', storage), app1);
  assert.strictEqual(removed.favorite, false);
  support.saveFavoriteApps('hostA', removed.favorites, storage);
  assert.strictEqual(storage.getItem('favoriteApps_hostA'), null);

  // Recent dedupe + cap
  let recent = [];
  for (let i = 0; i < 60; i++) {
    recent = support.recordRecentApp(recent, { id: String(i), title: 'Game ' + i });
  }
  assert.strictEqual(recent.length, support.RECENT_APPS_MAX);
  assert.strictEqual(recent[0].id, '59');
  recent = support.recordRecentApp(recent, { id: '50', title: 'Game 50' });
  assert.strictEqual(recent.length, support.RECENT_APPS_MAX);
  assert.strictEqual(recent[0].id, '50');
  assert.strictEqual(recent.filter((e) => e.id === '50').length, 1);
}

// orderAppList across all 4 modes with favorites pinned first and stable tie-breaking
{
  const apps = [
    { id: '1', title: 'Charlie' },
    { id: '2', title: 'alpha' },
    { id: '3', title: 'Bravo' },
    { id: '4', title: 'Game 10' },
    { id: '5', title: 'Game 2' },
    { id: '6', title: 'Same' },
    { id: '7', title: 'Same' }
  ];
  const favs = [{ id: '1', title: 'Charlie' }, { id: '2', title: 'alpha' }];
  const recent = [{ id: '3', title: 'Bravo' }, { id: '2', title: 'alpha' }];

  const titles = (list) => list.map((a) => a.id);
  assert.deepStrictEqual(titles(support.orderAppList(apps, 'az', favs, recent)), ['2', '1', '3', '5', '4', '6', '7']);
  assert.deepStrictEqual(titles(support.orderAppList(apps, 'za', favs, recent)), ['1', '2', '6', '7', '4', '5', '3']);
  assert.deepStrictEqual(titles(support.orderAppList(apps, 'recent', favs, recent)), ['2', '1', '3', '5', '4', '6', '7']);
  assert.deepStrictEqual(titles(support.orderAppList(apps, 'host', favs, recent)), ['1', '2', '3', '4', '5', '6', '7']);
  // Legacy boolean true maps to 'za'
  assert.deepStrictEqual(titles(support.orderAppList(apps, true, [], [])), ['6', '7', '4', '5', '1', '3', '2']);
}

// index.js toggleFocusedAppFavorite reorders tiles in place, preserves focus, and syncs Smart Hub _previewApps
{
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
  const storage = makeStorage();
  const makeTile = (id) => {
    const cls = new Set();
    return {
      id: 'game-container-' + id,
      focused: false,
      classList: {
        toggle: (name, force) => { if (force) cls.add(name); else cls.delete(name); },
        contains: (name) => cls.has(name)
      },
      focus() { this.focused = true; }
    };
  };
  const tile1 = makeTile('1');
  const tile2 = makeTile('2');
  const tiles = { 'game-container-1': tile1, 'game-container-2': tile2 };
  const order = [];
  const grid = {
    appendChild(child) {
      const idx = order.indexOf(child);
      if (idx >= 0) order.splice(idx, 1);
      order.push(child);
    }
  };
  order.push(tile1, tile2);
  let savedPreview = false;
  let updatedPreview = false;
  const revoked = [];
  const ctx = {
    localStorage: storage,
    isInGame: false,
    isDialogOpen: false,
    _isSmartHubSupported: true,
    activeAppsHost: { serverUid: 'host1' },
    activeAppsList: [{ id: '1', title: 'Alpha' }, { id: '2', title: 'Zeta' }],
    activeBoxArtObjectUrls: ['blob:a', 'blob:b'],
    _previewApps: { host1: { apps: [{ id: '1', title: 'Alpha' }, { id: '2', title: 'Zeta' }] } },
    Views: { Apps: { view: { index: 1, current: () => tile2 } } },
    URL: { revokeObjectURL: (u) => revoked.push(u) },
    document: {
      getElementById: (id) => {
        if (id === 'apps-screen') return { style: { display: 'block' } };
        if (id === 'game-grid') return grid;
        if (id === 'selectSortAppsList') return { getAttribute: () => 'az', dataset: { value: 'az' } };
        return tiles[id] || null;
      }
    },
    centerInRow() {},
    savePreviewApps: () => { savedPreview = true; },
    updatePreviewData: () => { updatedPreview = true; }
  };
  vm.createContext(ctx);
  vm.runInContext(libraryOrderSource, ctx);
  vm.runInContext([
    'revokeBoxArtObjectUrls', 'getAppSortOrder', 'orderHostApps', 'toggleFocusedAppFavorite'
  ].map((n) => extractFunction(indexSource, n)).join('\n'), ctx);

  assert.strictEqual(ctx.toggleFocusedAppFavorite(), true);
  assert.strictEqual(order[0].id, 'game-container-2', 'favorited tile pinned first in grid');
  assert(tile2.classList.contains('is-favorite'));
  assert.strictEqual(ctx.Views.Apps.view.index, 0, 'view index follows moved tile');
  assert.strictEqual(tile2.focused, true, 'focus stays on toggled tile');
  assert.strictEqual(ctx._previewApps.host1.apps[0].id, '2', 'Smart Hub preview order stays synced');
  assert(savedPreview && updatedPreview);

  ctx.revokeBoxArtObjectUrls();
  assert.deepStrictEqual(revoked.sort(), ['blob:a', 'blob:b']);
  assert.strictEqual(ctx.activeBoxArtObjectUrls.length, 0);

  // Guard: toggleFocusedAppFavorite does nothing when Views.AppsNav is active
  ctx.Navigation = { current: () => ctx.Views.AppsNav };
  ctx.Views.AppsNav = {};
  assert.strictEqual(ctx.toggleFocusedAppFavorite(), false);

  // Guard: toggleFocusedAppFavorite does not mutate DOM when localStorage write fails
  ctx.Navigation = { current: () => ctx.Views.Apps };
  ctx.localStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded'); },
    removeItem: () => { throw new Error('quota exceeded'); }
  };
  assert.strictEqual(ctx.toggleFocusedAppFavorite(), false);
}

// SelectSortAppsListMenu.back() and SelectStatsPositionMenu.back() call closeActiveVisibleMenu()
assert(/SelectSortAppsListMenu:[\s\S]*?back: function\(\) \{\s*closeActiveVisibleMenu\(\);\s*focusElement\('selectSortAppsList'\);/.test(navigationSource));
assert(/SelectStatsPositionMenu:[\s\S]*?back: function\(\) \{\s*closeActiveVisibleMenu\(\);\s*focusElement\('selectStatsPosition'\);/.test(navigationSource));
assert(/current:\s*Stack\.get/.test(navigationSource));

// saveSortAppsList, restoreDefaultsSettingsValues, and loadUserDataCb wire 4-mode sort cleanly
assert(/function saveSortAppsList\(\)[\s\S]*?storeData\('sortAppsList', chosenOrder, null\)[\s\S]*?orderHostApps/.test(indexSource));
assert(/const defaultSortAppsList = 'az';[\s\S]*?applyAppSortOrder\(defaultSortAppsList\)[\s\S]*?savePreviewApps/.test(indexSource));
assert(/getData\('sortAppsList', function\(previousValue\) \{\s*if \(typeof applyAppSortOrder === 'function'\) \{\s*applyAppSortOrder\(previousValue \? previousValue\.sortAppsList : 'az'\);/.test(indexSource));

console.log('library_order_tests: PASS');
