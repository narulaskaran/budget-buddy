// One scene for the whole page. 4,058 coins fly from shape to shape as the
// sections go by. World units are CSS pixels on the plane z = 0, so a shape can
// be laid over any element with [data-shape].
window.startCoins = (canvas, signal) => {
  const T = window.THREE;
  const shapes = window.coinShapes;
  const { COUNT } = shapes;
  const phone = matchMedia("(max-width: 800px)");
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (x) => x * x * (3 - 2 * x);

  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene();
  const FOV = 22;
  const camera = new T.PerspectiveCamera(FOV, 1, 10, 9000);

  // What the metal reflects: a dark blue room with a few soft windows.
  const room = new T.Scene();
  const wall = new T.Mesh(
    new T.BoxGeometry(20, 20, 20),
    new T.MeshBasicMaterial({ color: 0x3b62b8, side: T.BackSide }),
  );
  room.add(wall);
  for (const [x, y, z, w, h, d, light] of [
    [0, 9.5, 2, 13, 0.2, 9, 7],
    [-9.5, 3, 4.5, 0.2, 10, 10, 4.4],
    [9.5, 4, 5, 0.2, 5, 4, 3],
    [-2, 3, 9.6, 13, 9, 0.2, 3.9],
    [0, -9.6, 0, 18, 0.2, 18, 0.12],
  ]) {
    const lamp = new T.Mesh(
      new T.BoxGeometry(w, h, d),
      new T.MeshBasicMaterial({
        color: new T.Color(light, light * 0.96, light * 0.88),
      }),
    );
    lamp.position.set(x, y, z);
    room.add(lamp);
  }
  const maker = new T.PMREMGenerator(renderer);
  const light = maker.fromScene(room, 0.035).texture;
  scene.environment = light;
  scene.environmentIntensity = 0.84;

  const sun = new T.DirectionalLight(0xfff0d2, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  // A coin with a raised rim, and the buddy's smile pressed into it.
  const half = 0.17;
  const geometry = new T.LatheGeometry(
    [
      [0.0001, -half],
      [0.95, -half],
      [1, -half + 0.05],
      [1, half - 0.05],
      [0.95, half],
      [0.83, half],
      [0.77, half - 0.06],
      [0.0001, half - 0.06],
    ].map(([x, y]) => new T.Vector2(x, y)),
    phone.matches ? 16 : 22,
  );
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < position.count; i++)
    uv.setXY(i, position.getX(i) / 2 + 0.5, 0.5 - position.getZ(i) / 2);
  const press = document.createElement("canvas");
  press.width = press.height = 128;
  const ink = press.getContext("2d");
  ink.fillStyle = "#000";
  ink.fillRect(0, 0, 128, 128);
  ink.strokeStyle = ink.fillStyle = "#fff";
  ink.lineWidth = 9;
  ink.lineCap = "round";
  ink.beginPath();
  ink.arc(64, 62, 24, 0.5, Math.PI - 0.5);
  ink.moveTo(50, 50);
  ink.stroke();
  for (const x of [50, 78]) {
    ink.beginPath();
    ink.arc(x, 52, 6.5, 0, 7);
    ink.fill();
  }
  const metal = new T.MeshStandardMaterial({
    metalness: 0.8,
    roughness: 0.3,
    bumpMap: new T.CanvasTexture(press),
    bumpScale: 3,
  });
  const mesh = new T.InstancedMesh(geometry, metal, COUNT);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const TINTS = ["#ffbf2b", "#1b4488", "#ffffff"].map((c) => new T.Color(c));
  for (let i = 0; i < COUNT; i++) mesh.setColorAt(i, TINTS[0]);
  mesh.instanceColor.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  const matrices = mesh.instanceMatrix.array;
  const colors = mesh.instanceColor.array;

  // What each coin looked like in the last frame, and when its flight began.
  const at = new Float32Array(COUNT * 3);
  const turned = new Float32Array(COUNT * 4);
  const sized = new Float32Array(COUNT);
  const from = { at: at.slice(), turned: turned.slice(), sized: sized.slice() };
  const fromColor = new Float32Array(COUNT * 3);
  const wait = new Float32Array(COUNT);
  const luck = new Float32Array(COUNT * 3).map(() => Math.random());
  let started = -1e9;
  let length = 900;
  let launchedAt = 0;
  let busy = true;

  let width, height, distance;
  function size() {
    width = document.documentElement.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio, phone.matches ? 2 : 1.75);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    distance = height / 2 / Math.tan((FOV * Math.PI) / 360);
    camera.aspect = width / height;
    camera.position.z = distance;
    camera.far = distance * 3;
    camera.near = distance * 0.1;
    camera.updateProjectionMatrix();
    built.clear();
  }

  // Shapes depend on the element they fill, so they are built on first use.
  const built = new Map();
  let moved = 0;
  function shapeFor(stage) {
    const name = stage.dataset.shape;
    const narrow = phone.matches;
    const box = stage.getBoundingClientRect();
    const aspect = Math.round((box.width / box.height) * 50) / 50;
    const key = [
      name,
      narrow,
      name === "bubble" ? aspect : "",
      name === "month" ? moved : "",
    ].join();
    let shape = built.get(key);
    if (!shape) {
      shape =
        name === "wink"
          ? shapes.face({ wink: true })
          : shapes[name]({ narrow, aspect, moved });
      fit(shape);
      built.set(key, shape);
    }
    return shape;
  }

  const rotation = (pitch, yaw, roll = 0) => {
    const [cx, sx] = [Math.cos(pitch), Math.sin(pitch)];
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [cz, sz] = [Math.cos(roll), Math.sin(roll)];
    // Rz · Rx · Ry
    return [
      cz * cy - sz * sx * sy,
      -sz * cx,
      cz * sy + sz * sx * cy,
      sz * cy + cz * sx * sy,
      cz * cx,
      sz * sy - cz * sx * cy,
      -cx * sy,
      sx,
      cx * cy,
    ];
  };
  function fit(shape) {
    const m = rotation(shape.pitch, shape.yaw, shape.roll);
    const box = [1e9, -1e9, 1e9, -1e9];
    for (let i = 0; i < COUNT * 3; i += 3) {
      const [x, y, z] = [shape.pos[i], shape.pos[i + 1], shape.pos[i + 2]];
      const edge = shape.coin ?? 1;
      const px = m[0] * x + m[1] * y + m[2] * z;
      const py = m[3] * x + m[4] * y + m[5] * z;
      box[0] = Math.min(box[0], px - edge);
      box[1] = Math.max(box[1], px + edge);
      box[2] = Math.min(box[2], py - edge);
      box[3] = Math.max(box[3], py + edge);
    }
    shape.box = box;
  }

  const tag = document.querySelector("[data-tag]");
  const stages = [...document.querySelectorAll("[data-shape]")];
  let stage = null;
  let shape = null;
  let ready = false;
  let chosen = 0;
  let chosenAt = 0;

  function launch(duration, spread, order) {
    from.at.set(at);
    from.turned.set(turned);
    from.sized.set(sized);
    fromColor.set(colors);
    started = performance.now();
    launchedAt = scrollY;
    length = duration;
    busy = true;
    for (let i = 0; i < COUNT; i++) wait[i] = order(i) * spread;
  }

  function pick() {
    const middle = height * 0.5;
    let best = stages[0];
    for (const candidate of stages) {
      const top = candidate.closest("section").getBoundingClientRect().top;
      if (top <= middle) best = candidate;
    }
    return best;
  }

  const pointer = { x: -1e4, y: -1e4, tx: 0, ty: 0 };
  const tilt = { x: 0, y: 0 };
  let blinkAt = performance.now() + 2600;

  function place(shape, stage, now) {
    const box = stage.getBoundingClientRect();
    const [x0, x1, y0, y1] = shape.box;
    let scale = Math.min(box.width / (x1 - x0), box.height / (y1 - y0));
    if (shape.frame) scale = box.width / shape.size[0];
    if (shape.loose && phone.matches) scale *= 1.9;
    const sway = shape.sway ?? 1;
    const spin = shape.spin ? now * shape.spin : 0;
    const m = rotation(
      shape.pitch + tilt.y * 0.16 * sway,
      shape.yaw +
        tilt.x * 0.3 * sway +
        Math.sin(now * 0.5) * 0.05 * sway +
        spin,
      shape.roll,
    );
    let cx = box.left + box.width / 2 - width / 2 - ((x0 + x1) / 2) * scale;
    let cy = height / 2 - box.top - box.height / 2 - ((y0 + y1) / 2) * scale;
    if (shape.bottom) cy = height / 2 - box.bottom - y0 * scale;
    if (shape.frame) {
      cx = box.left + box.width / 2 - width / 2;
      cy = height / 2 - box.top - box.height / 2;
    }
    return { m, scale, cx, cy, box };
  }

  function project(local, { m, scale, cx, cy }) {
    const [x, y, z] = local;
    const wx = cx + scale * (m[0] * x + m[1] * y + m[2] * z);
    const wy = cy + scale * (m[3] * x + m[4] * y + m[5] * z);
    const wz = scale * (m[6] * x + m[7] * y + m[8] * z);
    const k = distance / (distance - wz);
    return [width / 2 + wx * k, height / 2 - wy * k];
  }

  function frame(ms) {
    request = requestAnimationFrame(frame);
    if (document.hidden) return;
    const next = pick();
    const wanted = shapeFor(next);
    if (!ready) {
      // The first time, the coins rain in from above.
      const spot = place(wanted, next, 0);
      for (let i = 0; i < COUNT; i++) {
        const a = luck[i * 3] * 6.28;
        const r = spot.box.width * (0.1 + 0.55 * luck[i * 3 + 1]);
        at[i * 3] = spot.cx + Math.cos(a) * r;
        at[i * 3 + 1] = height * (0.75 + luck[i * 3 + 2] * 0.5);
        at[i * 3 + 2] = Math.sin(a) * r * 0.5;
        turned.set([luck[i * 3], luck[i * 3 + 1], luck[i * 3 + 2], 0.5], i * 4);
        sized[i] = spot.scale * (wanted.coin ?? 1);
        colors.set(TINTS[wanted.tint[i]].toArray(), i * 3);
      }
      shape = wanted;
      stage = next;
      ready = true;
      launch(1000, 800, (i) =>
        shape.along[i] >= 0 ? shape.along[i] : 0.55 + luck[i * 3] * 0.4,
      );
      document.documentElement.classList.add("coins-on");
    } else if (next !== stage) {
      stage = next;
      shape = wanted;
      launch(800, 340, (i) => luck[i * 3] * 0.5 + (i / COUNT) * 0.5);
    } else if (wanted !== shape) {
      const settled = shape.pos;
      shape = wanted;
      // Only the coins that changed place take off, one after another.
      const first = COUNT - shapes.FREE;
      const changed = [];
      for (let i = first; i < COUNT; i++)
        if (Math.abs(settled[i * 3] - shape.pos[i * 3]) > 1) changed.push(i);
      const rank = new Map(changed.map((i, k) => [i, k / changed.length]));
      launch(720, Math.min(900, 250 + changed.length * 3), (i) =>
        rank.has(i) ? 1 - rank.get(i) : 0,
      );
    }

    const now = ms / 1000;
    tilt.x += (pointer.tx - tilt.x) * 0.06;
    tilt.y += (pointer.ty - tilt.y) * 0.06;
    const spot = place(shape, stage, now);
    const { m, scale, cx, cy, box } = spot;
    if (!busy && (box.bottom < -200 || box.top > height + 200)) {
      if (!canvas.hidden) canvas.hidden = true;
      return;
    }
    canvas.hidden = false;

    // The turn of the whole shape, as a quaternion.
    const trace = m[0] + m[4] + m[8];
    const qs = Math.sqrt(Math.max(0.0001, trace + 1)) * 2;
    const gw = qs / 4;
    const gx = (m[7] - m[5]) / qs;
    const gy = (m[2] - m[6]) / qs;
    const gz = (m[3] - m[1]) / qs;

    const clock = performance.now() - started;
    let flying = false;
    // Coins leave from the page they stood on, which may still be scrolling.
    const scrolled = scrollY - launchedAt;
    let blink = 1;
    if (shape.face) {
      const t = (performance.now() - blinkAt) / 190;
      if (t > 1) blinkAt = performance.now() + 2200 + Math.random() * 3600;
      else if (t > 0) blink = 1 - 0.9 * Math.sin(t * Math.PI);
    }
    const wave = (now * 0.11) % 1;
    const px = pointer.x - width / 2;
    const py = height / 2 - pointer.y;
    const reach = 74;
    const hop = (performance.now() - chosenAt) / 620;

    for (let i = 0; i < COUNT; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      let lx = shape.pos[i3];
      let ly = shape.pos[i3 + 1];
      let lz = shape.pos[i3 + 2];
      let [ax, ay, az, aw] = [
        shape.turn[i4],
        shape.turn[i4 + 1],
        shape.turn[i4 + 2],
        shape.turn[i4 + 3],
      ];
      const group = shape.group[i];
      let tint = shape.tint[i];
      if (shape.face && group > 0) {
        ly = shape.eyeY + (ly - shape.eyeY) * blink + tilt.y * -1.2;
        lx += tilt.x * 1.9;
      } else if (chosen && group === chosen) {
        tint = 2;
        if (hop < 1) ly += Math.sin(hop * Math.PI) * (1.5 + ly * 0.12);
      }
      // A swell that runs through the stacks, pulling their coins apart.
      if (shape.ripple && shape.along[i] >= 0) {
        const d = Math.abs(((wave - shape.along[i] + 1.5) % 1) - 0.5) * 6;
        if (d < 1) lz *= 1 + 0.75 * smooth(1 - d);
      }
      let x = cx + scale * (m[0] * lx + m[1] * ly + m[2] * lz);
      let y = cy + scale * (m[3] * lx + m[4] * ly + m[5] * lz);
      let z = scale * (m[6] * lx + m[7] * ly + m[8] * lz);
      let qx = gw * ax + gx * aw + gy * az - gz * ay;
      let qy = gw * ay - gx * az + gy * aw + gz * ax;
      let qz = gw * az + gx * ay - gy * ax + gz * aw;
      let qw = gw * aw - gx * ax - gy * ay - gz * az;
      let s = scale * (shape.coin ?? 1);

      const color = TINTS[tint];
      let [r, g, b] = [color.r, color.g, color.b];
      const p = clamp((clock - wait[i]) / length);
      if (p < 1) {
        flying = true;
        const e = p < 0.5 ? 4 * p * p * p : 1 - (2 - 2 * p) ** 3 / 2;
        const lift = Math.sin(e * Math.PI);
        const dx = x - from.at[i3];
        const fy = from.at[i3 + 1] + scrolled;
        const dy = y - fy;
        const far = Math.min(260, Math.hypot(dx, dy));
        x = from.at[i3] + dx * e + lift * (luck[i3] - 0.5) * far * 0.55;
        y = fy + dy * e + lift * (luck[i3 + 1] - 0.18) * far * 0.5;
        z =
          from.at[i3 + 2] +
          (z - from.at[i3 + 2]) * e +
          lift * luck[i3 + 2] * far * 0.9;
        s = from.sized[i] + (s - from.sized[i]) * e;
        let [bx, by, bz, bw] = [
          from.turned[i4],
          from.turned[i4 + 1],
          from.turned[i4 + 2],
          from.turned[i4 + 3],
        ];
        if (bx * qx + by * qy + bz * qz + bw * qw < 0)
          [bx, by, bz, bw] = [-bx, -by, -bz, -bw];
        qx = bx + (qx - bx) * e;
        qy = by + (qy - by) * e;
        qz = bz + (qz - bz) * e;
        qw = bw + (qw - bw) * e;
        // Tumble once on the way.
        const turn = far > 20 ? smooth(e) * Math.PI : 0;
        const ts = Math.sin(turn);
        const tc = Math.cos(turn);
        [qx, qy, qz, qw] = [
          qx * tc + qw * ts,
          qy * tc + qz * ts,
          qz * tc - qy * ts,
          qw * tc - qx * ts,
        ];
        // It changes colour as it turns over, edge on.
        const shift = far > 20 ? smooth(clamp((e - 0.42) / 0.16)) : e;
        r = fromColor[i3] + (r - fromColor[i3]) * shift;
        g = fromColor[i3 + 1] + (g - fromColor[i3 + 1]) * shift;
        b = fromColor[i3 + 2] + (b - fromColor[i3 + 2]) * shift;
      }
      at[i3] = x;
      at[i3 + 1] = y;
      at[i3 + 2] = z;
      sized[i] = s;
      colors[i3] = r;
      colors[i3 + 1] = g;
      colors[i3 + 2] = b;
      const n = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
      qx *= n;
      qy *= n;
      qz *= n;
      qw *= n;
      turned[i4] = qx;
      turned[i4 + 1] = qy;
      turned[i4 + 2] = qz;
      turned[i4 + 3] = qw;

      // A light nudge under the pointer.
      const ox = x - px;
      const oy = y - py;
      const o = ox * ox + oy * oy;
      if (o < reach * reach) {
        const k = (1 - Math.sqrt(o) / reach) ** 2;
        x += (ox / reach) * 16 * k;
        y += (oy / reach) * 16 * k;
        z += 16 * k;
      }
      const e = i * 16;
      const [x2, y2, z2] = [qx + qx, qy + qy, qz + qz];
      matrices[e] = (1 - qy * y2 - qz * z2) * s;
      matrices[e + 1] = (qx * y2 + qw * z2) * s;
      matrices[e + 2] = (qx * z2 - qw * y2) * s;
      matrices[e + 4] = (qx * y2 - qw * z2) * s;
      matrices[e + 5] = (1 - qx * x2 - qz * z2) * s;
      matrices[e + 6] = (qy * z2 + qw * x2) * s;
      matrices[e + 8] = (qx * z2 + qw * y2) * s;
      matrices[e + 9] = (qy * z2 - qw * x2) * s;
      matrices[e + 10] = (1 - qx * x2 - qy * y2) * s;
      matrices[e + 12] = x;
      matrices[e + 13] = y;
      matrices[e + 14] = z;
    }
    busy = flying;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;

    // The sun follows the shape, so its shadow map stays sharp.
    const sx = box.left + box.width / 2 - width / 2;
    const sy = height / 2 - box.top - box.height / 2;
    const span = Math.max(box.width, box.height) * 0.72;
    sun.target.position.set(sx, sy, 0);
    sun.position.set(sx - span * 0.75, sy + span * 1.5, span * 1.35);
    const eye = sun.shadow.camera;
    eye.left = eye.bottom = -span;
    eye.right = eye.top = span;
    eye.near = 1;
    eye.far = span * 5;
    eye.updateProjectionMatrix();
    sun.shadow.normalBias = scale * 0.06;
    sun.shadow.bias = -0.0004;

    renderer.render(scene, camera);

    for (const [name, local] of Object.entries(shape.marks ?? {})) {
      const mark = stage.querySelector(`[data-mark="${name}"]`);
      if (mark) mark.style.left = project(local, spot)[0] - box.left + "px";
    }
    tag.hidden = !shape.tops || !chosen;
    if (!tag.hidden) {
      const [wanted, ty] = project(shape.tops[chosen], spot);
      const room = tag.firstElementChild.offsetWidth / 2 + 12;
      const tx = clamp(wanted, room, width - room);
      tag.style.transform = `translate(${tx - box.left}px, ${ty - box.top}px)`;
    }
  }

  size();
  let request = requestAnimationFrame(frame);
  addEventListener("resize", size, { signal });
  addEventListener(
    "pointermove",
    (event) => {
      pointer.tx = (event.clientX / width) * 2 - 1;
      pointer.ty = (event.clientY / height) * 2 - 1;
      if (event.pointerType !== "mouse") return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    },
    { signal, passive: true },
  );
  document.documentElement.addEventListener(
    "pointerleave",
    () => (pointer.x = pointer.y = -1e4),
    { signal },
  );
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(request);
    document.documentElement.classList.remove("coins-on");
    canvas.hidden = true;
    geometry.dispose();
    metal.dispose();
    light.dispose();
    maker.dispose();
    renderer.dispose();
  });

  return {
    spend(dollars) {
      moved = clamp(dollars, 0, shapes.FREE);
    },
    choose(day) {
      chosen = day;
      chosenAt = performance.now();
    },
  };
};
