// Records the bullet cam (picture + sound) so players can save and share their best shot.
import { audioStream } from './audio.js';

const TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export class ClipRecorder {
  constructor(canvas) {
    this.canvas = canvas;
    this.rec = null;
    this.stream = null;
    this.chunks = [];
    this.last = null; // { blob, ext }
    this.type =
      typeof MediaRecorder !== 'undefined' && canvas.captureStream
        ? TYPES.find((t) => MediaRecorder.isTypeSupported(t))
        : null;
  }

  get supported() {
    return !!this.type;
  }

  start() {
    if (!this.type || this.rec) return;
    try {
      const stream = (this.stream = this.canvas.captureStream(30));
      const a = audioStream();
      if (a) for (const t of a.getAudioTracks()) stream.addTrack(t);
      this.chunks = [];
      this.rec = new MediaRecorder(stream, { mimeType: this.type, videoBitsPerSecond: 6_000_000 });
      this.rec.ondataavailable = (e) => {
        if (e.data.size) this.chunks.push(e.data);
      };
      this.rec.start();
    } catch {
      this.rec = null;
      this.endCapture();
    }
  }

  hold(on) {
    try {
      if (on) this.rec?.pause();
      else this.rec?.resume();
    } catch {
      /* not recording */
    }
  }

  // A canvas capture keeps copying frames until its video track is stopped. (The sound track is shared: leave it.)
  endCapture() {
    for (const t of this.stream?.getVideoTracks() || []) t.stop();
    this.stream = null;
  }

  stop() {
    const rec = this.rec;
    if (!rec) return Promise.resolve(null);
    this.rec = null;
    return new Promise((resolve) => {
      rec.onstop = () => {
        this.endCapture();
        if (!this.chunks.length) {
          this.last = null;
          resolve(null);
          return;
        }
        const blob = new Blob(this.chunks, { type: this.type.split(';')[0] });
        if (blob.size === 0) {
          this.last = null;
          resolve(null);
          return;
        }
        this.last = { blob, ext: this.type.includes('mp4') ? 'mp4' : 'webm' };
        resolve(this.last);
      };
      try {
        rec.stop();
      } catch {
        this.endCapture();
        resolve(null);
      }
    });
  }

  async save() {
    if (!this.last) return;
    const name = `ricochet-shot-${Date.now()}.${this.last.ext}`;
    const file = new File([this.last.blob], name, { type: this.last.blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'My Ricochet shot' });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(this.last.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}
