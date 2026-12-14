export class Thumbs {
    constructor(stage, sources, optsFn) {
        this.stage = stage;
        this.sources = sources;
        this.optsFn = optsFn || null;
        this.cache = {};
        this.queue = [];
        this.pending = {};
        this.busy = false;
        this.stopped = false;
    }

    has(entry) { return this.cache[entry.id] !== undefined; }

    get(entry) { return this.cache[entry.id] || null; }

    request(entry) {
        const key = entry.id;
        if (this.cache[key] !== undefined) return Promise.resolve(this.cache[key]);
        if (this.pending[key]) return this.pending[key];
        const p = new Promise(resolve => { this.queue.push({ entry, key, resolve }); });
        this.pending[key] = p;
        this.pump();
        return p;
    }

    cancelAll() {
        for (const job of this.queue) { delete this.pending[job.key]; job.resolve(null); }
        this.queue.length = 0;
    }

    pump() {
        if (this.busy || this.stopped || !this.queue.length) return;
        this.busy = true;
        const job = this.queue.shift();
        this.render(job.entry).then(url => {
            this.cache[job.key] = url;
            delete this.pending[job.key];
            job.resolve(url);
            this.busy = false;
            if (this.queue.length) requestAnimationFrame(() => this.pump());
        }, () => {
            this.cache[job.key] = null;
            delete this.pending[job.key];
            job.resolve(null);
            this.busy = false;
            if (this.queue.length) requestAnimationFrame(() => this.pump());
        });
    }

    async render(entry) {
        let content = null;
        try {
            content = await this.sources.build(entry, this.optsFn ? this.optsFn() : null);
        } catch (e) {
            return null;
        }
        if (!content || !content.objects || !content.objects.length) return null;
        if (content.onFrame && entry.kind === "fx") {
            for (let i = 0; i < 10; i++) { try { content.onFrame(1 / 30, 0); } catch (e) { break; } }
        }
        let url = null;
        try { url = this.stage.thumbOf(content.objects); } catch (e) { url = null; }
        if (content.dispose) { try { content.dispose(); } catch (e) { } }
        return url;
    }

    forget(entry) {
        delete this.cache[entry.id];
        delete this.pending[entry.id];
    }

    forgetPrefix(prefix) {
        for (const k in this.cache) if (k.indexOf(prefix) === 0) delete this.cache[k];
    }

    stop() {
        this.stopped = true;
        this.cancelAll();
    }
}
