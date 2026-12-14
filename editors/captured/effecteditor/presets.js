export const PRESETS = [
    { key: "blank", label: "Plain copy", hint: "Start from any stock effect as it is. Give its number below.", base: 0, doc: {} },
    { key: "heal", label: "Heal burst", hint: "Green healing motes that rise and fade, one second.", base: 33, doc: {} },
    { key: "healrich", label: "Big heal", hint: "The full six-layer heal: motes, rings and a jump flash.", base: 369, doc: {} },
    { key: "boom", label: "Explosion", hint: "A two-stage green boom, larger than stock.", base: 326, doc: { scale: 1.5 } },
    { key: "shock", label: "Shockwave", hint: "A ground ring racing outward with a flash in the middle.", base: 351, doc: {} },
    { key: "hit", label: "Hit spark", hint: "A quick stack of impact flashes, a third of a second.", base: 365, doc: {} },
    { key: "smoke", label: "Smoke puff", hint: "Slow grey smoke, no flash, a little longer than stock.", base: 367, doc: { layers: { 1: { off: true }, 0: { ctrl: { lifeTime: 1.5, generationsPerSecond: 4 } } } } },
    { key: "stars", label: "Sparkles", hint: "Upright stars twinkling around a point for two seconds.", base: 366, doc: { script: { maxTimer: 2 }, layers: { 1: { off: true } } } },
    { key: "fire", label: "Fire", hint: "A box of flame sprites for two seconds.", base: 426, doc: {} },
    { key: "ice", label: "Ice burst", hint: "Ice shards and a puff of frost.", base: 40, doc: {} },
    { key: "rise", label: "Resurrection column", hint: "Upright light streaks climbing for a second.", base: 399, doc: {} },
    { key: "poison", label: "Poison cloud", hint: "Green dust and goo, two seconds.", base: 410, doc: { script: { maxTimer: 2 } } },
    { key: "bubbles", label: "Bubbles", hint: "A quick spray of bubbles.", base: 28, doc: {} },
    { key: "ghost", label: "Ghost wisps", hint: "Pale spirits drifting upward.", base: 478, doc: {} },
    { key: "snow", label: "Snowfall", hint: "Endless snow in a wide box; the weather effect.", base: 309, doc: {} },
    { key: "rain", label: "Rain", hint: "Endless rain streaks in a wide box.", base: 307, doc: {} }
];
