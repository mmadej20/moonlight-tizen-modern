(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.LibraryOrderSupport = api;
  }
}(typeof self !== 'undefined' ? self : this, function() {
  'use strict';

  var APP_SORT_ORDERS = ['az', 'za', 'recent', 'host'];
  var FAVORITE_APPS_KEY_PREFIX = 'favoriteApps_';
  var RECENT_APPS_KEY_PREFIX = 'recentApps_';
  var RECENT_APPS_MAX = 50;

  var titleCollator = null;

  function getTitleCollator() {
    if (!titleCollator) {
      if (typeof Intl !== 'undefined' && typeof Intl.Collator === 'function') {
        var collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        titleCollator = function(a, b) {
          return collator.compare(a, b);
        };
      } else {
        titleCollator = function(a, b) {
          return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
        };
      }
    }
    return titleCollator;
  }

  // Warm the collator while idle so opening the first library list does not pay collation setup cost
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(getTitleCollator, { timeout: 10000 });
  }

  // Migrate legacy boolean switch values (true -> 'za', false/null -> 'az') and clamp unknown values to 'az'
  function parseAppSortOrder(value) {
    if (value === true) {
      return 'za';
    }
    if (value === false || value === null || value === undefined) {
      return 'az';
    }
    var normalized = String(value);
    return APP_SORT_ORDERS.indexOf(normalized) >= 0 ? normalized : APP_SORT_ORDERS[0];
  }

  function normalizeTitle(title) {
    return String(title === null || title === undefined ? '' : title).trim().toLowerCase();
  }

  function appEntryFrom(app) {
    if (!app || typeof app !== 'object') {
      return null;
    }
    var id = app.id !== undefined && app.id !== null ? String(app.id) : '';
    var uuid = app.uuid ? String(app.uuid) : '';
    var title = app.title !== undefined && app.title !== null ? String(app.title) : '';
    if (!id && !uuid && !title) {
      return null;
    }
    var entry = {};
    if (uuid) entry.uuid = uuid;
    if (id) entry.id = id;
    if (title) entry.title = title;
    return entry;
  }

  function findAppEntry(entries, app) {
    if (!Array.isArray(entries) || !app) {
      return -1;
    }
    var hasAppId = app.id !== undefined && app.id !== null && String(app.id) !== '';
    // Prefer exact UUID match first, then ID match, then normalized title match (only when an ID is missing)
    if (app.uuid) {
      for (var u = 0; u < entries.length; u++) {
        if (entries[u] && entries[u].uuid && String(entries[u].uuid) === String(app.uuid)) {
          return u;
        }
      }
    }
    if (hasAppId) {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (!entry) continue;
        if (entry.uuid && app.uuid && String(entry.uuid) !== String(app.uuid)) {
          continue;
        }
        if (entry.id !== undefined && entry.id !== null && String(entry.id) === String(app.id)) {
          return i;
        }
      }
    }
    var targetTitle = normalizeTitle(app.title);
    if (targetTitle) {
      for (var t = 0; t < entries.length; t++) {
        var titleEntry = entries[t];
        if (!titleEntry) continue;
        if (titleEntry.uuid && app.uuid && String(titleEntry.uuid) !== String(app.uuid)) {
          continue;
        }
        var hasEntryId = titleEntry.id !== undefined && titleEntry.id !== null && String(titleEntry.id) !== '';
        if (hasEntryId && hasAppId && String(titleEntry.id) !== String(app.id)) {
          continue;
        }
        if (normalizeTitle(titleEntry.title) === targetTitle) {
          return t;
        }
      }
    }
    return -1;
  }

  function loadAppEntries(storage, prefix, serverUid) {
    if (!storage || !serverUid) {
      return [];
    }
    try {
      var raw = storage.getItem(prefix + serverUid);
      if (!raw) {
        return [];
      }
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      var result = [];
      for (var i = 0; i < parsed.length; i++) {
        var item = appEntryFrom(parsed[i]);
        if (item) {
          result.push(item);
        }
      }
      return result;
    } catch (error) {
      return [];
    }
  }

  function saveAppEntries(storage, prefix, serverUid, entries) {
    if (!storage || !serverUid) {
      return false;
    }
    try {
      if (!Array.isArray(entries) || entries.length === 0) {
        storage.removeItem(prefix + serverUid);
      } else {
        storage.setItem(prefix + serverUid, JSON.stringify(entries));
      }
      return true;
    } catch (error) {
      // Storage quota or unavailable storage must not break library browsing
      return false;
    }
  }

  function loadFavoriteApps(serverUid, storage) {
    var store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return loadAppEntries(store, FAVORITE_APPS_KEY_PREFIX, serverUid);
  }

  function saveFavoriteApps(serverUid, favoriteApps, storage) {
    var store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return saveAppEntries(store, FAVORITE_APPS_KEY_PREFIX, serverUid, favoriteApps);
  }

  function loadRecentApps(serverUid, storage) {
    var store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    var recent = loadAppEntries(store, RECENT_APPS_KEY_PREFIX, serverUid);
    if (recent.length === 0 && store && serverUid) {
      try {
        var lastOpened = store.getItem('lastOpenedApp_' + serverUid);
        if (lastOpened) {
          return [{ id: String(lastOpened), title: '' }];
        }
      } catch (error) {
        return [];
      }
    }
    return recent;
  }

  function saveRecentApps(serverUid, recentApps, storage) {
    var store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return saveAppEntries(store, RECENT_APPS_KEY_PREFIX, serverUid, recentApps);
  }

  function isAppFavorite(favoriteApps, app) {
    return findAppEntry(favoriteApps, app) >= 0;
  }

  function toggleFavoriteApp(favoriteApps, app) {
    var list = Array.isArray(favoriteApps) ? favoriteApps.slice() : [];
    var idx = findAppEntry(list, app);
    if (idx >= 0) {
      list.splice(idx, 1);
      return { favorites: list, favorite: false };
    }
    var entry = appEntryFrom(app);
    if (entry) {
      list.push(entry);
      return { favorites: list, favorite: true };
    }
    return { favorites: list, favorite: false };
  }

  function recordRecentApp(recentApps, app) {
    var list = Array.isArray(recentApps) ? recentApps.slice() : [];
    var idx = findAppEntry(list, app);
    if (idx >= 0) {
      list.splice(idx, 1);
    }
    var entry = appEntryFrom(app);
    if (entry) {
      list.unshift(entry);
    }
    return list.slice(0, RECENT_APPS_MAX);
  }

  // Order apps with favorites pinned first; within each group apply az, za, recent, or host order.
  // Original index breaks ties so sorting stays stable on Chromium 69 (Tizen 5.5).
  function orderAppList(appList, sortOrder, favoriteApps, recentApps) {
    if (!Array.isArray(appList)) {
      return [];
    }
    var order = parseAppSortOrder(sortOrder);
    var favorites = Array.isArray(favoriteApps) ? favoriteApps : [];
    var recent = Array.isArray(recentApps) ? recentApps : [];
    var compareTitles = getTitleCollator();
    var byTitle = function(a, b) {
      return compareTitles(String(a && a.title || ''), String(b && b.title || ''));
    };
    var recentRank = function(app) {
      var pos = findAppEntry(recent, app);
      return pos >= 0 ? pos : recent.length;
    };
    var entries = appList.map(function(app, index) {
      return {
        app: app,
        index: index,
        favorite: findAppEntry(favorites, app) >= 0,
        rank: order === 'recent' ? recentRank(app) : 0
      };
    });
    entries.sort(function(a, b) {
      var result = (a.favorite ? 0 : 1) - (b.favorite ? 0 : 1);
      if (result === 0 && order === 'recent') {
        result = a.rank - b.rank || byTitle(a.app, b.app);
      } else if (result === 0 && order === 'za') {
        result = byTitle(b.app, a.app);
      } else if (result === 0 && order === 'az') {
        result = byTitle(a.app, b.app);
      }
      return result || (a.index - b.index);
    });
    return entries.map(function(entry) {
      return entry.app;
    });
  }

  return {
    APP_SORT_ORDERS: APP_SORT_ORDERS,
    FAVORITE_APPS_KEY_PREFIX: FAVORITE_APPS_KEY_PREFIX,
    RECENT_APPS_KEY_PREFIX: RECENT_APPS_KEY_PREFIX,
    RECENT_APPS_MAX: RECENT_APPS_MAX,
    parseAppSortOrder: parseAppSortOrder,
    findAppEntry: findAppEntry,
    loadFavoriteApps: loadFavoriteApps,
    saveFavoriteApps: saveFavoriteApps,
    loadRecentApps: loadRecentApps,
    saveRecentApps: saveRecentApps,
    isAppFavorite: isAppFavorite,
    toggleFavoriteApp: toggleFavoriteApp,
    recordRecentApp: recordRecentApp,
    orderAppList: orderAppList
  };
}));
