// Audio scheduler for the Web Audio backend.
//
// The WASM module decodes each Opus packet on its own audio thread, converts it to planar
// 32-bit float samples and then calls _audReceiveFrame() on the main thread with a pointer to
// those samples. The frames are scheduled against the audio hardware clock instead of being
// polled by a timer, so the TV throttling the timers while an overlay is on screen cannot
// interrupt playback.
//
// The audio context is created by startAudioScheduler() from the user gesture that starts
// the stream, because the autoplay policy blocks contexts created outside of a gesture.
//
// Two properties of the schedule matter for the playback to stay free of artifacts:
//
// - Frames must be scheduled far enough ahead of the audio hardware clock that a stall of the
//   main thread cannot push the start of a frame into the past. That distance is the jitter
//   buffer, and it is both the target the schedule is primed to and the delay the audio is
//   played with. Scheduling a frame in the past leaves a hole in the output that is heard as
//   a click, so the schedule is primed to the whole jitter buffer again whenever it happens.
//
// - Frames must be handed to the audio hardware at its own sample rate. A frame submitted at a
//   different rate is resampled by the browser on its own, without any state carried over from
//   the frame before it, which is heard as a continuous buzz on the boundary of every frame.
//   The scheduler therefore resamples the stream itself whenever the audio context could not
//   be opened at the sample rate of the stream or while Audio clock sync steers the clock.

// Interval between two lines of scheduler statistics, in milliseconds
var AUD_STATS_INTERVAL_MS = 5000;

// Jitter buffer target used when the WASM module has not published one yet, in milliseconds
var AUD_DEFAULT_TARGET_MS = 100;

// Largest correction of the resampling ratio (±500 ppm = ±0.05%), inaudible in pitch
var AUD_SYNC_MAX_CORRECTION = 500e-6;

// Correction per second of lead error: a 5 ms error reaches the limit
var AUD_SYNC_GAIN = 0.1;

// Lead error hysteresis band (start at 2 ms, stop at 0.5 ms), in seconds
var AUD_SYNC_START_SECONDS = 0.002;
var AUD_SYNC_STOP_SECONDS = 0.0005;

// Smoothing of the lead per frame (about 1 s at 5 ms frames)
var AUD_SYNC_SMOOTHING = 0.005;

// Smoothing of the average schedule lead for overlay jitter measurement
var AUD_JITTER_SMOOTHING = 0.005;

// Minimum session length before suggesting a smaller jitter buffer (10 minutes)
var AUD_SUGGESTION_MIN_MS = 10 * 60 * 1000;

// Shortest gap without audio packets that counts as a host silence pause, in ms
var AUD_HOST_PAUSE_MIN_MS = 250;

// ITU-R BS.775 normalized downmix weights for 5.1 / 7.1 -> stereo (FL, FR, FC, LFE, BL, BR, SL, SR)
// Divided by the worst-case positive channel sum per ear so correlated full-scale audio never clips.
var AUD_DOWNMIX_CENTER = 0.70710678;
var AUD_DOWNMIX_SURROUND = 0.70710678;
var AUD_DOWNMIX_LFE = 0.25;
var AUD_DOWNMIX_SCALE_51 = 1.0 / (1.0 + AUD_DOWNMIX_CENTER + AUD_DOWNMIX_SURROUND + AUD_DOWNMIX_LFE);
var AUD_DOWNMIX_SCALE_71 = 1.0 / (1.0 + AUD_DOWNMIX_CENTER + 2.0 * AUD_DOWNMIX_SURROUND + AUD_DOWNMIX_LFE);

// Audio context rendering the stream, or null while the EMSS backend is selected
var _audContext = null;

// Time on the audio hardware clock, in seconds, at which the next frame should start playing
var _audNextTime = 0.0;

// Whether frames are currently being accepted, so that frames decoded just before the stream
// ended are dropped instead of being played over the user interface
var _audRunning = false;

// Native callbacks carry the scheduler generation captured at stream start.
var _audGeneration = 0;

// Sample rate of the stream in Hz, as reported by the WASM module with the frames it decodes
var _audStreamRate = 0;

// Number of samples of the stream consumed for every sample handed to the audio hardware. This
// is 1 while the audio context runs at the sample rate of the stream without clock sync active.
var _audRatio = 1.0;

// Base ratio of stream sample rate to audio context sample rate
var _audBaseRatio = 1.0;

