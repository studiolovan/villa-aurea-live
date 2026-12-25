(() => {
  const hero = document.querySelector('.villa');
  const stage = hero.querySelector('.villa__stage');
  const canvas = hero.querySelector('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  const root = document.documentElement;
  const assets = new URL('.', document.currentScript.src);
  const localFile = location.protocol === 'file:';
  const remote = !localFile && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const portrait = matchMedia('(max-aspect-ratio: 3/4)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const last = 299;
  const duration = 10400;
  const resumeDelay = 150;
  const reverseDelay = 420;
  // Begin the closing fade in the final third of a second of the pool shot.
  const closingFrame = 290;
  const clamp = n => Math.max(0, Math.min(n, 1));

  // Scroll speed changes scheduling, never the image size. Both the canvas
  // and its cover use the restored sequence, including when opened from disk.
  class Frames {
    constructor() {
      this.portrait = portrait.matches;
      this.width = this.portrait ? 1620 : 3840;
      this.height = 2160;
      this.folder = this.portrait ? 'portrait-4k/' : 'frames-4k/';
      // Keep fewer decodes queued when using the browser's local file loader.
      this.parallel = localFile || (navigator.deviceMemory || 8) < 6 ? 2 : 4;
      this.cancel = new AbortController();
      this.cache = new Map();
      this.loading = new Set();
      this.failed = new Set();
      this.wanted = [];
      this.index = -1;
      this.drawn = -1;
      this.origin = canvas.hidden ? 0 : lastDisplayed;
      this.lastChange = -Infinity;
      this.fastUntil = 0;
    }

    dispose() {
      this.cancel.abort();
      for (const image of this.cache.values()) image.close?.();
      this.cache.clear();
    }

    async load(key) {
      const url = new URL(this.folder + String(key + 1).padStart(3, '0') + '.webp', assets);
      if (!localFile && typeof createImageBitmap === 'function') {
        try {
          const response = await fetch(url, { signal: this.cancel.signal });
          if (!response.ok) throw Error('Frame unavailable');
          return await createImageBitmap(await response.blob());
        } catch (error) {
          if (this.cancel.signal.aborted) throw error;
          // Retry the same full-size file through the native image decoder.
        }
      }
      const image = new Image();
      image.decoding = 'async';
      image.fetchPriority = key === this.index ? 'high' : 'low';
      image.src = url;
      await image.decode();
      return image;
    }

    seek(index, time, destination) {
      if (index === this.index) return;
      const stride = this.index < 0 ? 1 : index - this.index;
      // Prepare forward playback as soon as we land, even after scrolling up.
      const landed = playback === 'scrubbing' && index === destination;
      const step = landed ? 1 : Math.sign(stride);
      if (Math.abs(stride) > 1 || time - this.lastChange < 22) this.fastUntil = time + 140;
      this.lastChange = time;
      this.index = index;

      // Local file decoding can lag behind a large jump. Queue the landing
      // frame early there. Over HTTP, keep a single endpoint cached during
      // a fling so changing scroll predictions don't crowd out visible frames.
      const order = [index];
      if (!landed && playback !== 'playing' && time < this.fastUntil) {
        if (localFile) order.push(destination);
        else order.push(step > 0 ? last : 0);
      } else {
        order.push(index + step, index - step);
        for (let i = 2; i <= this.parallel + 1; i++) order.push(index + i * step);
      }
      this.wanted = order.filter(i => i >= 0 && i <= last);
      this.trim();
      this.fill();
    }

    canAdvance(key) {
      const current = this.drawn < 0 ? this.origin : this.drawn;
      return key === this.index || (current < key && key < this.index) ||
        (current > key && key > this.index);
    }

    trim() {
      for (const [key,image] of this.cache) {
        if (!this.wanted.includes(key) && !this.canAdvance(key)) {
          image.close?.();
          this.cache.delete(key);
        }
      }
    }

    fill() {
      if (this !== frames || document.hidden) return;
      for (const key of this.wanted) {
        if (this.loading.size >= this.parallel) break;
        if (this.loading.has(key) || this.cache.has(key) || this.failed.has(key)) continue;
        this.loading.add(key);
        this.load(key).then(image => {
          if (this !== frames || (!this.wanted.includes(key) && !this.canAdvance(key))) {
            image.close?.();
            return;
          }
          this.cache.set(key, image);
          if (this.drawn !== this.index && this.canAdvance(key)) requestRender();
        }).catch(() => {
          this.failed.add(key);
        }).finally(() => {
          this.loading.delete(key);
          this.fill();
        });
      }
    }

    paint() {
      if (this.drawn === this.index) return;
      // Completions can arrive out of order. Present the closest ready frame
      // toward the target, never a thumbnail or a jump in the wrong direction.
      let next = -1;
      for (const key of this.cache.keys()) {
        if (this.canAdvance(key) &&
            (next < 0 || Math.abs(this.index - key) < Math.abs(this.index - next))) next = key;
      }
      if (next < 0) return;
      if (canvas.width !== this.width || canvas.height !== this.height) {
        canvas.width = this.width;
        canvas.height = this.height;
      }
      context.drawImage(this.cache.get(next), 0, 0);
      this.drawn = next;
      this.trim();
    }
  }


  // Hosted playback uses a matched pair of hardware-decodable movies.
  class Film {
    constructor() {
      this.portrait = portrait.matches;
      this.drawn = -1;
      this.reversing = false;
      this.tickEnd = 0;
      this.rateTime = 0;
      this.lastGoal = 0;
      const file = this.portrait ? 'portrait' : 'landscape';
      const opening = window.villaOpening;
      window.villaOpening = null;
      const video = this.video = opening || document.createElement('video');
      video.className = 'villa__film';
      video.setAttribute('aria-hidden', 'true');
      video.disablePictureInPicture = true;
      video.muted = video.defaultMuted = video.playsInline = true;
      video.preload = 'auto';
      this.avc = new URL('tour/' + file + '-rapid-avc.mp4', assets).href;
      if (!opening || !video.src.includes('/' + file + '-')) {
        const hevc = video.canPlayType('video/mp4; codecs="hvc1.1.6.L153.B0"');
        video.src = hevc ? new URL('tour/' + file + '-rapid-hevc.mp4', assets) : this.avc;
      }
      if (video.readyState >= 2) this.drawn = 0;
      video.style.opacity = this.drawn === 0 ? '1' : '0';
      video.onerror = () => this.fallback();
      const measure = () => {
        this.firstBytes = {time: performance.now(), end: this.buffer() + video.currentTime};
      };
      video.onloadedmetadata = measure;
      video.onprogress = () => this.prepareReverse();
      if (video.readyState >= 1) measure();
      video.onwaiting = () => {
        if (this !== frames || !this.running || this.priming || video.seeking ||
            video.paused || video.currentTime < .04 || video.ended || this.buffer() > .4) return;
        // One refill after an interruption avoids playing just a few frames
        // each time a packet arrives. Scroll input still takes over instantly.
        this.since = performance.now();
        measure();
        this.priming = this.recovering = true;
        video.pause();
        requestRender();
      };
      video.onloadeddata = video.onseeked = () => {
        if (this !== frames || video.seeking) return;
        if (!this.reversing) this.drawn = this.frame(video);
        video.style.opacity = '1';
        if (video.currentTime > .2) this.prepareReverse();
        requestRender();
      };
      video.onended = video.oncanplay = video.onplaying = requestRender;
      canvas.after(video);
      if (video.error) queueMicrotask(() => this.fallback());
    }

    dispose() {
      this.pause();
      this.dropReverse(this.back);
      this.video.onprogress = null;
      this.video.remove();
      this.video.removeAttribute('src');
      this.video.load();
    }

    fallback() {
      if (this !== frames) return;
      if (this.video.src !== this.avc) {
        this.dropReverse(this.back);
        this.noReverse = false;
        this.video.src = this.avc;
        if (this.running) this.start();
        return;
      }
      this.dispose();
      root.classList.remove('tour-video');
      frames = new Frames();
      requestRender();
    }

    pause() {
      this.priming = false;
      this.firstBytes = null;
      this.running = false;
      this.video.autoplay = false;
      if (this.frameCallback != null) this.video.cancelVideoFrameCallback(this.frameCallback);
      this.frameCallback = null;
      this.video.pause();
      this.back?.pause();
    }

    // Measure delivery from the first bytes, excluding connection setup.
    // At 1x the browser needs one second of buffered film per wall second.
    buffer(v = this.video) {
      const ranges = v.buffered;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= v.currentTime + .04 && ranges.end(i) > v.currentTime) {
          return ranges.end(i) - v.currentTime;
        }
      }
      return 0;
    }

    start(gesture = false) {
      this.running = true;
      this.recovering = false;
      this.since = performance.now();
      this.flow = null;
      this.priming = !gesture;
      if (gesture) this.play(1);
      else this.prime();
    }

    prime() {
      const v = this.video;
      const now = performance.now();
      const lead = this.buffer();
      const remaining = v.duration - v.currentTime;
      const complete = lead >= remaining - .015;
      const elapsed = (now - this.since) / 1000;
      // Show the very first frame as soon as it decodes. Build a short
      // reserve only on cold starts, never on an already buffered seek.
      const fast = lead >= .52 && elapsed < .38;
      const goal = this.recovering ? 1.0 : fast ? .52 : .76;
      const suspended = v.networkState === v.NETWORK_IDLE || v.networkState === v.NETWORK_NO_SOURCE;
      if (!complete && lead < goal && !suspended && elapsed < (this.recovering ? 5 : 1.05)) return;
      const measured = this.firstBytes && (now - this.firstBytes.time) / 1000;
      const delivery = measured > .16 ? (lead + v.currentTime - this.firstBytes.end) / measured : 1;
      // Prefer a steady cadence. Only slow down when this transfer cannot
      // sustain the rest of the film at normal speed.
      const normal = complete || fast || lead >= 2 || !lead || !measured ||
        delivery >= .92 || (lead >= .76 && elapsed < .8);
      this.play(normal ? 1 : delivery >= .79 ? .83 : delivery >= .66 ? .69 : .55);
    }

    play(rate) {
      const v = this.video;
      const source = v.src;
      this.priming = false;
      this.firstBytes = null;
      this.flow = {time: performance.now(), lead: this.buffer()};
      if (v.playbackRate !== rate) v.playbackRate = rate;
      v.play().catch(error => {
        if (this !== frames || v.src !== source || !this.running || error.name === 'AbortError') return;
        if (error.name === 'NotAllowedError') {
          this.blocked = true;
          setPlayback('manual');
        } else this.fallback();
      });
    }

    pace() {
      const v = this.video;
      const now = performance.now();
      const lead = this.buffer();
      const previous = this.flow;
      if (!previous || now - previous.time < (lead < .4 ? 230 : 600)) return;
      this.flow = {time: now, lead};
      const full = lead >= v.duration - v.currentTime - .015;
      // A shallow but growing buffer is healthy. Leave the decoder alone
      // unless data is actually running out or the connection has recovered.
      if (!full && lead < .85 && previous.lead - lead > .09 && v.playbackRate > .55) {
        v.playbackRate = Math.min(v.playbackRate, lead < .59 ? .55 : .69);
      } else if (v.playbackRate < 1 && (full || lead > 2.25) && v.duration - v.currentTime > 1) {
        v.playbackRate = v.playbackRate < .69 ? .69 : v.playbackRate < .83 ? .83 : 1;
      }
    }

    // Wake the page for each new picture and sleep while the stream buffers.
    nextPicture() {
      const v = this.video;
      if (this.priming || !v.requestVideoFrameCallback) return requestRender();
      if (this.frameCallback != null) return;
      this.frameCallback = v.requestVideoFrameCallback(() => {
        this.frameCallback = null;
        if (this.running && this === frames) requestRender();
      });
    }

    // Keep a fast drag from aborting an in-flight download on every tick.
    // Use already buffered 4K frames while moving. Once input settles, seek
    // directly to the requested frame even if a new byte range is needed.
    bufferedIndex(index) {
      const v = this.video;
      const ranges = v.buffered;
      const fps = (last + 1) / v.duration;
      const wanted = (index + 0.1) / fps;
      let edge = this.drawn;
      for (let i = 0; i < ranges.length; i++) {
        const start = ranges.start(i);
        const end = ranges.end(i);
        // Allow for byte-based time estimates and decoder lookahead.
        const safe = end >= v.duration - 0.01 ? end : end - (this.portrait ? 0.55 : 0.85);
        if (wanted >= start && (wanted <= safe ||
            (wanted <= v.currentTime && v.currentTime <= end))) return index;
        if (start <= v.currentTime && v.currentTime <= end) {
          if (wanted > safe) edge = Math.max(edge, Math.floor(safe * fps) - 1);
          else if (wanted < start) edge = Math.min(edge, Math.ceil((start + 0.45) * fps));
        }
      }
      return Math.max(0, Math.min(last, edge));
    }

    // Each file contains the same 300 pictures in opposite order. Only the
    // active decoder plays. Give the opening download priority on cold loads.
    prepareReverse(requested = false) {
      if (this.back || this.noReverse || this !== frames || reduced.matches ||
          document.hidden || this.video.readyState < 2) return;
      if (!requested && (navigator.connection?.saveData ||
          (this.buffer() < 4 && this.buffer() + this.video.currentTime < this.video.duration - .02))) return;

      const b = this.back = document.createElement('video');
      b.className = 'villa__film';
      b.setAttribute('aria-hidden', 'true');
      b.disablePictureInPicture = true;
      b.muted = b.defaultMuted = b.playsInline = true;
      b.style.opacity = '0';
      b.preload = 'auto';
      b.onerror = () => this.dropReverse(b);
      b.onseeked = b.oncanplay = b.onended = b.onplaying = requestRender;
      b.src = this.video.src.replace('-rapid-', '-reverse-');
      this.video.after(b);
    }

    dropReverse(b) {
      if (!b || b !== this.back) return;
      this.noReverse = true;
      this.reversing = false;
      this.back = null;
      b.onerror = b.onseeked = b.oncanplay = b.onended = b.onplaying = null;
      b.pause();
      b.remove();
      b.removeAttribute('src');
      b.load();
      if (this === frames) requestRender();
    }

    frame(v) {
      const i = Math.min(last, Math.floor(v.currentTime * (last + 1) / v.duration + .0001));
      return v === this.video ? i : last - i;
    }

    // Hold the current picture until the other decoder has the *same* frame.
    // In particular never show the pool while positioning the reverse film.
    align(v, index) {
      if (v.seeking || v.readyState < 2) return false;
      if (this.frame(v) === index && !v.ended) return true;
      const i = v === this.video ? index : last - index;
      v.currentTime = (i + .2) * v.duration / (last + 1);
      return false;
    }

    forward(index) {
      if (!this.reversing) return true;
      this.back.pause();
      if (!this.align(this.video, index)) return false;
      this.drawn = index;
      this.reversing = false;
      this.back.style.opacity = '0';
      return true;
    }

    // Step backwards with individual seeks while reverse media is on the way,
    // or on a browser that cannot run a second full-resolution decoder.
    stepBack(index, time) {
      const distance = this.drawn - index;
      if (time < this.gestureUntil && distance > 0 && distance < 18) {
        const elapsed = this.lastStep == null ? 20 : time - this.lastStep;
        if (elapsed < 18) return requestRender();
        const step = 1 - Math.exp(-(elapsed > 100 ? 20 : elapsed) / 60);
        this.lastStep = time;
        index = this.drawn - Math.max(1, Math.round(distance * step));
      }
      this.seek(index, time);
    }

    hasRange(v, start, reserve) {
      const ranges = v.buffered;
      const end = Math.min(v.duration - .01, start + reserve);
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= start + .04 && ranges.end(i) >= end) return true;
      }
      return false;
    }

    reverse(index, time) {
      this.prepareReverse(true);
      if (this.running) this.pause();
      const b = this.back;
      if (b?.seeking && this.switching) return false;
      this.switching = false;
      if (!b || b.readyState < 2 || b.error) {
        this.stepBack(index, time);
        return false;
      }
      const start = (last - this.drawn) * b.duration / (last + 1);
      if (!this.hasRange(b, start, .3)) {
        if (!b.seeking && Math.abs(b.currentTime - start) > 1) b.currentTime = start;
        this.stepBack(index, time);
        return false;
      }
      if (!this.align(b, this.drawn)) {
        this.switching = true;
        return false;
      }
      this.reversing = true;
      // Jumping straight to the pool can leave a hole in the forward file.
      // Fill the preceding section while its decoder is hidden.
      const previous = Math.max(0, this.video.currentTime - 3.5);
      if (!this.hasRange(this.video, previous, .3) && !this.video.seeking) {
        this.video.currentTime = previous;
      }
      b.style.opacity = '1';
      return true;
    }

    // Both directions use the same continuous playback clock. Filter wheel
    // bursts over several refreshes and ease off before the requested frame.
    drive(v, gap, time) {
      const lead = this.buffer(v);
      const available = lead >= v.duration - v.currentTime - .015;
      const limit = available || lead >= 1.6 ? 3.75 : lead >= .75 ? 1.5 : .75;
      // Spread a coarse wheel step across its observed interval. Otherwise
      // a slow mouse wheel surges and then sits still between every click.
      const budget = Math.max(85, this.tickEnd - time);
      const desired = Math.max(.5, Math.min(limit, gap * (duration / (last + 1)) / budget));
      const elapsed = Math.max(0, time - this.rateTime);
      const mix = 1 - Math.exp(-elapsed / 48);
      const rate = v.paused ? desired : v.playbackRate + (desired - v.playbackRate) * mix;
      const pace = Math.max(.5, Math.round(Math.min(rate, limit, gap) * 4) / 4);
      if (v.paused || this.priming) {
        this.rateTime = time;
        if (v === this.video) {
          this.running = true;
          this.play(pace);
        } else {
          v.playbackRate = pace;
          v.play().catch(error => {
            if (error.name !== 'AbortError') this.dropReverse(v);
          });
        }
      } else if (elapsed >= 24 && v.playbackRate !== pace) {
        this.rateTime = time;
        v.playbackRate = pace;
      }
      this.limited = false;
      requestRender();
    }

    follow(position, time) {
      const v = this.reversing ? this.back : this.video;
      if (v.seeking || v.readyState < 2) return;
      this.drawn = this.frame(v);
      const goal = position * last;
      const change = goal - this.lastGoal;
      this.lastGoal = goal;
      if (change) {
        const period = time - this.tickTime;
        const repeated = change * this.lastDelta > 0 && period >= 55 && period < 330;
        const coarse = Math.abs(change) >= 2 && Math.abs(change) < 18;
        this.tickEnd = coarse ? time + (repeated ? period : 132) : 0;
        this.lastDelta = change;
        this.tickTime = time;
      }
      const moving = time < this.gestureUntil;
      // If a fling outruns the network, reverse from the visible frame.
      const steering = startTimer || touching;
      if (steering && change * (goal - this.drawn) < 0) {
        this.rewind = (this.rewind ?? this.drawn) + change * .25;
      } else if (!steering || change) {
        this.rewind = null;
      }
      const cursor = Math.max(0, Math.min(last, this.rewind ?? goal));
      const index = Math.round(cursor);
      const delta = index - this.drawn;

      if (!delta) {
        if (this.running || !v.paused) this.pause();
        this.lastStep = null;
        if (this.reversing) {
          // Keep the same track visible until input really stops. Position
          // the hidden one early if it must fetch a missing range.
          if (!steering) this.forward(index);
          else if (!this.hasRange(this.video, index * this.video.duration / (last + 1), .5)) {
            this.align(this.video, index);
          }
        }
        return;
      }

      // A scrollbar jump or a room link can span the whole movie.
      if (this.blocked || (Math.abs(delta) > (moving ? 65 : 32) &&
          (!moving || this.bufferedIndex(index) === index))) {
        this.pause();
        this.seek(index, time);
        return;
      }
      if (delta < 0 && !this.reversing && !this.reverse(index, time)) return;
      if (delta > 0 && !this.forward(this.drawn)) return;
      const active = this.reversing ? this.back : this.video;
      const clock = active.currentTime * (last + 1) / active.duration;
      const target = this.reversing ? last - cursor : cursor;
      this.drive(active, Math.max(Math.round(target) + .2, target + .45) - clock, time);
    }


    seek(index, time = performance.now()) {
      const v = this.video;
      if (this.running || !this.forward(index) || v.seeking || v.readyState < 2) return;
      if (time < this.gestureUntil) {
        // Always map a scroll position to the same frame in both directions.
        const ready = this.bufferedIndex(index);
        this.limited = ready !== index;
        if (this.limited) requestRender();
        index = ready;
      } else {
        // Ease the final correction if the destination is available now.
        if (this.limited && playback === 'scrubbing' && index !== this.drawn &&
            this.bufferedIndex(index) === index) {
          const gap = index - this.drawn;
          index = this.drawn + Math.sign(gap) * Math.ceil(Math.abs(gap) * 0.4);
        } else {
          this.limited = false;
        }
      }
      if (index === this.drawn) return;
      v.currentTime = (index + 0.1) * v.duration / (last + 1);
    }

    advance(position) {
      const v = this.video;
      if (!this.forward(Math.round(position * last))) return position;
      if (!this.back && v.currentTime > .2) this.prepareReverse();
      if (v.ended && Math.round(position * last) === last) return 1;
      if (this.priming) this.prime();
      if (v.seeking || v.readyState < 2 || this.priming) return position;
      if (!this.running) {
        const index = Math.round(position * last);
        if (index !== this.drawn) {
          this.seek(index);
          return position;
        }
        this.start();
      }
      if (!v.ended && !v.paused) this.pace();
      const fraction = v.ended ? 1 : v.currentTime / v.duration;
      this.drawn = Math.min(last, Math.floor(fraction * (last + 1)));
      return Math.max(position, fraction);
    }
  }

  function createFrames() {
    // Leave direct file access and local previews on the original 4K WebPs.
    return remote && document.createElement('video').canPlayType('video/mp4; codecs="avc1.640033"')
      ? new Film() : new Frames();
  }

  let frames;
  let distance;
  let progress = 0;
  let playback = 'manual';
  let startTimer;
  let scrollDirection = 0;
  let touching = false;
  let pending = false;
  let previousTime = 0;
  let lastDisplayed = 0;
  let painted = -1;
  let resumeOnShow;

  function setup() {
    const enabled = !reduced.matches || playback !== 'manual';
    hero.classList.toggle('is-scrubbable', enabled);
    root.classList.toggle('tour-motion', !reduced.matches);
    distance = hero.offsetHeight - stage.offsetHeight;
    frames?.dispose();
    frames = enabled ? createFrames() : null;
    root.classList.toggle('tour-video', !!frames?.video);
    painted = -1;
    canvas.hidden = true;
    progress = distance ? clamp(-hero.getBoundingClientRect().top / distance) : 0;
    if (playback === 'opening' && frames?.video && !document.hidden) {
      // Start on arrival without requiring a scroll or a tap.
      setPlayback('playing');
      frames.start();
    }
    requestRender();
  }

  function requestRender() {
    if (pending || document.hidden) return;
    pending = true;
    requestAnimationFrame(render);
  }

  function render(time) {
    pending = false;
    const dt = previousTime ? Math.min(time - previousTime, 80) : 0;
    previousTime = time;
    const top = hero.getBoundingClientRect().top;
    const target = distance ? clamp(-top / distance) : 0;
    // A scrollbar drag or restored position can move the page without a wheel
    // or touch event. Ignore subpixel rounding from our own scrollTo calls.
    if ((playback === 'playing' || playback === 'opening') &&
        Math.abs(top + progress * distance) > 1) scrub();
    if (playback === 'scrubbing' && target === 1) setPlayback('manual');
    if (playback === 'playing') {
      // Follow the media clock so buffering never moves the page ahead.
      progress = frames?.video ? frames.advance(progress) : Math.min(1, progress + dt / duration);
      if (Math.abs(top + progress * distance) > 0.5) {
        window.scrollTo({ top: window.scrollY + top + progress * distance, behavior: 'instant' });
      }
      if (progress === 1) setPlayback('manual');
      else if (frames?.running) frames.nextPicture();
      else requestRender();
    } else if (playback === 'scrubbing' && frames?.video) {
      progress = target;
      frames.follow(target, time);
    } else {
      // Smooth coarse wheel ticks without delaying release at the sticky boundary.
      if (target === 0 || target === 1 || Math.abs(target - progress) < 0.00025) {
        progress = target;
      } else {
        // Follow fast gestures closely while still easing single wheel ticks.
        const smoothing = Math.abs(target - progress) * last > 3 ? 14 : 32;
        progress += (target - progress) * (1 - Math.exp(-dt / smoothing));
        requestRender();
      }
    }

    if (frames) {
      if (playback !== 'scrubbing' || !frames.video) {
        frames.seek(Math.round(progress * last), time, Math.round(target * last));
      }
      if (!frames.video) frames.paint();
      if (frames.drawn >= 0) {
        lastDisplayed = frames.drawn;
        canvas.hidden = !!frames.video;
      }
    }

    if (playback === 'opening' && frames?.drawn >= 0) {
      setPlayback('playing');
    }
    // Wait for both scroll easing and the full-resolution landing frame.
    // The next render starts with zero elapsed time at this exact position.
    if (playback === 'scrubbing' && !startTimer && !touching &&
        progress === target && !frames?.reversing && !frames?.video?.seeking && frames?.drawn === Math.round(target * last)) {
      if (frames.running) {
        frames.video.playbackRate = 1;
        frames.flow = {time: performance.now(), lead: frames.buffer()};
      }
      setPlayback('playing');
    }
    const displayed = frames?.drawn >= 0 ? lastDisplayed : 0;
    if (painted === displayed) return;
    painted = displayed;
    hero.style.setProperty('--progress', displayed / last);
    root.classList.toggle('tour-finale', displayed >= closingFrame);
  }

  function setPlayback(mode) {
    clearTimeout(startTimer);
    startTimer = undefined;
    playback = mode;
    if (mode !== 'playing' && mode !== 'scrubbing') frames?.pause?.();
    previousTime = 0;
    requestRender();
  }

  function takeOver() {
    if (document.querySelector('dialog[open]')) return;
    if (playback !== 'manual') setPlayback('manual');
  }

  function scrub(intent = 0) {
    if (playback === 'paused' || document.hidden || document.querySelector('dialog[open]')) return;
    if (reduced.matches || !frames || -hero.getBoundingClientRect().top >= distance) {
      takeOver();
      return;
    }
    const movement = -hero.getBoundingClientRect().top - progress * distance;
    if (typeof intent === 'number' && intent) scrollDirection = Math.sign(intent);
    else if (Math.abs(movement) > 1) scrollDirection = Math.sign(movement);
    if (frames.video) frames.gestureUntil = performance.now() + 135;
    if (playback !== 'scrubbing') {
      if (frames.video) {
        frames.lastGoal = progress * last;
        frames.lastStep = null;
        frames.rateTime = performance.now() - 24;
        frames.rewind = null;
      }
      setPlayback('scrubbing');
    }
    clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      startTimer = undefined;
      requestRender();
    }, scrollDirection < 0 ? reverseDelay : resumeDelay);
  }

  function pauseTour() {
    // Gallery visits stay still until the visitor scrolls again.
    if (playback !== 'paused') setPlayback('manual');
  }

  document.addEventListener('villa:pause', pauseTour);
  document.addEventListener('villa:seek', event => {
    takeOver();
    if (!frames) {
      setPlayback('paused');
      setup();
    }
    progress = clamp((event.detail - 1) / last);
    window.scrollTo({top: window.scrollY + hero.getBoundingClientRect().top + progress * distance, behavior:'instant'});
    requestRender();
    hero.focus({preventScroll:true});
  });
  window.addEventListener('wheel', event => {
    if (event.deltaY && !event.ctrlKey) scrub(event.deltaY);
  }, { passive: true });
  window.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  window.addEventListener('touchmove', scrub, { passive: true });
  function releaseTouch(event) {
    touching = event.touches.length > 0;
    if (!touching && playback === 'scrubbing') scrub();
  }
  window.addEventListener('touchend', releaseTouch, { passive: true });
  window.addEventListener('touchcancel', releaseTouch, { passive: true });
  window.addEventListener('pointerdown', event => {
    if (event.target.closest('[data-gallery], [data-enquire]')) return pauseTour();
    if (stage.contains(event.target) && !event.target.closest('a, button')) {
      // A plain click must not interrupt the film. A real drag takes over on scroll.
      if (frames?.blocked && progress < 1 && !reduced.matches) {
        frames.blocked = false;
        setPlayback('playing');
        frames.start(true);
      }
      return;
    }
    if (playback !== 'paused') takeOver();
  });
  window.addEventListener('keydown', event => {
    if (playback === 'paused') return;
    if (event.key === 'Escape' || event.key === 'Tab') return takeOver();
    if (event.key === ' ' && !event.target.closest('button, input, textarea, select')) scrub();
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) scrub();
  });
  window.addEventListener('scroll', () => {
    // Include inertial scrolling and scrollbar drags, but never re-arm
    // the timer for the player's own scrollTo calls or a gallery jump.
    const moved = Math.abs(hero.getBoundingClientRect().top + progress * distance) > 1;
    if (playback === 'playing' && !moved) return;
    if (playback === 'scrubbing' || (playback === 'manual' && moved)) scrub();
    requestRender();
  }, { passive: true });
  window.addEventListener('resize', () => {
    const oldDistance = distance;
    distance = hero.offsetHeight - stage.offsetHeight;
    if (frames && portrait.matches !== frames.portrait) {
      frames.dispose();
      frames = createFrames();
      canvas.hidden = true;
    }
    // A rotation changes the length of the track. Preserve the current shot.
    if (distance !== oldDistance && progress > 0 && progress < 1) {
      const start = window.scrollY + hero.getBoundingClientRect().top;
      window.scrollTo({ top: start + progress * distance, behavior: 'instant' });
    }
    requestRender();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      touching = false;
      resumeOnShow = ['playing', 'opening', 'scrubbing'].includes(playback) ? playback : undefined;
      pauseTour();
    } else {
      if (resumeOnShow && !reduced.matches && !document.querySelector('dialog[open]')) {
        if (resumeOnShow === 'scrubbing') scrub();
        else setPlayback(resumeOnShow);
      }
      resumeOnShow = undefined;
      frames?.fill?.();
      requestRender();
    }
  });
  reduced.addEventListener('change', () => { takeOver(); setup(); });
  window.addEventListener('online', () => {
    frames?.failed?.clear();
    frames?.fill?.();
  });
  // Clear a restored scroll offset before expanding the sticky track on reload.
  // Back/forward navigation, deep links and reduced motion keep their position.
  const navigation = performance.getEntriesByType('navigation')[0]?.type;
  const atEntry = (!location.hash || location.hash === '#tour') &&
    navigation !== 'back_forward' && !reduced.matches;
  if (atEntry && navigation === 'reload') {
    history.scrollRestoration = 'manual';
    window.scrollTo({top: 0, behavior: 'instant'});
    // Browsers can apply the old offset just after pageshow returns.
    window.addEventListener('pageshow', () => {
      requestAnimationFrame(() => { history.scrollRestoration = 'auto'; });
    }, {once:true});
  }
  setPlayback(atEntry && window.scrollY === 0 ? 'opening' : 'manual');
  setup();
})();
