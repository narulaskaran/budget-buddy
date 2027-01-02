// Where every coin goes. Each shape places the same 4,058 coins, one for each
// dollar of the demo month's budget, in its own units: a coin has radius 1.
// Coins lie flat with their axis along y until they are turned.
window.coinShapes = (() => {
  const COUNT = 4058;
  const SPENT = 2746;
  const COMING = 18;
  const FREE = COUNT - SPENT - COMING;
  const THICK = 0.37;
  const GOLD = 0;
  const NAVY = 1;
  const WHITE = 2;

  // The same picture on every visit.
  function dice(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function blank(options) {
    return {
      pos: new Float32Array(COUNT * 3),
      turn: new Float32Array(COUNT * 4),
      tint: new Uint8Array(COUNT),
      // How far along the shape a coin is, for the ripple of turning coins.
      along: new Float32Array(COUNT).fill(-1),
      group: new Int16Array(COUNT).fill(-1),
      pitch: 0,
      yaw: 0,
      ...options,
    };
  }

  // Lay a coin with its axis on (x, y, z), then spin it about that axis.
  function axis(shape, i, x, y, z, spin) {
    const length = Math.hypot(x, y, z) || 1;
    x /= length;
    y /= length;
    z /= length;
    let a, b, c, d;
    if (y < -0.9999) [a, b, c, d] = [1, 0, 0, 0];
    else {
      const w = Math.sqrt((1 + y) / 2);
      a = z / (2 * w);
      b = 0;
      c = -x / (2 * w);
      d = w;
    }
    const s = Math.sin(spin / 2);
    const k = Math.cos(spin / 2);
    shape.turn.set(
      [a * k - c * s, b * k + d * s, c * k + a * s, d * k - b * s],
      i * 4,
    );
  }

  function flat(shape, i, x, y, z, random, tint) {
    shape.pos.set(
      [x + (random() - 0.5) * 0.13, y, z + (random() - 0.5) * 0.13],
      i * 3,
    );
    axis(
      shape,
      i,
      (random() - 0.5) * 0.02,
      1,
      (random() - 0.5) * 0.02,
      random() * 6.28,
    );
    shape.tint[i] = tint;
  }

  const BIG = 1.15;

  // Stacks that stand towards the viewer, filled a layer at a time.
  function front(shape, spots, from, count, random) {
    const filled = spots.map(() => 0);
    const order = [];
    const layers =
      Math.ceil(
        count / spots.reduce((sum, spot) => sum + (spot.tall ?? 1), 0),
      ) + 3;
    spots.forEach((spot, k) => {
      const extra = random() * 2.4;
      for (let layer = 0; layer < layers * (spot.tall ?? 1); layer++)
        order.push([layer / (spot.tall ?? 1) + extra, k]);
    });
    order.sort((a, b) => a[0] - b[0]);
    for (let n = 0; n < count; n++) {
      const k = order[n][1];
      const { x, y, tint, along = -1, group = -1 } = spots[k];
      const i = from + n;
      const z = filled[k]++ * THICK * BIG;
      shape.pos.set(
        [x + (random() - 0.5) * 0.12, y + (random() - 0.5) * 0.12, z],
        i * 3,
      );
      axis(
        shape,
        i,
        (random() - 0.5) * 0.03,
        (random() - 0.5) * 0.03,
        1,
        (random() - 0.5) * 0.9,
      );
      shape.tint[i] = tint;
      shape.along[i] = along;
      shape.group[i] = group;
    }
    return from + count;
  }

  // The logo: a ring three quarters full, and a face.
  function face({ wink = false } = {}) {
    const random = dice(7);
    const shape = blank({
      yaw: -0.4,
      pitch: 0.2,
      ripple: 1,
      face: true,
      coin: BIG,
    });
    const gap = BIG * 2.06;
    const arc = (cx, cy, radii, start, end, tint, extra = {}) =>
      radii.flatMap((r, row) => {
        const n = Math.round((Math.abs(end - start) * r) / gap);
        const whole = Math.abs(end - start) > 6.28;
        return Array.from({ length: whole ? n : n + 1 }, (_, k) => {
          const a =
            start + ((end - start) * (k + (whole ? 0.5 * (row % 2) : 0))) / n;
          return {
            x: cx + Math.cos(a) * r,
            y: cy + Math.sin(a) * r,
            tint,
            ...extra,
          };
        });
      });
    const ring = arc(
      0,
      0,
      [25 - gap * 0.93, 25, 25 + gap * 0.93],
      0,
      Math.PI * 2,
      GOLD,
    );
    for (const spot of ring) {
      // Clockwise from the top, as on a clock.
      const t = (1.25 - Math.atan2(spot.y, spot.x) / (Math.PI * 2)) % 1;
      spot.along = t;
      spot.tint = t < 0.75 ? GOLD : NAVY;
      spot.tall = Math.abs(Math.hypot(spot.x, spot.y) - 25) < 0.5 ? 1.18 : 1;
    }
    const smile = arc(
      0,
      1.2,
      [10.4, 10.4 + gap * 0.9],
      Math.PI * 1.16,
      Math.PI * 1.84,
      WHITE,
    );
    const eyes = [-8.4, 8.4].flatMap((x, side) => {
      if (wink && side)
        return arc(x, 3.2, [4.1], Math.PI * 0.95, Math.PI * 0.05, WHITE);
      // An upright oval: rows of two, three, three and two stacks.
      const spots = [
        [-0.5, 1.45],
        [0.5, 1.45],
        [-1, 0.5],
        [0, 0.6],
        [1, 0.5],
        [-1, -0.5],
        [0, -0.4],
        [1, -0.5],
        [-0.5, -1.35],
        [0.5, -1.35],
      ];
      return spots.map(([dx, dy]) => ({
        x: x + dx * gap * 0.97,
        y: 5.6 + dy * gap,
        tall: dx === 0 ? 1.15 : 1,
        tint: WHITE,
        group: 1 + side,
      }));
    });
    const features = (smile.length + eyes.length) * 13;
    const at = front(shape, [...smile, ...eyes], 0, features, random);
    front(shape, ring, at, COUNT - features, random);
    shape.eyeY = 5.6;
    return shape;
  }

  // Places in a block of stacks, lowest first, with uneven tops.
  function block(columns, rows, need, left, random) {
    const stacks = [];
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < columns; column++)
        stacks.push({
          x: left + 1 + column * 2.08 + (row % 2) * 1.04,
          z: (row - (rows - 1) / 2) * -1.82,
          extra: random() * 9,
        });
    const places = [];
    const layers = Math.ceil(need / stacks.length) + 12;
    for (const stack of stacks)
      for (let layer = 0; layer < layers; layer++)
        places.push({ ...stack, layer, key: layer + stack.extra });
    places.sort((a, b) => a.key - b.key);
    // A place can only be filled once the one below it is.
    const height = new Map();
    for (const place of places) {
      const id = place.x + ":" + place.z;
      place.layer = height.get(id) ?? 0;
      height.set(id, place.layer + 1);
    }
    return places.slice(0, need);
  }

  // The month as three piles. `moved` coins have gone from free to spent.
  function month({ narrow, moved = 0 }) {
    const random = dice(21);
    const shape = blank({ pitch: 0.3, yaw: 0, sway: 0.25, bottom: true });
    const rows = narrow ? 7 : 5;
    const wide = narrow ? 8 : 16;
    const right = narrow ? 4 : 8;
    const gap = narrow ? 2.6 : 5;
    const spentWidth = wide * 2.08 + 1.04;
    const freeWidth = right * 2.08 + 1.04;
    const total = spentWidth + gap * 2 + 2.1 + freeWidth;
    const left = -total / 2;
    const comingAt = left + spentWidth + gap;
    const freeAt = comingAt + 2.1 + gap;
    const spent = block(wide, rows, SPENT + FREE, left, random);
    const free = block(right, rows, FREE, freeAt, random);
    for (let i = 0; i < COUNT; i++) {
      if (i < SPENT) {
        const p = spent[i];
        flat(shape, i, p.x, p.layer * THICK, p.z, random, NAVY);
      } else if (i < SPENT + COMING) {
        flat(
          shape,
          i,
          comingAt + 1,
          (i - SPENT) * THICK,
          (rows - 1) * 0.91,
          random,
          WHITE,
        );
      } else {
        const k = i - SPENT - COMING;
        const gone = k >= FREE - moved;
        const p = gone ? spent[SPENT + (FREE - 1 - k)] : free[k];
        flat(shape, i, p.x, p.layer * THICK, p.z, random, gone ? NAVY : GOLD);
      }
    }
    shape.marks = {
      spent: [left + spentWidth / 2, 0, 0],
      coming: [comingAt + 1, 0, 0],
      free: [freeAt + freeWidth / 2, 0, 0],
    };
    return shape;
  }

  // A loose belt of coins that circles whatever stands in front of it.
  function orbit() {
    const random = dice(5);
    const shape = blank({
      pitch: 0.34,
      yaw: 0,
      spin: 0.045,
      loose: true,
      roll: -0.16,
    });
    for (let i = 0; i < COUNT; i++) {
      const a = random() * Math.PI * 2;
      const spread = (random() + random() + random()) / 1.5 - 1;
      const r = 74 + spread * 17;
      shape.pos.set(
        [
          Math.cos(a) * r,
          (random() + random() - 1) * 6.5,
          Math.sin(a) * r * 0.9,
        ],
        i * 3,
      );
      axis(
        shape,
        i,
        random() - 0.5,
        random() - 0.5,
        random() - 0.5,
        random() * 6.28,
      );
      shape.tint[i] = i % 9 === 0 ? WHITE : i % 5 === 0 ? NAVY : GOLD;
    }
    return shape;
  }

  // March as a board of days. Each bill is a stack on the day it is paid.
  const BILLS = [
    [1, 1130],
    [2, 44],
    [3, 96],
    [5, 68],
    [6, 18],
    [7, 72],
    [12, 285],
    [14, 11],
    [18, 45],
    [20, 18],
  ];
  function calendar() {
    const random = dice(11);
    const shape = blank({ pitch: 0.62, yaw: -0.62, sway: 0.6 });
    const cell = 9.5;
    const spot = (day, slot) => {
      const column = (day - 1) % 7;
      const row = Math.floor((day - 1) / 7);
      return [
        (column - 3) * cell + ((slot % 4) - 1.5) * 2.06,
        (row - 2) * cell + (Math.floor(slot / 4) - 1.5) * 2.06,
      ];
    };
    // Fill the middle of a day first, so a small bill is a neat little pile.
    const middle = [5, 6, 9, 10, 1, 2, 4, 7, 8, 11, 13, 14, 0, 3, 12, 15];
    let i = 0;
    shape.tops = {};
    for (const [day, dollars] of BILLS) {
      const stacks = dollars > 90 ? 16 : 4;
      for (let k = 0; k < dollars; k++) {
        const [x, z] = spot(day, middle[k % stacks]);
        const y = (Math.floor(k / stacks) + 1) * THICK;
        flat(shape, i, x, y, z, random, GOLD);
        shape.group[i] = day;
        i++;
      }
      const [x, z] = spot(day, 5);
      shape.tops[day] = [
        x + 1.03,
        (Math.ceil(dollars / stacks) + 1) * THICK,
        z + 1.03,
      ];
    }
    for (let k = 0; i < COUNT; i++, k++) {
      const day = (k % 31) + 1;
      const slot = Math.floor(k / 31) % 16;
      const [x, z] = spot(day, slot);
      flat(shape, i, x, -Math.floor(k / 496) * THICK, z, random, NAVY);
    }
    return shape;
  }

  // A speech bubble framed in stacks of coins, with the chat inside it.
  function bubble({ aspect = 1 }) {
    const random = dice(3);
    const shape = blank({
      sway: 0.35,
      ripple: 1.2,
      frame: true,
      yaw: 0.1,
      pitch: 0.12,
      coin: BIG,
    });
    const gap = BIG * 2.06;
    const h = 236 / (2 * (aspect + 1));
    const w = h * aspect;
    const spots = [];
    for (let row = 0; row < 3; row++) {
      const out = (row - 1) * gap * 0.92;
      const r = 9 + out;
      const [x, y] = [w / 2 - 9, h / 2 - 9];
      const turn = (Math.PI / 2) * r;
      const sides = [x * 2, turn, y * 2, turn, x * 2, turn, y * 2, turn];
      const total = sides.reduce((a, b) => a + b);
      const n = Math.round(total / gap);
      for (let k = 0; k < n; k++) {
        let d = ((k + (row % 2) * 0.5) / n) * total;
        let side = 0;
        while (d > sides[side]) d -= sides[side++];
        const corner = side >> 1;
        let px, py;
        if (side % 2) {
          const a = Math.PI / 2 - (corner * Math.PI) / 2 - d / r;
          px = [x, x, -x, -x][corner] + Math.cos(a) * r;
          py = [y, -y, -y, y][corner] + Math.sin(a) * r;
        } else {
          px = [-x + d, x + r, x - d, -x - r][corner];
          py = [y + r, y - d, -y - r, -y + d][corner];
        }
        spots.push({
          x: px,
          y: py,
          tint: GOLD,
          along: k / n,
          tall: row === 1 ? 1.2 : 1,
        });
      }
    }
    // The tail, a wedge of stacks under the lower left corner.
    for (let row = 0; row < 6; row++)
      for (let k = 0; k < 6 - row; k++)
        spots.push({
          x: -w / 2 + 11 + k * gap + row * 0.35,
          y: -h / 2 - gap * 0.92 - (row + 1) * gap * 0.88,
          tint: GOLD,
          along: 0.62,
        });
    front(shape, spots, 0, COUNT, random);
    shape.size = [w, h];
    return shape;
  }

  // A house built from stacks, with a pale roof, two windows and a door.
  function house() {
    const random = dice(17);
    const shape = blank({ pitch: 0.27, yaw: -0.56, sway: 0.7 });
    const columns = 13;
    const rows = 7;
    const wall = 25;
    const step = 4;
    const edge = (columns - 1) / 2;
    let i = 0;
    const put = (x, layer, z, tint) => {
      if (i < COUNT) flat(shape, i++, x, layer * THICK, z, random, tint);
    };
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < columns; column++) {
        const off = Math.abs(column - edge);
        const top = wall + step * (edge - off);
        const x = (column - edge) * 2.02;
        const z = ((rows - 1) / 2 - row) * 2.02;
        for (let layer = 0; layer < top; layer++) {
          const high = layer > 9 && layer < 19;
          const door = row === 0 && off <= 1 && layer < 19;
          const front = row === 0 && off >= 3 && off <= 4;
          const side = off === edge && (row === 2 || row === 3 || row === 4);
          const attic = row === 0 && off <= 0.5 && layer > 30 && layer < 38;
          const roof = layer >= top - step - 1;
          const tint =
            roof || attic || ((front || side) && high)
              ? WHITE
              : door
                ? NAVY
                : GOLD;
          put(x, layer, z, tint);
        }
      }
    for (let layer = 30; layer < 54; layer++)
      for (const z of [-2.02, -4.04]) put(8.08, layer, z, GOLD);
    // What is left is the path to the door, then the lawn.
    const spare = COUNT - i - 21;
    for (let k = 0; k < 21; k++)
      put(((k % 3) - 1) * 2.1, 0, 8.3 + Math.floor(k / 3) * 2.1, GOLD);
    for (let k = 0; k < spare; k++) {
      const a = k * 2.39996;
      const r = 24 * Math.sqrt((k + 0.5) / spare);
      put(
        Math.cos(a) * r * 1.12,
        -1.2 - (k % 3) * 0.45,
        Math.sin(a) * r * 0.95,
        NAVY,
      );
    }
    return shape;
  }

  return { COUNT, FREE, BILLS, face, month, orbit, calendar, bubble, house };
})();