// Position of the next output sample within the current frame, in samples of the stream. It is
// carried over from one frame to the next so that resampling never restarts mid stream.
var _audPhase = 0.0;

// Last three samples of the previous frame of each output channel, used by Catmull-Rom interpolation
var _audTail = null;

// Reusable planar stereo scratch buffer for 5.1/7.1 -> stereo downmix
var _audDownmixBuf = null;

// Audio clock sync state (steers resampling ratio within ±500 ppm)
var _audClockSync = false;
var _audLeadFiltered = 0.0;
var _audCorrection = 0.0;

// Catch-up state after a resync to trim the backlog that piled up during a stall
var _audCatchUp = false;
var _audLastWallMs = 0.0;
var _audResyncTime = 0.0;

// Counters of the current statistics interval, described in _audLogStatistics()
var _audStats = null;

// Totals of the whole session and jitter measurement for the performance overlay
var _audSession = null;

function _audNowMs() {
  if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function _audResetSession() {
  _audSession = {
    since: Date.now(),
    underruns: 0,
    droppedFull: 0,
    droppedEmpty: 0,
    droppedCatchUp: 0,
    decoderGaps: 0,
    notRunning: 0,
    leadAverage: 0.0,
    maxDeficitMs: 0.0,
    windowLeadMin: Infinity,
    windowLeadSum: 0.0,
    windowLeadCount: 0,
  };
}

function _audRecordSessionLead(rawLead) {
  var session = _audSession;
  if (!session) {
    return;
  }
  var leadMs = rawLead * 1000.0;
  if (leadMs < session.windowLeadMin) {
    session.windowLeadMin = leadMs;
  }
  session.windowLeadSum += leadMs;
  session.windowLeadCount++;
  if (session.leadAverage > 0) {
    var deficitMs = (session.leadAverage - rawLead) * 1000.0;
    if (deficitMs > session.maxDeficitMs) {
      session.maxDeficitMs = deficitMs;
    }
  }
}

// Reset the counters of the statistics interval
function _audResetStatistics() {
  _audStats = {
    since: Date.now(),
    received: 0,
    scheduled: 0,
    droppedFull: 0,
    droppedEmpty: 0,
    droppedCatchUp: 0,
    notRunning: 0,
    resyncs: 0,
    underruns: 0,
    decoderGaps: 0,
    lastSequence: -1,
    headroomMin: Infinity,
    headroomMax: -Infinity,
    headroomSum: 0.0,
    // Distribution of the distance between the start of a frame and the audio hardware clock,
    // in the buckets below zero, 0 to 10, 10 to 25, 25 to 50, 50 to 100 and over 100 ms
    histogram: [0, 0, 0, 0, 0, 0],
  };
}

// Record the distance between the start of a scheduled frame and the audio hardware clock
function _audRecordHeadroom(headroomSeconds) {
  var headroom = headroomSeconds * 1000.0;
  var stats = _audStats;

  stats.headroomSum += headroom;
  if (headroom < stats.headroomMin) {
    stats.headroomMin = headroom;
  }
  if (headroom > stats.headroomMax) {
    stats.headroomMax = headroom;
  }

  var bucket = headroom < 0 ? 0
    : headroom < 10 ? 1
    : headroom < 25 ? 2
    : headroom < 50 ? 3
    : headroom < 100 ? 4
    : 5;
  stats.histogram[bucket]++;
}

// Log one line of scheduler statistics once the interval elapsed, or immediately when forced.
function _audLogStatistics(force) {
  var stats = _audStats;
  if (!force && Date.now() - stats.since < AUD_STATS_INTERVAL_MS) {
    return;
  }

  var context = _audContext;
  var average = stats.scheduled > 0 ? stats.headroomSum / stats.scheduled : 0;
  var format = function(value) {
    return isFinite(value) ? value.toFixed(1) : 'n/a';
  };

  console.log('%c[audio.js, statistics]', 'color: teal;',
    'rate=' + _audStreamRate + '/' + (context ? context.sampleRate : 0) + ' Hz' +
    ' ratio=' + _audRatio.toFixed(4) +
    ' | latency base=' + format(context ? context.baseLatency * 1000.0 : NaN) + ' ms' +
    ' output=' + format(context && context.outputLatency ? context.outputLatency * 1000.0 : NaN) + ' ms' +
    ' | frames received=' + stats.received +
    ' scheduled=' + stats.scheduled +
    ' dropped=' + stats.droppedFull +
    ' empty=' + stats.droppedEmpty +
    ' trimmed=' + stats.droppedCatchUp +
    ' idle=' + stats.notRunning +
    ' | resync=' + stats.resyncs +
    ' underrun=' + stats.underruns +
    ' gaps=' + stats.decoderGaps +
    ' | sync=' + (_audClockSync ? (_audCorrection * 1e6).toFixed(0) + ' ppm' : 'off') +
    ' | headroom min=' + format(stats.headroomMin) +
    ' avg=' + format(average) +
    ' max=' + format(stats.headroomMax) + ' ms' +
    ' | histogram <0=' + stats.histogram[0] +
    ' 0-10=' + stats.histogram[1] +
    ' 10-25=' + stats.histogram[2] +
    ' 25-50=' + stats.histogram[3] +
    ' 50-100=' + stats.histogram[4] +
    ' 100+=' + stats.histogram[5]);

  var lastSequence = stats.lastSequence;
  _audResetStatistics();
  _audStats.lastSequence = lastSequence;
}

// Create the audio context and start accepting decoded frames. This must be called from a
// user gesture handler, as the audio context is otherwise blocked by the autoplay policy.
function startAudioScheduler() {
  stopAudioScheduler();

  var AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    console.error('%c[audio.js, startAudioScheduler]', 'color: teal;', 'Error: The Web Audio API is not available on this device!');
    return;
  }

  try {
    // Request the stream sample rate and the lowest latency the device can provide
    _audContext = new AudioContextConstructor({ sampleRate: 48000, latencyHint: 'interactive' });
  } catch (error) {
    console.warn('%c[audio.js, startAudioScheduler]', 'color: teal;', 'Falling back to the default audio context options: ' + error);
    try {
      _audContext = new AudioContextConstructor();
    } catch (fallbackError) {
      console.error('%c[audio.js, startAudioScheduler]', 'color: teal;', 'Error: Failed to create AudioContext: ' + fallbackError);
      _audContext = null;
      _audRunning = false;
      return;
    }
  }

  _audNextTime = 0.0;
  _audRunning = true;
  _audStreamRate = 0;
  _audRatio = 1.0;
  _audBaseRatio = 1.0;
  _audPhase = 0.0;
  _audTail = null;
  _audClockSync = !!window._mlAudioClockSync;
  _audLeadFiltered = 0.0;
  _audCorrection = 0.0;
  _audCatchUp = false;
  _audLastWallMs = 0.0;
  _audResyncTime = 0.0;
  window._mlAudioFrameErrors = 0;
  _audResetStatistics();
  _audResetSession();

  // Report the state of the audio path, which the TV may reopen at a different sample rate or
  // suspend altogether when a picture mode such as Game Mode reroutes its audio output
  _audContext.onstatechange = function() {
    if (!_audContext) {
      return;
    }
    console.log('%c[audio.js, startAudioScheduler]', 'color: teal;', 'The audio context changed its state to ' + _audContext.state + '.');
    _audNextTime = 0.0;
  };

  console.log('%c[audio.js, startAudioScheduler]', 'color: teal;',
    'Started the audio scheduler with a sample rate of ' + _audContext.sampleRate + ' Hz,' +
    ' a base latency of ' + (_audContext.baseLatency * 1000.0).toFixed(1) + ' ms,' +
    ' an output latency of ' + ((_audContext.outputLatency || 0) * 1000.0).toFixed(1) + ' ms and' +
    ' up to ' + _audContext.destination.maxChannelCount + ' output channels.');
}

