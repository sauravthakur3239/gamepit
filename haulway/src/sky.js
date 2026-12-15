// Day and night: sky dome, sun, ambient light, fog and stars, driven by the game clock.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';

// [hour, zenith, horizon, sun colour, sun intensity, ambient intensity]
const KEYS = [
  [0, '#050914', '#121a2c', '#8aa0ff', 0.12, 0.28],
  [5, '#0a1226', '#2a2c44', '#8aa0ff', 0.12, 0.3],
  [6.2, '#35558a', '#f09a5e', '#ffa860', 0.9, 0.5],
  [8, '#3f7bc4', '#cfd3cf', '#ffe6c4', 2.4, 0.85],
  [13, '#2f6dc2', '#b3cde4', '#fff6e6', 2.9, 0.92],
  [17.5, '#3c70b8', '#e0c597', '#ffd9a0', 2.4, 0.82],
  [19.3, '#2a3a6a', '#f07e4c', '#ff9050', 0.95, 0.5],
  [20.6, '#0c1430', '#33304a', '#8aa0ff', 0.14, 0.32],
  [24, '#050914', '#121a2c', '#8aa0ff', 0.12, 0.28],
];

const ZEN = new THREE.Color(),
  HOR = new THREE.Color(),
  SUN_C = new THREE.Color(),
  TMP_C = new THREE.Color(),
  WHITE = new THREE.Color('#ffffff'),
  DIR = new THREE.Vector3();

export class Sky {
  constructor(scene, renderer, quality) {
    this.scene = scene;
    this.uniforms = {
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      night: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float night; varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 col = mix(horizon, zenith, pow(h, 0.55));
          if (d.y < 0.0) col = horizon * 0.9;
          float s = max(dot(d, sunDir), 0.0);
          col += sunColor * (pow(s, 600.0) * 6.0 + pow(s, 12.0) * 0.25) * (1.0 - night * 0.6);
          // stars
          vec3 q = floor(d * 400.0);
          float st = step(0.9975, hash(q)) * night * smoothstep(0.05, 0.3, d.y);
          col += vec3(st);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);

    this.sun = new THREE.DirectionalLight('#ffffff', 3);
    this.sun.castShadow = quality > 0;
    const s = quality >= 2 ? 2048 : 1024;
    this.sun.shadow.mapSize.set(s, s);
    const c = this.sun.shadow.camera;
    c.left = -70;
    c.right = 70;
    c.top = 70;
    c.bottom = -70;
    c.near = 1;
    c.far = 600;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#bcd6ff', '#5a5a40', 1);
    scene.add(this.hemi);
    scene.fog = new THREE.Fog('#c4dcef', 300, 2200);
    this.night = 0;
  }

  setShadows(on) {
    this.sun.castShadow = on;
  }
  setShadowSize(n) {
    const sh = this.sun.shadow;
    if (sh.mapSize.x === n) return;
    sh.mapSize.set(n, n);
    if (sh.map) {
      sh.map.dispose();
      sh.map = null;
    }
  }

  // minutes since midnight; focus = point the shadow camera follows
  update(minutes, focus, fogFar) {
    const hour = (minutes / 60) % 24;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1][0] <= hour) i++;
    const a = KEYS[i],
      b = KEYS[i + 1];
    const t = clamp((hour - a[0]) / (b[0] - a[0]), 0, 1);
    const mix = (out, ca, cb) => out.set(ca).lerp(TMP_C.set(cb), t);
    const zen = mix(ZEN, a[1], b[1]),
      hor = mix(HOR, a[2], b[2]),
      sunC = mix(SUN_C, a[3], b[3]);
    const sunI = lerp(a[4], b[4], t),
      amb = lerp(a[5], b[5], t);
    // sun path: rises in the east (+x) around 6:00, sets in the west at 20:00
    const day = (hour - 6) / 14; // 0..1 while up
    const ang = day * Math.PI;
    const up = Math.sin(ang);
    let dir;
    if (up > -0.05) dir = DIR.set(Math.cos(ang), Math.max(up, 0.05) * 0.95, 0.35).normalize();
    else {
      // moon: opposite side of the sky
      const nd = ((hour + 24 - 20) % 24) / 10;
      dir = DIR.set(-Math.cos(nd * Math.PI), Math.max(0.15, Math.sin(nd * Math.PI)) * 0.9, -0.3).normalize();
    }
    this.night = 1 - smoothstep(0.25, 0.9, sunI);
    const u = this.uniforms;
    u.zenith.value.copy(zen);
    u.horizon.value.copy(hor);
    u.sunDir.value.copy(dir);
    u.sunColor.value.copy(sunC);
    u.night.value = this.night;
    this.sun.color.copy(sunC);
    this.sun.intensity = sunI;
    this.hemi.intensity = amb;
    this.hemi.color.copy(zen).lerp(WHITE, 0.5);
    this.hemi.groundColor.set('#4d4434').multiplyScalar(0.5 + amb * 0.5);
    this.scene.fog.color.copy(hor);
    this.scene.fog.far = fogFar * (1 - this.night * 0.35);
    this.scene.fog.near = this.scene.fog.far * 0.12;
    this.dome.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(dir, 300);
    this.sun.target.position.copy(focus);
    // snap the shadow camera to texels to stop shimmering
    return this.night;
  }
}
