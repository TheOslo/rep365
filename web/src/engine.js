// Runs jobs in worker.js, one at a time, and starts it afresh when a graphics chip lets it down.
const memory = globalThis.sessionStorage;            // a reload should not repeat the crash
let soft = memory.soft === '1', delegate = memory.cpu === '1' || new URLSearchParams(location.search).has('cpu') ? 'CPU' : undefined;

class Engine {
  constructor() { this.waiting = null; this.queue = Promise.resolve(); this.next = 0; this.begin(); }

  begin() {
    this.worker?.terminate();
    this.worker = new Worker('worker.js', { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      const job = this.waiting;
      if (job?.id !== data.id) return;
      if ('part' in data) return job.show?.(data.part, data.again);
      this.waiting = null;
      data.error ? job.fail(Object.assign(new Error(data.error), { crash: data.crash })) : job.done(data.result);
    };
    this.worker.onerror = event => {
      const job = this.waiting;
      this.waiting = null;
      job?.fail(new Error(event.message || 'The video engine could not start in this browser.'));
    };
  }

  once(job, args, show) {
    return new Promise((done, fail) => {
      this.waiting = { id: ++this.next, done, fail, show };
      this.worker.postMessage({ id: this.next, job, soft, delegate, ...args });
    });
  }

  async sturdy(job, args, show) {
    for (;;) {
      try { return await this.once(job, args, show); } catch (error) {
        // A decoder crash often surfaces as a pose crash, so rule that out first.
        if (['decoder', 'pose'].includes(error.crash) && !soft) soft = true;
        else if (['pose', 'chip'].includes(error.crash) && delegate !== 'CPU') { delegate = 'CPU'; soft = true; }
        else throw error;
        if (soft) memory.soft = '1';
        if (delegate) memory.cpu = '1';
        this.begin();
      }
    }
  }

  run(job, args, show) {
    const result = this.queue.then(() => this.sturdy(job, args, show));
    this.queue = result.catch(() => {});
    return result;
  }

  stop() { this.worker.postMessage({ job: 'stop' }); }
}

/** Counting and exporting share one worker. Quick looks at new files get their own, so they never wait. */
export const heavy = new Engine(), quick = new Engine();