// Stop accepting decoded frames and release the audio context
function stopAudioScheduler(generation) {
  if (generation !== undefined && generation !== _audGeneration) {
    return;
  }
  _audGeneration++;
  if (_audContext && _audStats) {
    _audLogStatistics(true);
  }

  _audRunning = false;
  _audNextTime = 0.0;
  _audStreamRate = 0;
  _audRatio = 1.0;
  _audBaseRatio = 1.0;
  _audPhase = 0.0;
  _audTail = null;
  _audLeadFiltered = 0.0;
  _audCorrection = 0.0;
  _audCatchUp = false;
  _audLastWallMs = 0.0;
  _audResyncTime = 0.0;
  _audStats = null;
  _audSession = null;

  if (_audContext) {
    try {
      _audContext.onstatechange = null;
      _audContext.close();
    } catch (error) {
      console.warn('%c[audio.js, stopAudioScheduler]', 'color: teal;', 'Failed to close the audio context: ' + error);
    }
    _audContext = null;
    console.log('%c[audio.js, stopAudioScheduler]', 'color: teal;', 'Stopped the audio scheduler.');
  }
}

// Reset scheduler state for a silent stream retry without closing the user-gesture AudioContext
function resetAudioSchedulerForRetry() {
  _audGeneration++;
  if (_audContext && _audStats) {
    _audLogStatistics(true);
  }

  _audNextTime = 0.0;
  _audStreamRate = 0;
  _audRatio = 1.0;
  _audBaseRatio = 1.0;
  _audPhase = 0.0;
  _audTail = null;
  _audClockSync = !!(typeof window !== 'undefined' && window && window._mlAudioClockSync);
  _audLeadFiltered = 0.0;
  _audCorrection = 0.0;
  _audCatchUp = false;
  _audLastWallMs = 0.0;
  _audResyncTime = 0.0;
  if (_audContext) {
    if (typeof window !== 'undefined' && window) {
      window._mlAudioFrameErrors = 0;
    }
    _audRunning = true;
    _audResetStatistics();
    if (typeof _audResetSession === 'function') {
      _audResetSession();
    }
  } else {
    _audRunning = false;
    _audStats = null;
    _audSession = null;
  }
}

