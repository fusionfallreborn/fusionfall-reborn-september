/*
 * The editors open the host's sealed art the same way the game does, except
 * they never log in, so they take the key from the admin route instead of from
 * the game protocol. Call it once, before the engine is asked for anything
 * under overlays/.
 */
let done = null;

export function takeAssetKey(engine) {
    if (done) return done;
    done = (async () => {
        try {
            const res = await fetch("/api/admin/assetkey", { credentials: "same-origin" });
            if (!res.ok) return false;
            const got = await res.json();
            return !!(engine && engine.FFRes && engine.FFRes.setDirect(got && got.key));
        } catch (e) {
            return false;
        }
    })();
    return done;
}
