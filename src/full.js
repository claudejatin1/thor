/**
 * Full screen. Esc leaves full screen as well as pausing, so the choice is remembered:
 * leaving in the middle of play pauses the game, and Resume fills the screen again.
 */
export const Full = {
  root: document.documentElement, want: false, auto: true, out: false, left: -1e4, hint: 0, o: {},
  get on() { return !!(document.fullscreenElement || document.webkitFullscreenElement); },
  get can() { return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) && (this.root.requestFullscreen || this.root.webkitRequestFullscreen)); },
  /** iPhones have no full screen for pages, but a game opened from the Home Screen has no browser bars. */
  get shown() { return this.can || (/iPhone|iPod/.test(navigator.userAgent) && !navigator.standalone); },
  get label() { return this.hint ? 'Tap Share, then Add to Home Screen' : this.on ? 'Exit full screen' : this.want ? 'Stay out of full screen' : 'Full screen'; },
  /** Options: playing() and pause() for the game, touch() for phones, landscape to turn the screen, keys to capture. */
  init(o) {
    this.o = o; const changed = () => this.changed();
    for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, changed);
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) this.left = performance.now(); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && o.playing()) this.left = performance.now(); }, true); this.refresh();
  },
  enter() {
    const was = this.want, no = () => { this.want = was; this.refresh(); }; this.want = true;
    try {
      const p = (this.root.requestFullscreen || this.root.webkitRequestFullscreen).call(this.root, { navigationUI: 'hide' });
      if (p && p.then) p.then(() => { const s = screen.orientation, k = navigator.keyboard; if (this.o.landscape && this.o.touch() && s && s.lock) s.lock('landscape').catch(() => { }); if (this.o.keys && k && k.lock) k.lock(this.o.keys).catch(() => { }); }).catch(no);
    } catch (e) { no(); /* the browser said no, play in the page */ }
  },
  toggle() {
    if (!this.can) { clearTimeout(this.hint); this.hint = setTimeout(() => { this.hint = 0; this.refresh(); }, 7000); }
    else if (this.on) { this.want = false; this.out = true; (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
    else if (this.want) this.want = false; else { this.enter(); return; }
    this.refresh();
  },
  /** Call when play starts or resumes. Phones go full screen the first time without being asked. */
  resume() { if (this.can && !this.on && (this.want || (this.auto && this.o.touch()))) this.enter(); },
  changed() {
    this.auto = false; if (this.on) this.want = true;
    else if (!this.out) { if (this.o.playing()) { this.left = performance.now(); this.o.pause(); } else if (!document.pointerLockElement && performance.now() - this.left > 3000) this.want = false; }
    this.out = false; this.refresh();
  },
  refresh() { for (const b of document.querySelectorAll('[data-full]')) { b.style.display = this.shown ? '' : 'none'; b.textContent = this.label; } }
};