// Adopt the format of the stream, which is only known once the first frame has been decoded
function _audAdoptStreamFormat(sampleRate, channels) {
  _audStreamRate = sampleRate;
  _audBaseRatio = sampleRate / _audContext.sampleRate;
  _audRatio = _audBaseRatio;
  _audCorrection = 0.0;
  _audPhase = 0.0;
  _audTail = null;

  if (_audRatio !== 1.0) {
    console.warn('%c[audio.js, _audReceiveFrame]', 'color: teal;',
      'The audio context runs at ' + _audContext.sampleRate + ' Hz while the stream is ' + sampleRate + ' Hz,' +
      ' so the frames are resampled by the scheduler.');
  }

  console.log('%c[audio.js, _audReceiveFrame]', 'color: teal;',
    'Rendering ' + channels + ' channels of ' + sampleRate + ' Hz audio' +
    ' with a jitter buffer of ' + (window._mlAudioTargetMs || AUD_DEFAULT_TARGET_MS) + ' ms' +
    (_audClockSync ? ' and the clock sync enabled.' : '.'));
}

// Steer the resampling ratio so that the schedule stays at the jitter buffer target.
function _audSteerClock(lead, targetSeconds) {
  _audLeadFiltered += AUD_SYNC_SMOOTHING * (lead - _audLeadFiltered);
  var error = _audLeadFiltered - targetSeconds;

  if (_audCorrection === 0.0 && Math.abs(error) < AUD_SYNC_START_SECONDS) {
    return;
  }
  if (_audCorrection !== 0.0 && Math.abs(error) < AUD_SYNC_STOP_SECONDS) {
    var whole = Math.round(_audPhase);
    if (Math.abs(_audPhase - whole) < 0.02) {
      _audCorrection = 0.0;
      _audRatio = _audBaseRatio;
      _audPhase = whole;
    }
    return;
  }

  _audCorrection = Math.max(-AUD_SYNC_MAX_CORRECTION, Math.min(AUD_SYNC_MAX_CORRECTION, AUD_SYNC_GAIN * error));
  _audRatio = _audBaseRatio * (1.0 + _audCorrection);
}

