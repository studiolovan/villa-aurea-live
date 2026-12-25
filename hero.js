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


  // On remote hosts use one indexed, hardware-decodable movie.
  class Film {
    constructor() {
      this.portrait = portrait.matches;
      this.drawn = -1;
      this.target = 0;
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
        this.drawn = this.target;
        video.style.opacity = '1';
        requestRender();
      };
      video.onended = video.oncanplay = video.onplaying = requestRender;
      canvas.after(video);
      if (video.error) queueMicrotask(() => this.fallback());
    }

    dispose() {
      this.pause();
      this.video.remove();
      this.video.removeAttribute('src');
      this.video.load();
    }

    fallback() {
      if (this !== frames) return;
      if (this.video.src !== this.avc) {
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
    }

    // Measure delivery from the first bytes, excluding connection setup.
    // At 1x the browser needs one second of buffered film per wall second.
    buffer() {
      const v = this.video;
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

    // Run the decoder continuously through ordinary forward gestures. A wheel
    // tick spans several frames, so distribute it over time instead of flushing
    // the decoder for every intermediate position. The page stays native.
    follow(position, time) {
      const v = this.video;
      if (v.seeking || v.readyState < 2) return;
      const fps = (last + 1) / v.duration;
      const clock = v.currentTime * fps;
      const moving = time < this.gestureUntil;
      if (this.running) this.drawn = Math.min(last, Math.floor(clock));
      const goal = position * last;
      const change = goal - this.lastGoal;
      this.lastGoal = goal;
      // A fling can outrun the download. If the user then scrolls back,
      // rewind from the visible image instead of chasing the old destination.
      if (moving && change < 0 && goal > clock) {
        this.rewind = (this.rewind ?? this.drawn) + change * .25;
      } else if (!moving || change > 0 || goal <= clock) {
        this.rewind = null;
      }
      const cursor = Math.max(0, this.rewind ?? goal);
      const index = Math.round(cursor);
      const gap = Math.max(index + .2, cursor + .45) - clock;
      if (!this.running && index === this.drawn) {
        this.lastStep = null;
        return;
      }

      if (!this.blocked && this.rewind == null && gap > .12 && index >= this.drawn &&
          (gap < 14 || (moving && this.bufferedIndex(index) !== index))) {
        const lead = this.buffer();
        const available = lead >= v.duration - v.currentTime - .015;
        const limit = available || lead >= 1.6 ? 3.75 : lead >= .75 ? 1.5 : .75;
        // Filter wheel bursts over a few display refreshes. Avoid changing
        // playbackRate on each pixel of a trackpad gesture.
        const desired = Math.max(.5, Math.min(limit, gap * .4));
        const elapsed = time - this.rateTime;
        const mix = 1 - Math.exp(-Math.max(0, elapsed) / 48);
        const rate = v.playbackRate + (desired - v.playbackRate) * mix;
        const pace = Math.max(.5, Math.round(Math.min(rate, limit, gap) * 4) / 4);
        if (!this.running || this.priming) {
          this.running = true;
          this.rateTime = time;
          this.play(pace);
        } else if (elapsed >= 24 && v.playbackRate !== pace) {
          this.rateTime = time;
          v.playbackRate = pace;
        }
        this.limited = false;
        requestRender();
        return;
      }

      if (this.running) this.pause();
      // Backwards playback requires actual seeks. Let each one finish and
      // coalesce any newer scroll events into the next destination.
      const back = this.drawn - index;
      if (moving && back > 0 && back < 18) {
        // Space out small reverse steps even when a cached frame is ready
        // immediately. Slow decoders take a larger step on the next turn.
        const elapsed = this.lastStep == null ? 20 : time - this.lastStep;
        if (elapsed < 18) return requestRender();
        const step = 1 - Math.exp(-(elapsed > 100 ? 20 : elapsed) / 60);
        this.lastStep = time;
        this.seek(this.drawn - Math.max(1, Math.round(back * step)), time);
      } else {
        this.seek(index, time);
      }
    }

    seek(index, time = performance.now()) {
      const v = this.video;
      if (this.running || v.seeking || v.readyState < 2) return;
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
      this.target = index;
      v.currentTime = (index + 0.1) * v.duration / (last + 1);
    }

    advance(position) {
      const v = this.video;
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
        progress === target && !frames?.video?.seeking && frames?.drawn === Math.round(target * last)) {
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

  function scrub() {
    if (playback === 'paused' || document.hidden || document.querySelector('dialog[open]')) return;
    if (reduced.matches || !frames || -hero.getBoundingClientRect().top >= distance) {
      takeOver();
      return;
    }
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
    }, resumeDelay);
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
    if (event.deltaY && !event.ctrlKey) scrub();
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
