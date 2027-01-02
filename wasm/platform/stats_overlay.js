(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.StatsOverlaySupport = api;
  }
}(typeof self !== 'undefined' ? self : this, function() {
  'use strict';

  // The levels of the overlay, matching kPerformanceStatsOff/Compact/Full in wasm/compact_stats.hpp
  var LEVEL_OFF = 0;
  var LEVEL_COMPACT = 1;
  var LEVEL_FULL = 2;

  // The corners of the screen the overlay can sit in. The first one is the default.
  var POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

  // The graph above the full statistics: one bar per message of the full statistics (about 2 seconds), the last 60
  var GRAPH_POINTS = 60;
  // The round-trip time that the full height of the graph stands for, at least: a quiet connection stays low
  var GRAPH_MIN_SCALE_MS = 20;

  function normalizeLevel(level) {
    var n = parseInt(level, 10);
    return n === LEVEL_COMPACT || n === LEVEL_FULL ? n : LEVEL_OFF;
  }

  function normalizePosition(position) {
    return POSITIONS.indexOf(position) >= 0 ? position : POSITIONS[0];
  }

  function finiteNumber(value) {
    return typeof value === 'number' && isFinite(value) ? value : null;
  }

  // Parse the JSON of a 'StatCompactMsg: ' message (the part after the prefix), or null if it is not the figures
  function parseCompactStats(text) {
    var data;
    try {
      data = JSON.parse(String(text || '').trim());
    } catch (error) {
      return null;
    }
    if (!data || typeof data !== 'object') {
      return null;
    }
    var width = finiteNumber(data.w);
    var height = finiteNumber(data.h);
    if (width === null || height === null || width <= 0 || height <= 0) {
      return null;
    }
    var rtt = finiteNumber(data.rtt);
    var drop = finiteNumber(data.drop);
    var delay = finiteNumber(data.delay);
    return {
      width: width,
      height: height,
      fps: finiteNumber(data.fps) || 0,
      codec: typeof data.codec === 'string' ? data.codec : '',
      bits: data.bits === 10 ? 10 : 8,
      hdr: data.hdr === 1,
      renderedFps: finiteNumber(data.rfps),
      bitrateMbps: finiteNumber(data.mbps),
      rttMs: rtt !== null && rtt > 0 ? rtt : null,
      dropPercent: drop !== null && drop >= 0 ? drop : null,
      waitPacingMs: delay !== null && delay >= 0 ? delay : null
    };
  }

  // The name of a resolution: 4K, 1800p, 1440p, 1080p, 720p by its height, else width x height
  function resolutionLabel(width, height) {
    if (height >= 2160) return '4K';
    if (height === 1800) return '1800p';
    if (height === 1440) return '1440p';
    if (height === 1080) return '1080p';
    if (height === 720) return '720p';
    return width + 'x' + height;
  }

  function oneDecimal(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
  }

  // The compact line, e.g. '4K60 HEVC HDR · 59.9 fps · 74 Mb/s · RTT 3 ms · Net drops 0.1% · Wait+pacing 6.3 ms'.
  // `tr` translates a label (the translator of the page), and a figure that is not known is left out.
  function formatCompactLine(stats, tr) {
    if (!stats) {
      return '';
    }
    var translate = typeof tr === 'function' ? tr : function(text) { return text; };
    var format = resolutionLabel(stats.width, stats.height) + (stats.fps ? String(stats.fps) : '');
    if (stats.codec) {
      format += ' ' + stats.codec;
    }
    if (stats.bits === 10) {
      format += stats.hdr ? ' HDR' : ' 10-bit';
    }
    var parts = [format];
    if (stats.renderedFps !== null && stats.renderedFps !== undefined) {
      parts.push(oneDecimal(stats.renderedFps) + ' ' + translate('fps'));
    }
    if (stats.bitrateMbps !== null && stats.bitrateMbps !== undefined) {
      parts.push(Math.round(stats.bitrateMbps) + ' ' + translate('Mb/s'));
    }
    if (stats.rttMs !== null && stats.rttMs !== undefined) {
      parts.push(translate('RTT') + ' ' + Math.round(stats.rttMs) + ' ' + translate('ms'));
    }
    if (stats.dropPercent !== null && stats.dropPercent !== undefined) {
      parts.push(translate('Net drops') + ' ' + oneDecimal(stats.dropPercent) + '%');
    }
    if (stats.waitPacingMs !== null && stats.waitPacingMs !== undefined) {
      parts.push(translate('Wait+pacing') + ' ' + oneDecimal(stats.waitPacingMs) + ' ' + translate('ms'));
    }
    return parts.join(' \u00b7 ');
  }

  // Split the body of a 'StatMsg: ' message into the figures of the graph (its first line, a JSON object) and the text.
  // A message from before the figures, or with figures that do not parse, is all text.
  function parseFullStats(body) {
    var text = String(body === null || body === undefined ? '' : body);
    var newline = text.indexOf('\n');
    var first = newline >= 0 ? text.slice(0, newline) : text;
    if (first.charAt(0) === '{') {
      var data = null;
      try {
        data = JSON.parse(first);
      } catch (error) {
        data = null;
      }
      if (data && typeof data === 'object' && ('rtt' in data || 'lost' in data)) {
        var rtt = finiteNumber(data.rtt);
        var lost = finiteNumber(data.lost);
        return {
          point: { rttMs: rtt !== null && rtt > 0 ? rtt : null, lost: lost !== null && lost > 0 ? lost : 0 },
          text: newline >= 0 ? text.slice(newline + 1) : ''
        };
      }
    }
    return { point: null, text: text };
  }

  // The last points of the graph: the round-trip time of each message of the full statistics and whether frames were lost
  function createGraph(maxPoints) {
    var limit = maxPoints > 0 ? maxPoints : GRAPH_POINTS;
    var points = [];
    return {
      push: function(point) {
        if (!point) {
          return;
        }
        points.push({ rttMs: point.rttMs === null || point.rttMs === undefined ? null : point.rttMs, lost: point.lost || 0 });
        if (points.length > limit) {
          points.shift();
        }
      },
      clear: function() {
        points.length = 0;
      },
      points: function() {
        return points.slice();
      },
      // The round-trip time that the full height stands for: the highest of the points, never below the minimum
      scaleMs: function() {
        var max = GRAPH_MIN_SCALE_MS;
        for (var i = 0; i < points.length; i++) {
          if (points[i].rttMs !== null && points[i].rttMs > max) {
            max = points[i].rttMs;
          }
        }
        return max;
      },
      limit: limit
    };
  }

  // Draw the graph on a canvas: a bar per point from the bottom, red markers along the top for the points where frames
  // were lost. The colours are arguments so that the style stays in the style sheet of the page.
  function drawGraph(canvas, graph, colors) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      return false;
    }
    var context = canvas.getContext('2d');
    if (!context) {
      return false;
    }
    var width = canvas.width;
    var height = canvas.height;
    var palette = colors || {};
    context.clearRect(0, 0, width, height);
    var points = graph.points();
    var slot = width / graph.limit;
    var markerHeight = Math.max(3, Math.round(height / 10));
    var barArea = height - markerHeight - 1;
    var scale = graph.scaleMs();
    // The newest point is at the right edge
    var first = graph.limit - points.length;
    for (var i = 0; i < points.length; i++) {
      var x = Math.floor((first + i) * slot);
      var barWidth = Math.max(1, Math.floor(slot) - 1);
      if (points[i].rttMs !== null) {
        var barHeight = Math.max(1, Math.round(Math.min(1, points[i].rttMs / scale) * barArea));
        context.fillStyle = palette.bar || '#ffffff';
        context.fillRect(x, height - barHeight, barWidth, barHeight);
      }
      if (points[i].lost > 0) {
        context.fillStyle = palette.loss || '#ff4d4d';
        context.fillRect(x, 0, barWidth, markerHeight);
      }
    }
    return true;
  }

  return {
    LEVEL_OFF: LEVEL_OFF,
    LEVEL_COMPACT: LEVEL_COMPACT,
    LEVEL_FULL: LEVEL_FULL,
    POSITIONS: POSITIONS,
    GRAPH_POINTS: GRAPH_POINTS,
    GRAPH_MIN_SCALE_MS: GRAPH_MIN_SCALE_MS,
    normalizeLevel: normalizeLevel,
    normalizePosition: normalizePosition,
    parseCompactStats: parseCompactStats,
    resolutionLabel: resolutionLabel,
    formatCompactLine: formatCompactLine,
    parseFullStats: parseFullStats,
    createGraph: createGraph,
    drawGraph: drawGraph
  };
}));