// Downmix planar 5.1 (6 ch) or 7.1 (8 ch) PCM from Moonlight channel order
// (FL, FR, FC, LFE, BL, BR, SL, SR) into reusable planar stereo scratch buffer.
function _audDownmixFrameToStereo(heap, base, samples, channels, stride) {
  var needed = 2 * stride;
  if (!_audDownmixBuf || _audDownmixBuf.length < needed) {
    _audDownmixBuf = new Float32Array(needed);
  }
  var fl = base;
  var fr = base + stride;
  var fc = base + 2 * stride;
  var lfe = base + 3 * stride;
  var bl = base + 4 * stride;
  var br = base + 5 * stride;
  var i;
  if (channels === 6) {
    for (i = 0; i < samples; i++) {
      var common51 = AUD_DOWNMIX_CENTER * heap[fc + i] + AUD_DOWNMIX_LFE * heap[lfe + i];
      _audDownmixBuf[i] = (heap[fl + i] + common51 + AUD_DOWNMIX_SURROUND * heap[bl + i]) * AUD_DOWNMIX_SCALE_51;
      _audDownmixBuf[stride + i] = (heap[fr + i] + common51 + AUD_DOWNMIX_SURROUND * heap[br + i]) * AUD_DOWNMIX_SCALE_51;
    }
  } else {
    var sl = base + 6 * stride;
    var sr = base + 7 * stride;
    for (i = 0; i < samples; i++) {
      var common71 = AUD_DOWNMIX_CENTER * heap[fc + i] + AUD_DOWNMIX_LFE * heap[lfe + i];
      _audDownmixBuf[i] = (heap[fl + i] + common71 + AUD_DOWNMIX_SURROUND * (heap[bl + i] + heap[sl + i])) * AUD_DOWNMIX_SCALE_71;
      _audDownmixBuf[stride + i] = (heap[fr + i] + common71 + AUD_DOWNMIX_SURROUND * (heap[br + i] + heap[sr + i])) * AUD_DOWNMIX_SCALE_71;
    }
  }
  return _audDownmixBuf;
}

// Copy one frame out of the WASM heap into an audio buffer, downmixing 5.1/7.1 to stereo when
// the destination only exposes stereo, and resampling with a 4-point Catmull-Rom cubic kernel
// when the sample rates differ or Audio clock sync is steering the ratio.
function _audBuildBuffer(heapOffset, samples, channels, stride) {
  var srcHeap = Module.HEAPF32;
  var srcBase = heapOffset >> 2;
  var outChannels = channels;
  var maxChannels = _audContext.destination ? _audContext.destination.maxChannelCount : 0;
  if ((channels === 6 || channels === 8) && maxChannels > 0 && maxChannels <= 2) {
    srcHeap = _audDownmixFrameToStereo(srcHeap, srcBase, samples, channels, stride);
    srcBase = 0;
    outChannels = 2;
  }

  var channel;

  // Copy the frame as it is until the resampler has been used for the first time
  if (_audRatio === 1.0 && _audTail === null) {
    var direct = _audContext.createBuffer(outChannels, samples, _audContext.sampleRate);
    for (channel = 0; channel < outChannels; channel++) {
      var offset = srcBase + channel * stride;
      direct.getChannelData(channel).set(srcHeap.subarray(offset, offset + samples));
    }
    return direct;
  }

  // Handle very short frames safely without reading before the start of the frame
  if (samples < 3) {
    return null;
  }

  var count = Math.max(0, Math.ceil((samples - 2 - _audPhase) / _audRatio));
  var buffer = count > 0 ? _audContext.createBuffer(outChannels, count, _audContext.sampleRate) : null;

  if (!_audTail || _audTail.length !== 3 * outChannels) {
    _audTail = new Float32Array(3 * outChannels);
  }

  for (channel = 0; channel < outChannels; channel++) {
    var source = srcBase + channel * stride;
    var tail = 3 * channel;

    if (buffer) {
      var output = buffer.getChannelData(channel);
      var position = _audPhase;
      for (var index = 0; index < count; index++) {
        var whole = Math.floor(position);
        var fraction = position - whole;
        var i0 = whole - 1;
        var i1 = whole;
        var i2 = whole + 1;
        var i3 = whole + 2;
        var x0 = i0 < 0 ? _audTail[tail + Math.max(0, Math.min(2, 3 + i0))] : srcHeap[source + Math.min(samples - 1, i0)];
        var x1 = i1 < 0 ? _audTail[tail + Math.max(0, Math.min(2, 3 + i1))] : srcHeap[source + Math.min(samples - 1, i1)];
        var x2 = i2 < 0 ? _audTail[tail + Math.max(0, Math.min(2, 3 + i2))] : srcHeap[source + Math.min(samples - 1, i2)];
        var x3 = i3 < 0 ? _audTail[tail + Math.max(0, Math.min(2, 3 + i3))] : srcHeap[source + Math.min(samples - 1, i3)];
        output[index] = x1 + 0.5 * fraction * ((x2 - x0) + fraction * ((2.0 * x0 - 5.0 * x1 + 4.0 * x2 - x3) + fraction * (3.0 * (x1 - x2) + x3 - x0)));
        position += _audRatio;
      }
    }

    _audTail[tail] = srcHeap[source + samples - 3];
    _audTail[tail + 1] = srcHeap[source + samples - 2];
    _audTail[tail + 2] = srcHeap[source + samples - 1];
  }

  _audPhase = Math.max(-2.0, _audPhase + count * _audRatio - samples);

  return buffer;
}

