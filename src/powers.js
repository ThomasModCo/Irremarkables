// The ten superpowers. `use` names the power button's move on the menu (the
// finisher's name lives with the finishers, in supers.js).
// `counter` is what the RTP director prefers to send
// against you when your round is due to end — a power that reads as a
// believable hard-counter to the one you're holding.
export const POWERS = [
  {
    id: 'flight', name: 'Flight', use: 'Take to the air', color: 0x8ecbff, rare: false,
    desc: 'Take to the sky. Toggle to soar above the city and dive back down.',
    cooldown: 1.2, counter: 'telekinesis',
  },
  {
    id: 'speed', name: 'Super Speed', use: 'Speed burst', color: 0xffe45c, rare: false,
    desc: 'A blinding burst of speed. Cross whole blocks before anyone reacts.',
    cooldown: 5, counter: 'cryo',
  },
  {
    id: 'invisibility', name: 'Invisibility', use: 'Vanish', color: 0xbfc7de, rare: false,
    desc: 'Fade out completely. Enemies lose track of you while you stalk them.',
    cooldown: 10, counter: 'xray',
  },
  {
    id: 'telekinesis', name: 'Telekinesis', use: 'Lift and hurl', color: 0xc07bff, rare: false,
    desc: 'HOLD to seize the nearest enemy or object, reel it in, and hurl it where you aim. Release early to drop it.',
    cooldown: 6, counter: 'teleport',
  },
  {
    id: 'pyro', name: 'Pyrokinesis', use: 'Flame jet', color: 0xff7a3c, rare: true,
    desc: 'Channel a roaring cone of flame that incinerates everything ahead.',
    cooldown: 6, counter: 'cryo',
  },
  {
    id: 'cryo', name: 'Cryokinesis', use: 'Freezing wave', color: 0x9df2ff, rare: true,
    desc: 'Release a freezing nova. Frozen enemies shatter with a single hit.',
    cooldown: 9, counter: 'pyro',
  },
  {
    id: 'teleport', name: 'Teleportation', use: 'Blink', color: 0x7dffca, rare: false,
    desc: 'Blink instantly through space in the direction you are moving.',
    cooldown: 3, counter: 'speed',
  },
  {
    id: 'xray', name: 'X-Ray Vision', use: 'See through walls', color: 0xd0ff5c, rare: false,
    desc: 'See through the city itself. Enemies and loot glow behind every wall.',
    cooldown: 8, counter: 'invisibility',
  },
  {
    id: 'shapeshift', name: 'Shapeshifting', use: 'Hide as scenery', color: 0xff9de2, rare: false,
    desc: 'Become a piece of scenery. Nobody looks twice at a bin — until it moves. Strike from cover for an instant kill.',
    cooldown: 12, counter: 'xray',
  },
  {
    id: 'duplication', name: 'Duplication', use: 'Two copies', color: 0xffb27d, rare: false,
    desc: 'Split into a squad of clones that hunt everything around you.',
    cooldown: 15, counter: 'pyro',
  },
  {
    id: 'hypnosis', name: 'Hypnosis', use: 'Turn an enemy', color: 0xe052ff, rare: false,
    desc: 'Take over the nearest enemy\'s mind. For a while they fight for you and stand between you and the rest.',
    cooldown: 10, counter: 'invisibility',
  },
  {
    id: 'sonic', name: 'Acoustikinesis', use: 'Sonic beam', color: 0xff4d5e, rare: false,
    desc: 'A focused beam of sound from your own throat. Whoever it sweeps over is left reeling, rooted and wide open.',
    cooldown: 7, counter: 'telekinesis',
  },
  {
    id: 'chrono', name: 'Chronokinesis', use: 'Foresight', color: 0x4d7dff, rare: false,
    desc: 'Skip a few seconds ahead and watch what your enemy is about to do: every swing, every guard, every opening. Then answer it perfectly.',
    cooldown: 9, counter: 'speed',
  },
  {
    id: 'gravity', name: 'Gravitokinesis', use: 'Flip their gravity', color: 0x8b3dff, rare: true,
    desc: 'Turn an enemy\'s gravity upside down. They fall into the sky, hang there, and then it remembers which way is down.',
    cooldown: 8, counter: 'flight',
  },
  {
    id: 'animation', name: 'Animation', use: 'Wake a sidekick', color: 0x5fe04a, rare: false,
    desc: 'Bring the nearest thing on the street to life. It sprouts arms and legs, runs down your enemies and holds them still for you.',
    cooldown: 11, counter: 'pyro',
  },
];

export const powerById = (id) => POWERS.find((p) => p.id === id);

export function counterPowerFor(id) {
  const p = powerById(id);
  return powerById(p?.counter) || POWERS[Math.floor(Math.random() * POWERS.length)];
}
