// Sky dome (gradient, sun, moon, stars, procedural clouds), day/night lighting, fog,
// image-based-lighting environment and GPU weather particles (snow / drifting sand).
import * as THREE from "three";
import { clamp, lerp, smoothstep } from "./noise";
import { MapDef } from "../data/maps";

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.9999;
}`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uDay;
uniform float uTime;
uniform float uCloud;
uniform float uClouds;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){
  float a = 0.5; float s = 0.0;
  for(int i=0;i<5;i++){ s += a*noise(p); p = p*2.03 + 7.1; a *= 0.5; }
  return s;
}
void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.45));
  col = mix(col, uHorizon * 0.85, smoothstep(0.0, -0.12, d.y));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 900.0) * 14.0 + pow(sd, 18.0) * 0.4 + pow(sd, 4.0) * 0.12) * (0.25 + 0.75 * uDay);
  // moon
  float md = max(dot(d, -uSunDir), 0.0);
  col += vec3(0.85, 0.9, 1.0) * pow(md, 1200.0) * 3.0 * (1.0 - uDay);
  // stars
  if (d.y > 0.0 && uDay < 0.7) {
    vec3 sp = floor(d * 220.0);
    float s = hash(sp.xy + sp.z * 17.0);
    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + s * 40.0);
    col += vec3(1.0) * step(0.9975, s) * tw * (0.7 - uDay) * smoothstep(0.0, 0.2, d.y);
  }
  // clouds
  if (uClouds > 0.5 && d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.55 + vec2(uTime * 0.004, uTime * 0.0015);
    float n = fbm(uv * 1.4);
    float dens = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.28, n);
    float lit = 0.55 + 0.45 * smoothstep(0.35, 0.8, fbm(uv * 1.4 + vec2(0.07, 0.04)));
    vec3 cc = mix(uHorizon * 0.5 + 0.18, vec3(1.0) * (0.35 + 0.65 * uDay), lit);
    cc *= mix(vec3(0.12, 0.14, 0.22), vec3(1.0), uDay);
    cc += uSunColor * pow(sd, 6.0) * 0.25 * uDay;
    col = mix(col, cc, dens * smoothstep(0.0, 0.18, d.y) * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface TimeState {
  hour: number;
  sunDir: THREE.Vector3;
  day: number;
  light: number; // 0..1 overall light level for sprites
}

export class SkySystem {
  readonly dome: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;
  private mat: THREE.ShaderMaterial;
  private envScene = new THREE.Scene();
  private envMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvHour = -99;
  hour = 10;
  state: TimeState = { hour: 10, sunDir: new THREE.Vector3(0, 1, 0), day: 1, light: 1 };
  private shadowSize = 0;
  shadowDist = 70;
  private fogBase: number;
  private fogColor: THREE.Color;
  weatherFog = 1;

  constructor(
    private scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
    private def: MapDef,
    clouds: boolean,
  ) {
    const uniforms = () => ({
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uDay: { value: 1 },
      uTime: { value: 0 },
      uCloud: { value: def.cloudCover },
      uClouds: { value: clouds ? 1 : 0 },
    });
    this.mat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: uniforms(), side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
    this.envMat = this.mat.clone();
    this.envMat.uniforms = THREE.UniformsUtils.clone(this.mat.uniforms);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this.mat);
    this.dome.scale.setScalar(4500);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), this.envMat);
    envDome.scale.setScalar(100);
    this.envScene.add(envDome);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = false;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xaac8ff, 0x6b5a45, 0.7);
    scene.add(this.hemi);
    this.fogBase = def.fogDensity;
    this.fogColor = new THREE.Color(def.fogColor);
    this.fog = new THREE.FogExp2(def.fogColor, def.fogDensity);
    scene.fog = this.fog;
  }

  setShadows(level: number, dist: number) {
    const sizes = [0, 1024, 2048, 4096];
    const size = sizes[level];
    this.sun.castShadow = size > 0;
    if (size !== this.shadowSize) {
      this.shadowSize = size;
      if (size > 0) {
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    this.shadowDist = dist;
    const c = this.sun.shadow.camera;
    c.left = -dist;
    c.right = dist;
    c.top = dist;
    c.bottom = -dist;
    c.near = 1;
    c.far = dist * 6;
    c.updateProjectionMatrix();
  }

  setClouds(on: boolean) {
    this.mat.uniforms.uClouds.value = on ? 1 : 0;
    this.envMat.uniforms.uClouds.value = 0;
  }

  setHour(h: number) {
    this.hour = ((h % 24) + 24) % 24;
  }

  /** compute colours and light for the current hour */
  update(dt: number, target: THREE.Vector3, camPos: THREE.Vector3, time: number, advance: boolean, reflections: boolean) {
    if (advance) this.hour = (this.hour + (dt * 24) / (22 * 60)) % 24; // 22 real minutes per day
    const hr = this.hour;
    const az = 0.9;
    const elev = Math.sin(((hr - 6) / 24) * Math.PI * 2) * 1.25; // radians, up to ~70° at noon
    const sunDir = this.state.sunDir.set(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
    const sy = sunDir.y;
    const day = smoothstep(-0.1, 0.22, sy);
    const twi = (1 - smoothstep(0.0, 0.3, Math.abs(sy - 0.02))) * (sy > -0.2 ? 1 : 0);
    this.state.hour = hr;
    this.state.day = day;

    const zenDay = new THREE.Color(0x2f6fc4);
    const zenNight = new THREE.Color(0x02040c);
    const zenith = zenNight.clone().lerp(zenDay, day);
    const horDay = this.fogColor.clone();
    const horNight = new THREE.Color(0x070b16);
    const horTw = new THREE.Color(0xff8a4a);
    const horizon = horNight.clone().lerp(horDay, day).lerp(horTw, twi * 0.65);
    zenith.lerp(new THREE.Color(0x3b4f8a), twi * 0.35);
    const sunCol = new THREE.Color(0xfff2d8).lerp(new THREE.Color(0xff9a50), twi);
    const u = this.mat.uniforms;
    u.uSunDir.value.copy(sunDir);
    u.uZenith.value.copy(zenith);
    u.uHorizon.value.copy(horizon);
    u.uSunColor.value.copy(sunCol);
    u.uDay.value = day;
    u.uTime.value = time;
    this.dome.position.copy(camPos);

    // lights
    const moon = sy < -0.02;
    const dir = moon ? sunDir.clone().multiplyScalar(-1) : sunDir;
    const sunI = moon ? 0.7 * smoothstep(0.0, -0.3, sy) + 0.08 : 8 * smoothstep(-0.02, 0.35, sy) + 0.4 * smoothstep(-0.05, 0.05, sy);
    this.sun.intensity = sunI;
    this.sun.color.set(moon ? 0x9db8ff : 0xffffff).lerp(sunCol, moon ? 0 : 0.9);
    // shadow follows the target in texel-snapped steps
    const snap = 2;
    const tx = Math.round(target.x / snap) * snap;
    const tz = Math.round(target.z / snap) * snap;
    const ty = target.y;
    this.sun.target.position.set(tx, ty, tz);
    this.sun.position.set(tx + dir.x * this.shadowDist * 2.5, ty + Math.max(dir.y, 0.12) * this.shadowDist * 2.5, tz + dir.z * this.shadowDist * 2.5);
    this.sun.target.updateMatrixWorld();
    this.hemi.intensity = lerp(0.18, 1.5, day) + twi * 0.2;
    this.hemi.color.copy(zenith).lerp(new THREE.Color(0xffffff), 0.35);
    this.hemi.groundColor.set(this.def.id === "snow" ? 0x9aa6b4 : this.def.id === "desert" ? 0x9a7a4a : 0x4a5a38).multiplyScalar(lerp(0.08, 1, day));

    // fog
    this.fog.color.copy(horizon);
    this.fog.density = this.fogBase * this.weatherFog * lerp(1.4, 1, day);
    this.renderer.toneMappingExposure = lerp(1.15, 0.95, day);
    this.state.light = clamp(0.12 + day * 0.88 + twi * 0.1, 0, 1);

    // image based lighting, refreshed when the sky changed enough
    const dh = Math.abs((((hr - this.lastEnvHour + 12) % 24) + 24) % 24 - 12);
    if (this.lastEnvHour < -50 || dh > 0.6) {
      this.updateEnv(reflections);
      this.lastEnvHour = hr;
    }
    this.scene.environmentIntensity = lerp(0.15, 1.0, day) * (reflections ? 1 : 0.6);
  }

  private updateEnv(reflections: boolean) {
    const eu = this.envMat.uniforms;
    const u = this.mat.uniforms;
    eu.uSunDir.value.copy(u.uSunDir.value);
    eu.uZenith.value.copy(u.uZenith.value);
    eu.uHorizon.value.copy(u.uHorizon.value);
    eu.uSunColor.value.copy(u.uSunColor.value);
    eu.uDay.value = u.uDay.value;
    eu.uClouds.value = 0;
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 500);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
    void reflections;
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.mat.dispose();
    this.envMat.dispose();
    this.scene.remove(this.dome, this.sun, this.hemi);
  }
}

// ---------------------------------------------------------------------------- weather

export class Weather {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private box = new THREE.Vector3(80, 45, 80);

  constructor(
    scene: THREE.Scene,
    kind: "snow" | "dust" | "none",
    amount: number,
  ) {
    const count = kind === "none" ? 1 : Math.floor((kind === "snow" ? 6000 : 900) * clamp(amount, 0.1, 1.5));
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) pos[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const snow = kind === "snow";
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uBox: { value: this.box },
        uScale: { value: 600 },
        uSize: { value: snow ? 0.07 : 0.5 },
        uFall: { value: snow ? 1.6 : 0.0 },
        uWind: { value: snow ? new THREE.Vector2(1.2, 0.5) : new THREE.Vector2(9, 3) },
        uColor: { value: new THREE.Color(snow ? 0xffffff : 0xe2c48c) },
        uAlpha: { value: snow ? 0.85 : 0.18 },
        uLight: { value: 1 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform float uScale; uniform float uSize; uniform float uFall; uniform vec2 uWind;
        varying float vFade;
        void main(){
          vec3 p = position * uBox;
          p.y -= uTime * uFall;
          p.x += uTime * uWind.x + sin(uTime*0.7 + position.z*20.0) * 0.6;
          p.z += uTime * uWind.y + cos(uTime*0.6 + position.x*20.0) * 0.6;
          vec3 rel = mod(p - uCam, uBox) - uBox * 0.5;
          vec3 world = uCam + rel;
          vec4 mv = viewMatrix * vec4(world, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uSize * uScale / max(0.5, -mv.z), 1.0, 24.0);
          vFade = (1.0 - smoothstep(0.35, 0.5, length(rel.xz) / uBox.x)) * (1.0 - smoothstep(0.35, 0.5, abs(rel.y) / uBox.y));
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uAlpha; uniform float uLight; varying float vFade;
        void main(){
          vec2 c = gl_PointCoord - 0.5; float d = length(c);
          float a = smoothstep(0.5, 0.15, d) * vFade * uAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * uLight, a);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.visible = kind !== "none";
    scene.add(this.points);
  }

  update(time: number, cam: THREE.Vector3, light: number, screenH: number, fov: number) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uCam.value.copy(cam);
    u.uLight.value = 0.25 + light * 0.75;
    u.uScale.value = (screenH * 0.5) / Math.tan((fov * Math.PI) / 360);
  }

  dispose() {
    this.points.parent?.remove(this.points);
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}