function _audSetTargetMs(targetMs, generation) {
  if (generation === _audGeneration && _audRunning) {
    window._mlAudioTargetMs = targetMs;
  }
}

// Schedule a decoded audio frame handed over by the WASM module
//   heapOffset   - byte offset of the planar 32-bit float samples in the WASM heap
//   samples      - number of samples per channel in the frame
//   channels     - number of channels of the frame (2 for Stereo, 6 for 5.1, 8 for 7.1)
//   sampleRate   - sample rate of the frame in Hz (48000)
//   stride       - number of samples between the channels of the frame in the WASM heap
//   sequence     - index of the frame in the stream, used to detect frames that never arrived
//   generation   - scheduler generation captured at stream start to discard stale frames
//   arrivalGapMs - ms since the previous non-PLC packet on the audio thread (0 if omitted/first/PLC)
function _audReceiveFrame(heapOffset, samples, channels, sampleRate, stride, sequence, generation, arrivalGapMs) {
  if (generation !== _audGeneration || !_audRunning || !_audContext) {
    return;
  }

  var stats = _audStats;
  stats.received++;

  if (stats.lastSequence >= 0 && sequence > stats.lastSequence + 1) {
    stats.decoderGaps += sequence - stats.lastSequence - 1;
    if (_audSession) {
      _audSession.decoderGaps += sequence - stats.lastSequence - 1;
    }
  }
  stats.lastSequence = sequence;

  if (_audContext.state !== 'running') {
    if (_audContext.state === 'suspended') {
      try {
        _audContext.resume();
      } catch (error) {
        console.warn('%c[audio.js, _audReceiveFrame]', 'color: teal;', 'Failed to resume the audio context: ' + error);
      }
    }
    stats.notRunning++;
    if (_audSession) {
      _audSession.notRunning++;
    }
    _audNextTime = 0.0;
    return;
  }

  if (sampleRate !== _audStreamRate) {
    _audAdoptStreamFormat(sampleRate, channels);
  }

  var now = _audContext.currentTime;
  var targetSeconds = (window._mlAudioTargetMs || AUD_DEFAULT_TARGET_MS) / 1000.0;
  var hostPause = (arrivalGapMs || 0) > Math.max(2000.0 * targetSeconds, AUD_HOST_PAUSE_MIN_MS);

  var wallNow = _audNowMs();
  if (_audCatchUp && (wallNow - _audLastWallMs >= 600.0 * samples / sampleRate || now >= _audResyncTime + targetSeconds)) {
    _audCatchUp = false;
  }
  _audLastWallMs = wallNow;

  var didResync = false;
  if (_audNextTime === 0.0 || _audNextTime < now) {
    if (_audNextTime !== 0.0 && !hostPause) {
      try {
        _audRecordSessionLead(_audNextTime - now);
      } catch (error) {
        _audSession = null;
      }
      stats.underruns++;
      if (_audSession) {
        _audSession.underruns++;
      }
    }
    if (_audSession) {
      _audSession.leadAverage = targetSeconds;
    }
    _audNextTime = now + targetSeconds;
    _audPhase = 0.0;
    _audTail = null;
    _audLeadFiltered = targetSeconds;
    _audCorrection = 0.0;
    _audRatio = _audBaseRatio;
    _audCatchUp = true;
    _audResyncTime = now;
    didResync = true;
    stats.resyncs++;
  }

  // Right after a resync, trim back-to-back stall backlog to target + 2 frames (capped at 1.5x).
  var catchUpLimit = Math.min(targetSeconds + 2.0 * samples / sampleRate, 1.5 * targetSeconds);
  if (_audCatchUp && _audNextTime > now + catchUpLimit) {
    stats.droppedCatchUp++;
    if (_audSession) {
      _audSession.droppedCatchUp++;
    }
    _audLogStatistics(false);
    return;
  }
  // Upper bound lowered from 2.0x to 1.5x jitter buffer to keep audio delay tight.
  if (_audNextTime > now + 1.5 * targetSeconds) {
    stats.droppedFull++;
    if (_audSession) {
      _audSession.droppedFull++;
    }
    _audLogStatistics(false);
    return;
  }

  var buffer = _audBuildBuffer(heapOffset, samples, channels, stride);
  if (!buffer) {
    stats.droppedEmpty++;
    if (_audSession) {
      _audSession.droppedEmpty++;
    }
    _audLogStatistics(false);
    return;
  }

  if (!didResync && !hostPause) {
    try {
      _audRecordSessionLead(_audNextTime - now);
    } catch (error) {
      _audSession = null;
    }
    if (_audClockSync && !_audCatchUp) {
      _audSteerClock(_audNextTime - now, targetSeconds);
    }
  }

  var source = _audContext.createBufferSource();
  source.buffer = buffer;
  source.connect(_audContext.destination);
  source.start(_audNextTime);

  _audRecordHeadroom(_audNextTime - now);
  stats.scheduled++;
  if (_audSession) {
    var lead = _audNextTime - now;
    _audSession.leadAverage = _audSession.leadAverage > 0 ? _audSession.leadAverage + AUD_JITTER_SMOOTHING * (lead - _audSession.leadAverage) : lead;
  }

  _audNextTime += buffer.duration;
  _audLogStatistics(false);
}

