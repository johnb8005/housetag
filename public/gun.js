// The Three.js layer drawn over the camera: the blaster in your hands, muzzle flash and beams.
import * as THREE from "three";

// fit: "window" fills the screen (the game); "element" follows the canvas's own box (the landing page).
export function createGunLayer(canvas, { fit = "window" } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(50, 1, 0.01, 60);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.7));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(-1, 2, 1.5);
  scene.add(key);

  const gun = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({
    color: 0x30343b,
    roughness: 0.45,
    metalness: 0.55,
  });
  const poly = new THREE.MeshStandardMaterial({ color: 0x535a66, roughness: 0.7, metalness: 0.2 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x8fd8ff });
  const part = (w, h, d, x, y, z, m = /** @type {THREE.Material} */ (metal), rx = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.rotation.x = rx;
    gun.add(b);
    return b;
  };
  part(0.09, 0.11, 0.42, 0, 0, -0.05); // receiver
  part(0.07, 0.07, 0.3, 0, 0.012, -0.4, poly); // barrel shroud
  part(0.04, 0.025, 0.36, 0, 0.068, -0.1, poly); // top rail
  part(0.05, 0.04, 0.03, 0, 0.098, 0.1); // rear sight
  part(0.02, 0.035, 0.03, 0, 0.065, -0.5); // front sight
  part(0.06, 0.17, 0.08, 0, -0.12, 0.09, poly, 0.3); // grip
  part(0.05, 0.15, 0.07, 0, -0.11, -0.09); // magazine
  part(0.08, 0.09, 0.14, 0, -0.01, 0.22, poly); // stock
  part(0.094, 0.012, 0.2, 0, 0.022, -0.1, glow); // light strip, turns amber while reloading
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.08, 14), metal);
  muzzle.rotation.x = Math.PI / 2;
  muzzle.position.set(0, 0.012, -0.58);
  gun.add(muzzle);
  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 10, 8),
    new THREE.MeshBasicMaterial({
      color: 0xbfe8ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  flash.position.set(0, 0.012, -0.67);
  flash.visible = false;
  gun.add(flash);
  const REST = new THREE.Vector3(0.11, -0.165, -0.42);
  gun.position.copy(REST);
  scene.add(gun);

  // beams: thin additive cylinders from the muzzle towards the aim point (screen centre)
  const beamGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 6, 1, true);
  beamGeo.rotateX(Math.PI / 2);
  const beams = [];
  function beam(from, to, color, life = 0.13) {
    const m = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.position.copy(from).lerp(to, 0.5);
    m.scale.z = from.distanceTo(to);
    m.lookAt(to);
    scene.add(m);
    beams.push({ m, life, max: life });
  }

  const s = {
    recoil: 0,
    reload: 0,
    reloadTime: 1,
    swayX: 0,
    swayY: 0,
    tx: 0,
    ty: 0,
    t: 0,
    visible: true,
  };
  // the gun lags a little behind the phone as you swing it around
  addEventListener("devicemotion", (e) => {
    const r = e.rotationRate;
    if (!r) return;
    const landscape = innerWidth > innerHeight;
    const yaw = landscape ? r.alpha : r.beta,
      pitch = landscape ? r.beta : r.alpha;
    s.tx = Math.max(-1, Math.min(1, (yaw || 0) / 220));
    s.ty = Math.max(-1, Math.min(1, (pitch || 0) / 220));
  });

  function resize() {
    const w = (fit === "element" ? canvas.clientWidth : innerWidth) || 1;
    const h = (fit === "element" ? canvas.clientHeight : innerHeight) || 1;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.fov = w >= h ? 50 : 78;
    cam.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  if (fit === "element" && typeof ResizeObserver !== "undefined")
    new ResizeObserver(resize).observe(canvas);
  resize();

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    s.t += dt;
    s.recoil = Math.max(0, s.recoil - dt * 7);
    s.swayX += (s.tx - s.swayX) * Math.min(1, dt * 6);
    s.swayY += (s.ty - s.swayY) * Math.min(1, dt * 6);
    s.tx *= 0.9;
    s.ty *= 0.9;
    let dip = 0;
    if (s.reload > 0) {
      s.reload = Math.max(0, s.reload - dt);
      dip = Math.sin(Math.PI * (1 - s.reload / s.reloadTime));
    }
    gun.visible = s.visible;
    gun.position.set(
      REST.x + s.swayX * 0.03,
      REST.y + Math.sin(s.t * 1.6) * 0.003 + s.swayY * 0.02 - dip * 0.16,
      REST.z + s.recoil * 0.05,
    );
    gun.rotation.set(
      s.recoil * 0.09 - dip * 0.7 + s.swayY * 0.05,
      0.05 - s.swayX * 0.08,
      dip * 0.25,
    );
    glow.color.setHex(s.reload > 0 ? 0xffb347 : 0x8fd8ff);
    for (let i = beams.length - 1; i >= 0; i--) {
      const b = beams[i];
      b.life -= dt;
      b.m.material.opacity = Math.max(0, b.life / b.max);
      if (b.life <= 0) {
        scene.remove(b.m);
        b.m.material.dispose();
        beams.splice(i, 1);
      }
    }
    renderer.render(scene, cam);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    // aimX, aimY: where the shot goes, -1..1 across the view (0, 0 is the crosshair in the game)
    fire(aimX = 0, aimY = 0) {
      s.recoil = 1;
      flash.visible = true;
      setTimeout(() => (flash.visible = false), 45);
      const reach = 40;
      const half = Math.tan((cam.fov * Math.PI) / 360) * reach;
      beam(
        new THREE.Vector3(REST.x, REST.y + 0.01, -1.05),
        new THREE.Vector3(aimX * half * cam.aspect, aimY * half, -reach),
        0x9fdcff,
      );
    },
    // a shot coming at you: a red streak from the middle of the view past your shoulder
    incoming() {
      beam(
        new THREE.Vector3(0, 0, -30),
        new THREE.Vector3((Math.random() - 0.5) * 1.6, (Math.random() - 0.3) * 0.9, -1.6),
        0xff5a6e,
        0.16,
      );
    },
    reload(seconds) {
      s.reload = s.reloadTime = seconds;
    },
    show(v) {
      s.visible = v;
    },
  };
}