// Return summary lines for the performance overlay while Web Audio is active, or ''.
function getAudioStatsLines() {
  try {
    if (!_audRunning || !_audContext || !_audSession) {
      return '';
    }
    if (_audContext.state !== 'running') {
      return typeof t === 'function' ? t('Audio (Web Audio): %1$s', _audContext.state) : ('Audio (Web Audio): ' + _audContext.state);
    }

    var tr = typeof t === 'function' ? t : function(s) {
      var args = arguments;
      return s.replace(/%(\d+)\$s/g, function(_m, idx) {
        return args[parseInt(idx, 10)];
      });
    };

    var session = _audSession;
    var targetMs = window._mlAudioTargetMs || AUD_DEFAULT_TARGET_MS;
    var format = function(value) {
      return isFinite(value) ? String(Math.round(value)) : 'n/a';
    };
    var leadAverage = session.windowLeadCount > 0 ? session.windowLeadSum / session.windowLeadCount : NaN;
    var deviceLatencyMs = NaN;
    if (isFinite(_audContext.baseLatency)) {
      var outputLatency = isFinite(_audContext.outputLatency) && _audContext.outputLatency > 0 ? _audContext.outputLatency : 0;
      deviceLatencyMs = (_audContext.baseLatency + outputLatency) * 1000.0;
    }

    var suggestion;
    if (session.underruns > 0 && !_audClockSync) {
      suggestion = tr('raise to %1$s ms or enable Audio clock sync', String(Math.min(500, targetMs + 25)));
    } else if (session.underruns > 0) {
      suggestion = tr('raise to %1$s ms', String(Math.min(500, targetMs + 25)));
    } else if (!_audClockSync) {
      suggestion = tr('needs Audio clock sync');
    } else if (Date.now() - session.since < AUD_SUGGESTION_MIN_MS) {
      suggestion = tr('measuring');
    } else {
      suggestion = String(Math.min(500, Math.max(25, Math.ceil((session.maxDeficitMs + 10) / 25) * 25))) + ' ms';
    }

    var lines = tr('Audio buffer: %1$s ms, lead avg %2$s ms, min %3$s ms, browser latency %4$s ms',
      String(targetMs), format(leadAverage), format(session.windowLeadMin), format(deviceLatencyMs)) + '\n' +
      tr('Audio session: underruns %1$s, skipped %2$s, lost %3$s, buffer correction %4$s, suggested buffer %5$s',
        String(session.underruns), String(session.droppedFull + session.droppedEmpty), String(session.decoderGaps),
        _audClockSync ? (_audCorrection * 1e6).toFixed(0) + ' ppm' : tr('off'), suggestion);

    session.windowLeadMin = Infinity;
    session.windowLeadSum = 0.0;
    session.windowLeadCount = 0;
    return lines;
  } catch (error) {
    return '';
  }
}
