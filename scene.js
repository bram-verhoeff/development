// The Coast — 3D-paviljoen op palen, nagebouwd naar dronebeelden van het echte paviljoen.
// Scroll draait de camera om het paviljoen en schuift het licht van middag naar zonsondergang.
// Echte luchten (Poly Haven HDRI's, CC0) voor achtergrond en licht, spiegelende zee,
// gescande PBR-texturen (Poly Haven, CC0), interieur met lampen, helmgras in de wind
// en een nabewerking met AO, bloom en een filmische grade. Bronnen: assets/3d/BRONNEN.txt
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { Water } from 'three/addons/objects/Water.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const canvas = document.querySelector('[data-scene]');
const track = document.querySelector('[data-orbit]');
if (canvas && track) start().catch((err) => { console.error(err); document.documentElement.classList.add('no-webgl'); });

async function start() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  } catch (err) {
    document.documentElement.classList.add('no-webgl');
    return;
  }

  const small = matchMedia('(max-width: 48rem)').matches;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const Q = small ? 0 : 1; // kwaliteitsniveau
  renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 6000);
  const clockU = { value: 0 }; // gedeelde tijd voor gras en schuim

  // ---- Geografie: x langs de kust, +z richting zee. -------------------------
  const SHORE_Z = 26;
  const groundY = (x, z) => {
    let h = 0.05 * (SHORE_Z - z);
    const d = smoothstep(-20, -46, z);
    h += d * (5 + 2.6 * Math.sin(x * 0.045 + 1.3) + 1.6 * Math.sin(x * 0.13 + z * 0.09) + 0.8 * Math.sin(x * 0.31 - z * 0.27));
    h += (fbm(x * 0.08, z * 0.08) - 0.5) * (0.5 + d * 2.2);
    return h;
  };

  // Strandpad (loopschotten) vanaf de strandopgang in de duinen naar de achtertrap
  const PATH = new THREE.CatmullRomCurve3([
    new THREE.Vector3(26.2, 0, -10.1), new THREE.Vector3(28, 0, -15), new THREE.Vector3(24, 0, -22),
    new THREE.Vector3(15, 0, -28), new THREE.Vector3(6, 0, -33),
    new THREE.Vector3(1.5, 0, -39), new THREE.Vector3(-1, 0, -48), new THREE.Vector3(-2, 0, -64),
  ]);
  const pathSamples = PATH.getSpacedPoints(240);
  const pathDist = (x, z) => {
    let d = 1e9;
    for (const q of pathSamples) d = Math.min(d, (q.x - x) ** 2 + (q.z - z) ** 2);
    return Math.sqrt(d);
  };

  // ---- Assets laden -------------------------------------------------------------
  const A = 'assets/3d/';
  const texLoader = new THREE.TextureLoader();
  const rgbe = new RGBELoader().setDataType(THREE.FloatType);
  const loadTex = (f, srgb) => texLoader.loadAsync(A + f).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
  const pbr = (id) => Promise.all([loadTex(id + '_diff.webp', true), loadTex(id + '_nor_gl.webp'), loadTex(id + '_rough.webp')])
    .then(([map, normalMap, roughnessMap]) => ({ map, normalMap, roughnessMap }));
  const [hdrDay, hdrDusk, ldrDay, ldrDusk, T_sand, T_deck, T_clad, T_pile, T_roof] = await Promise.all([
    rgbe.loadAsync(A + 'day_1k.hdr'), rgbe.loadAsync(A + 'dusk_1k.hdr'),
    loadTex('day_sky.webp', false), loadTex('dusk_sky.webp', false),
    pbr('sand_01'), pbr('wood_floor_deck'), pbr('weathered_brown_planks'), pbr('rough_wood'), pbr('factory_wall'),
  ]);
  for (const t of [hdrDay, hdrDusk]) { t.mapping = THREE.EquirectangularReflectionMapping; t.wrapS = THREE.RepeatWrapping; }
  for (const t of [ldrDay, ldrDusk]) { t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }

  // De zon zit in elke HDRI ergens anders: zoek de felste pixel, en draai de lucht zo dat
  // de middagzon achter de camera staat en de avondzon boven zee ondergaat.
  const sunOf = (t) => {
    const { data, width, height } = t.image;
    let best = -1, bi = 0;
    for (let i = 0; i < width * height; i++) {
      const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
      if (l > best) { best = l; bi = i; }
    }
    const u = ((bi % width) + 0.5) / width, v = 1 - (Math.floor(bi / width) + 0.5) / height;
    const phi = (u - 0.5) * Math.PI * 2, el = (v - 0.5) * Math.PI;
    return new THREE.Vector3(Math.cos(el) * Math.cos(phi), Math.sin(el), Math.cos(el) * Math.sin(phi));
  };
  const horizonOf = (t) => { // gemiddelde kleur net boven de horizon, voor de mist
    const { data, width, height } = t.image;
    const row = Math.floor(height * 0.47), c = new THREE.Color(0, 0, 0);
    for (let x = 0; x < width; x++) { const i = (row * width + x) * 4; c.r += data[i]; c.g += data[i + 1]; c.b += data[i + 2]; }
    return c.multiplyScalar(1 / width);
  };
  const rotFor = (from, az) => { // hoek om Y die de HDRI-zon op azimut az zet
    const want = Math.atan2(Math.sin(az), Math.cos(az));
    let bestR = 0, bestD = 9; const v = new THREE.Vector3(), m = new THREE.Matrix4();
    for (let k = 0; k < 720; k++) {
      const R = (k / 720) * Math.PI * 2; v.copy(from).applyMatrix4(m.makeRotationY(R));
      const d = Math.abs(Math.atan2(Math.sin(Math.atan2(v.x, v.z) - want), Math.cos(Math.atan2(v.x, v.z) - want)));
      if (d < bestD) { bestD = d; bestR = R; }
    }
    return bestR;
  };
  const AZ_DAY = 2.1, AZ_DUSK = 0.54;
  const sunDayH = sunOf(hdrDay), sunDuskH = sunOf(hdrDusk);
  const rotDay = rotFor(sunDayH, AZ_DAY), rotDusk = rotFor(sunDuskH, AZ_DUSK);
  const elDay = Math.asin(THREE.MathUtils.clamp(sunDayH.y, 0.05, 0.95)), elDusk = Math.max(Math.asin(sunDuskH.y), 0.012);
  const fogDay = horizonOf(hdrDay), fogDusk = horizonOf(hdrDusk);
  const sunDir = new THREE.Vector3();

  // ---- Lucht: twee echte luchten, overvloeiend van middag naar avond ----------------
  // De JPG's zijn al voor het scherm belicht; de shader rekent ze terug naar lineair licht
  // zodat de ACES-tonemapping aan het eind ze weer precies zo laat zien.
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      tDay: { value: ldrDay }, tDusk: { value: ldrDusk }, uMix: { value: 0 },
      rDay: { value: new THREE.Matrix3() }, rDusk: { value: new THREE.Matrix3() }, uExposure: { value: 1 },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform sampler2D tDay, tDusk; uniform float uMix, uExposure; uniform mat3 rDay, rDusk; varying vec3 vDir;
      vec2 eq(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5); }
      vec3 rrt(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
      vec3 aces(vec3 c){
        const mat3 i = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
        const mat3 o = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
        c *= uExposure / 0.6; return clamp(o * rrt(i * c), 0.0, 1.0);
      }
      vec3 invAces(vec3 y){ // per kanaal terugzoeken via bisectie op een grijze as
        vec3 lo = vec3(0.0), hi = vec3(40.0);
        for (int k = 0; k < 18; k++){ vec3 mid = (lo + hi) * 0.5; vec3 f = vec3(aces(vec3(mid.r)).r, aces(vec3(mid.g)).g, aces(vec3(mid.b)).b);
          lo = mix(lo, mid, step(f, y)); hi = mix(mid, hi, step(f, y)); }
        return (lo + hi) * 0.5;
      }
      vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
      void main(){
        vec3 d = normalize(vDir);
        vec3 a = texture2D(tDay, eq(rDay * d)).rgb, b = texture2D(tDusk, eq(rDusk * d)).rgb;
        vec3 c = mix(a, b, uMix);
        gl_FragColor = vec4(invAces(toLin(min(c, vec3(0.985)))), 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 64, 32), skyMat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  skyMat.uniforms.rDay.value.setFromMatrix4(new THREE.Matrix4().makeRotationY(-rotDay));
  skyMat.uniforms.rDusk.value.setFromMatrix4(new THREE.Matrix4().makeRotationY(-rotDusk));

  scene.fog = new THREE.FogExp2(0xc9d6dc, 0.0008);

  // ---- Zand + duinen --------------------------------------------------------
  const sandSeg = small ? 160 : 260;
  const sandGeo = new THREE.PlaneGeometry(1000, 560, sandSeg, Math.round(sandSeg * 0.6));
  sandGeo.rotateX(-Math.PI / 2);
  sandGeo.translate(0, 0, -170);
  {
    const pos = sandGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const wet = new Float32Array(pos.count);
    const dry = new THREE.Color(0xfff6ea), damp = new THREE.Color(0x8c7860), dune = new THREE.Color(0xf4ebdc), shade = new THREE.Color(0xe2d4bd);
    const vegA = new THREE.Color(0x7f8c50), vegB = new THREE.Color(0x56633a);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, groundY(x, z));
      const w = smoothstep(SHORE_Z - 10, SHORE_Z - 0.5, z);
      c.copy(dry).lerp(shade, fbm(x * 0.03 + 7, z * 0.03) * 0.7).lerp(damp, w).lerp(dune, smoothstep(-22, -40, z) * 0.5);
      // Duinen: de top is groen begroeid, met hier en daar een kale zandplek
      const veg = smoothstep(-25, -33, z) * smoothstep(0.28, 0.42, fbm(x * 0.05 + 3, z * 0.05 + 1));
      const onPath = z < -18 ? smoothstep(3.2, 1.2, pathDist(x, z)) : 0;
      c.lerp(vegA.clone().lerp(vegB, fbm(x * 0.18, z * 0.18)), veg * 0.92 * (1 - onPath));
      col.set([c.r, c.g, c.b], i * 3);
      wet[i] = w;
    }
    sandGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    sandGeo.setAttribute('wet', new THREE.BufferAttribute(wet, 1));
    sandGeo.computeVertexNormals();
  }
  const sandMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, ...T_sand, normalScale: new THREE.Vector2(0.8, 0.8),
  });
  for (const t of Object.values(T_sand)) t.repeat.set(260, 146);
  // Nat zand glanst: ruwheid per vertex uit het 'wet'-attribuut.
  sandMat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float wet; varying float vWet;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWet = wet;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWet;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.28, vWet);')
      .replace('#include <map_fragment>', '#include <map_fragment>\n{ float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, 0.5) * 1.3; }');
  };
  const sand = new THREE.Mesh(sandGeo, sandMat);
  sand.receiveShadow = true;
  scene.add(sand);

  // ---- Zee: spiegelend water ----------------------------------------------------
  const water = new Water(new THREE.PlaneGeometry(6000, 6000), {
    textureWidth: small ? 256 : 1024, textureHeight: small ? 256 : 1024,
    waterNormals: makeWaterNormals(),
    sunDirection: new THREE.Vector3(), sunColor: 0xffffff,
    waterColor: 0x0f3a44, distortionScale: 2.2, fog: true,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  water.material.uniforms.size.value = 2.4;
  scene.add(water);

  // Branding: schuimstrepen en een dun laagje water over het natte zand
  const foamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uShore: { value: SHORE_Z }, uLight: { value: 1 } }]),
    vertexShader: `varying vec3 vW;
      #include <fog_pars_vertex>
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uTime, uShore, uLight; varying vec3 vW;
      #include <fog_pars_fragment>
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fb(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*n(p); p*=2.03; a*=0.5; } return s; }
      void main(){
        float d = vW.z - uShore;
        float swash = sin(uTime * 0.55) * 1.6;
        float edge = d + swash + (fb(vW.xz*0.15 + uTime*0.05) - 0.5) * 3.0;
        float sheet = smoothstep(-5.0, -0.5, edge) * smoothstep(1.5, -0.5, edge);
        float lines = 0.0;
        for (int k = 0; k < 3; k++) {
          float fk = float(k);
          float z0 = mod(uTime * 1.4 + fk * 5.0, 15.0);
          float l = smoothstep(0.9, 0.0, abs(d - 14.0 + z0)) * smoothstep(0.0, 4.0, z0) * smoothstep(15.0, 9.0, z0);
          lines += l * smoothstep(0.35, 0.75, fb(vW.xz * vec2(0.18, 0.6) + fk * 3.1 + uTime * 0.08));
        }
        float lace = smoothstep(0.55, 0.85, fb(vW.xz * 0.9 + uTime * 0.12)) * smoothstep(-2.0, 0.5, edge) * smoothstep(2.5, 0.0, edge);
        float a = clamp(sheet * 0.35 + lines * 0.85 + lace * 0.9, 0.0, 1.0);
        vec3 col = mix(vec3(0.55, 0.62, 0.6), vec3(0.97, 0.97, 0.95), clamp(lines + lace, 0.0, 1.0)) * uLight;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const foamGeo = new THREE.PlaneGeometry(1400, 26, 1, 1);
  foamGeo.rotateX(-Math.PI / 2);
  const foam = new THREE.Mesh(foamGeo, foamMat);
  foam.position.set(0, 0.04, SHORE_Z + 6);
  scene.add(foam);

  // ---- Materialen -----------------------------------------------------------
  const woodTex = makeWood('#9b7a57', 1);
  const withRepeat = (set, x, y) => { const o = {}; for (const [k, t] of Object.entries(set)) { o[k] = t.clone(); o[k].repeat.set(x, y); o[k].needsUpdate = true; } return o; };
  const wood = new THREE.MeshStandardMaterial({ ...withRepeat(T_pile, 1, 2.5), roughness: 1 });
  desaturate(wood, 0.55, 1.2); // licht, door zon en zout verweerd hout
  const deckWood = new THREE.MeshStandardMaterial({ ...withRepeat(T_deck, 9, 4.5), roughness: 1 });
  desaturate(deckWood, 0.72, 1.0);
  const darkWood = new THREE.MeshStandardMaterial({ ...withRepeat(T_pile, 3, 1), color: 0x7a6656, roughness: 1 });
  const lightWood = new THREE.MeshStandardMaterial({ map: woodTex.map, bumpMap: woodTex.bump, bumpScale: 1, roughness: 0.7 });
  const cladding = new THREE.MeshStandardMaterial({ ...withRepeat(T_clad, 7, 1.2), color: 0x8a776a, roughness: 1 }); // donker gebeitst
  const roofT = withRepeat(T_roof, 0.35, 0.6);
  const roofMat = new THREE.MeshStandardMaterial({ normalMap: roofT.normalMap, roughnessMap: roofT.roughnessMap, color: 0x3b3e41, roughness: 0.9, metalness: 0.45, side: THREE.DoubleSide });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xd8e6e8, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.22,
    ior: 1.5, specularIntensity: 1, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide,
  });
  const steel = new THREE.MeshStandardMaterial({ color: 0x2c2b2a, roughness: 0.45, metalness: 0.8 });
  const wicker = new THREE.MeshStandardMaterial({ color: 0xb8976a, roughness: 0.95, bumpMap: makeWeave(), bumpScale: 2 });
  const cushion = new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 1 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x1f1f1f, emissive: new THREE.Color(0xffc27a), emissiveIntensity: 0 });
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: new THREE.Color(0xffb86b), emissiveIntensity: 0 });
  const ceilT = withRepeat(T_deck, 11, 3.5); // houten rabat onder de kap
  const ceilingMat = new THREE.MeshStandardMaterial({ map: ceilT.map, normalMap: ceilT.normalMap, color: 0xffe9d0, roughness: 0.8, emissive: new THREE.Color(0xff9d55), emissiveIntensity: 0, emissiveMap: ceilT.map });
  desaturate(ceilingMat, 0.55, 1.5);
  const glowSprites = [], doorLeaves = [];
  const grassMat = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide });
  // Wind: het gras buigt, sterker aan de top.
  grassMat.onBeforeCompile = (s) => {
    s.uniforms.uTime = clockU;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float bend = pow(max(position.y, 0.0) / 1.2, 2.0);
        float gust = sin(uTime * 1.7 + iw.x * 0.15 + iw.z * 0.1) * 0.5 + sin(uTime * 3.1 + iw.x * 0.6) * 0.18;
        transformed.x += bend * (0.18 + gust * 0.22);
        transformed.z += bend * gust * 0.08;`);
  };

  // ---- Paviljoen, nagebouwd naar de dronebeelden ------------------------------------
  // Groot zadeldak van antraciet staal met staande naden over een donker houten gebouw met
  // veel glas. Aan zeezijde een overdekte veranda, aan de kopse kanten een lager afdakje
  // onder de topgevel. Open dek aan de uiteinden, houten reling met spijlen, palmen in bakken,
  // en dat alles op een woud van lichte, verweerde palen.
  const pav = new THREE.Group();
  const PZ = -6;
  const DECK_Y = groundY(0, PZ) + 3.2;
  pav.position.set(0, 0, PZ);
  scene.add(pav);
  const shadowAll = (o) => { o.castShadow = true; o.receiveShadow = true; return o; };

  const DW = 40, DD = 19;
  const deck = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(DW, 0.36, DD), [darkWood, darkWood, deckWood, darkWood, darkWood, darkWood]));
  deck.position.y = DECK_Y - 0.18;
  pav.add(deck);
  const edge = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(DW + 0.3, 0.5, DD + 0.3), wood));
  edge.position.y = DECK_Y - 0.5;
  pav.add(edge);

  // Palen: dicht op elkaar, licht en verweerd, met dwarsbalken en schoren
  {
    const xs = [], zs = [];
    for (let x = -DW / 2 + 0.8; x <= DW / 2 - 0.7; x += 2.9) xs.push(x);
    for (let z = -DD / 2 + 0.8; z <= DD / 2 - 0.7; z += 3.0) zs.push(z);
    const pileGeo = new THREE.CylinderGeometry(0.17, 0.2, 1, 12);
    const piles = new THREE.InstancedMesh(pileGeo, wood, xs.length * zs.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); let i = 0, seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const x of xs) for (const z of zs) {
      const g = groundY(x, z + PZ) - 1.2;
      const len = DECK_Y - 0.7 - g;
      q.setFromEuler(e.set((rnd() - 0.5) * 0.015, rnd() * 6, (rnd() - 0.5) * 0.015));
      m.compose(new THREE.Vector3(x + (rnd() - 0.5) * 0.15, g + len / 2, z + (rnd() - 0.5) * 0.15), q, new THREE.Vector3(1, len, 1));
      piles.setMatrixAt(i++, m);
    }
    pav.add(shadowAll(piles));
    for (const z of zs) {
      const beam = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(DW - 0.4, 0.42, 0.26), wood));
      beam.position.set(0, DECK_Y - 0.9, z);
      pav.add(beam);
    }
    const braceGeo = new THREE.BoxGeometry(0.08, 0.16, 1);
    const braces = [];
    for (let k = 0; k < xs.length - 1; k += 2) for (const z of [zs[0], zs[zs.length - 1]]) braces.push([xs[k], xs[k + 1], z]);
    const br = new THREE.InstancedMesh(braceGeo, wood, braces.length);
    let b = 0;
    for (const [x0, x1, z] of braces) {
      const gy = groundY((x0 + x1) / 2, z + PZ);
      const top = DECK_Y - 1.1, bot = Math.max(gy + 0.5, top - 1.9);
      const dx = x1 - x0, dy = top - bot, len = Math.hypot(dx, dy);
      q.setFromEuler(e.set(0, Math.PI / 2, 0));
      const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(dy, dx));
      m.compose(new THREE.Vector3((x0 + x1) / 2, (top + bot) / 2, z), rot.multiply(q), new THREE.Vector3(1, 1, len));
      br.setMatrixAt(b++, m);
    }
    pav.add(shadowAll(br));
  }

  // Gebouw: donker hout en glas, iets uit het midden zodat er rechts een open dek overblijft
  const BX = -2.5, BW = 26, BD = 10, BH = 3.2, BZ = -2.5;
  const frontZ = BZ + BD / 2;
  const DOOR_X = -1.625, DOOR_W = 1.9, DOOR_H = 2.5; // dubbele glazen deur in de zeegevel (x binnen het gebouw)
  const EAVE = DECK_Y + BH;
  const RZ0 = -9.3, RZ1 = 6.3, RD = RZ1 - RZ0, RCZ = (RZ0 + RZ1) / 2, RH = 2.8;
  const RL = BW + 1.4;
  const roofUnder = (z) => EAVE + RH * (1 - Math.abs(z - RCZ) / (RD / 2)) - 0.14;
  {
    const bld = new THREE.Group();
    bld.position.x = BX;
    pav.add(bld);
    const floorY = DECK_Y;
    const back = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(BW, BH, 3.2), cladding));
    back.position.set(0, floorY + BH / 2, BZ - BD / 2 + 1.6);
    bld.add(back);

    // Interieur naar de foto's: lichte betonvloer, open kap met lichte houten spanten,
    // lamellenwand, lange bar van noten en brons, eikenhouten tafels met taupe kuipstoelen,
    // een lange zwarte tafel, olijfbomen en sputniklampen.
    const honey = new THREE.MeshStandardMaterial({ map: woodTex.map, color: 0xffe0b8, roughness: 0.6 });
    const walnut = new THREE.MeshStandardMaterial({ map: woodTex.map, color: 0x8a5a3c, roughness: 0.45 });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x8c6c48, metalness: 0.85, roughness: 0.32 });
    const stone = new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.3 });
    const fabric = new THREE.MeshStandardMaterial({ color: 0x766c63, roughness: 1 });
    const blackWood = new THREE.MeshStandardMaterial({ color: 0x1d1b1a, roughness: 0.55 });
    const oak = new THREE.MeshStandardMaterial({ map: woodTex.map, color: 0xf3d2a8, roughness: 0.5 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xb8b1a7, roughness: 0.34 });
    const tealGlass = new THREE.MeshPhysicalMaterial({ color: 0x2f9c8f, roughness: 0.05, transparent: true, opacity: 0.6, emissive: new THREE.Color(0x2fa898), emissiveIntensity: 0.3 });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 0, 1);

    const inFloor = new THREE.Mesh(new THREE.PlaneGeometry(BW - 0.2, BD - 3.2), floorMat);
    inFloor.rotation.x = -Math.PI / 2; inFloor.position.set(0, floorY + 0.01, BZ + 1.6);
    inFloor.receiveShadow = true;
    bld.add(inFloor);

    // Spanten en gordingen als één instanced mesh van balken tussen twee punten
    const beamList = [];
    const beam = (a, b, w, h) => beamList.push([a, b, w, h]);
    const rU = (z) => roofUnder(z) - 0.12;
    for (let k = 0; k <= 10; k++) {
      const x = -BW / 2 + 0.8 + k * ((BW - 1.6) / 10);
      const zA = RZ0 + 1.2, zB = RZ1 - 1.2, yT = EAVE + 0.25;
      beam([x, yT, zA], [x, yT, zB], 0.2, 0.3); // trekbalk
      beam([x, yT, RCZ], [x, rU(RCZ), RCZ], 0.2, 0.2); // makelaar
      beam([x, yT, zA], [x, rU(RCZ), RCZ], 0.22, 0.32); // spantbenen
      beam([x, yT, zB], [x, rU(RCZ), RCZ], 0.22, 0.32);
      for (const s of [-1, 1]) { const z = RCZ + s * RD * 0.22; beam([x, yT + 0.1, RCZ + s * 0.1], [x, rU(z) - 0.15, z], 0.14, 0.18); }
    }
    for (const f of [-0.75, -0.45, 0, 0.45, 0.75]) { const z = RCZ + f * RD / 2; beam([-BW / 2, rU(z) - 0.28, z], [BW / 2, rU(z) - 0.28, z], 0.16, 0.22); }
    const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), honey, beamList.length);
    beamList.forEach(([a, b, w, h], k) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
      v.subVectors(B, A); const len = v.length();
      q.setFromUnitVectors(up, v.normalize());
      m.compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(w, h, len));
      beams.setMatrixAt(k, m);
    });
    bld.add(shadowAll(beams));

    // Lamellenwand achter de bar, tot in de kap; erboven en erachter dicht
    const wallZ = BZ - BD / 2 + 3.2, wallH = roofUnder(wallZ) - floorY;
    const lam = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 1, 0.07), honey, Math.floor(BW / 0.11));
    for (let k = 0; k < lam.count; k++) { m.compose(new THREE.Vector3(-BW / 2 + 0.05 + k * 0.11, floorY + wallH / 2, wallZ + 0.04), new THREE.Quaternion(), new THREE.Vector3(1, wallH, 1)); lam.setMatrixAt(k, m); }
    const lamBack = new THREE.Mesh(new THREE.PlaneGeometry(BW, wallH), blackWood);
    lamBack.position.set(0, floorY + wallH / 2, wallZ + 0.005);
    bld.add(lam, lamBack);
    const backZ = BZ - BD / 2, backH = roofUnder(backZ) - EAVE + 0.1;
    const backTop = new THREE.Mesh(new THREE.PlaneGeometry(BW, backH), cladding);
    backTop.position.set(0, EAVE + backH / 2 - 0.05, backZ - 0.01);
    bld.add(backTop);
    const frontH = roofUnder(frontZ) - EAVE + 0.1;
    const clere = new THREE.Mesh(new THREE.PlaneGeometry(BW, frontH), glass);
    clere.position.set(0, EAVE + frontH / 2 - 0.05, frontZ);
    bld.add(clere);

    // Bar zoals op de foto's: front van brede eiken planken, rechts een betongrijs stalen deel
    // met "THE COAST" in een zwart kader, zwart blad, lichtlijn onder een verzonken plint.
    const barZ = wallZ + 1.9;
    const oakPlanks = makeDeck();
    for (const t of [oakPlanks.map, oakPlanks.bump]) t.repeat.set(1.5, 0.25);
    const barOak = new THREE.MeshStandardMaterial({ map: oakPlanks.map, bumpMap: oakPlanks.bump, bumpScale: 1.5, color: 0xe6b88e, roughness: 0.55 });
    const barSteel = new THREE.MeshStandardMaterial({ color: 0x5f5b56, metalness: 0.4, roughness: 0.6 });
    const steelBright = new THREE.MeshStandardMaterial({ color: 0xc9ccce, metalness: 0.9, roughness: 0.28 });
    const glassClear = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
    const fabric2 = fabric.clone(); fabric2.side = THREE.DoubleSide;
    const barFront = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.98, 0.72), barOak));
    barFront.position.set(-5.8, floorY + 0.61, barZ);
    const barMetal = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.98, 0.76), barSteel));
    barMetal.position.set(-0.8, floorY + 0.61, barZ + 0.02);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(9.9, 0.12, 0.6), new THREE.MeshStandardMaterial({ color: 0xcfc8bd, roughness: 0.5 }));
    plinth.position.set(-4, floorY + 0.06, barZ - 0.06);
    const barTop = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.05, 0.86), stone));
    barTop.position.set(-4, floorY + 1.125, barZ - 0.02);
    const barLed = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.02, 0.02), lampMat);
    barLed.position.set(-4, floorY + 0.115, barZ + 0.33);
    const barSign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshStandardMaterial({ map: makeSign('#1b1a19'), transparent: true, roughness: 0.6 }));
    barSign.scale.setScalar(0.36); barSign.position.set(-0.4, floorY + 0.66, barZ + 0.405);
    bld.add(barFront, barMetal, plinth, barTop, barLed, barSign);

    // Achterbar: werkbank, schappen met flessen, de open keuken in het midden, groene tegels
    // met de koffiemachine, en een zwarte stalen kap met het logo aan kettingen erboven.
    const backPanel = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 2.4), new THREE.MeshStandardMaterial({ color: 0x34322f, roughness: 0.7 }));
    backPanel.position.set(-3.8, floorY + 1.2, wallZ + 0.1);
    const counter = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.92, 0.62), blackWood));
    counter.position.set(-3.8, floorY + 0.46, wallZ + 0.42);
    const pass = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.3), new THREE.MeshStandardMaterial({ color: 0x5d6367, metalness: 0.8, roughness: 0.35, emissive: new THREE.Color(0xffe6c4), emissiveIntensity: 0.04 }));
    pass.position.set(-5.0, floorY + 1.6, wallZ + 0.12);
    const tileTex = makeTiles();
    const tiles = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.5), new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.25 }));
    tiles.position.set(1.0, floorY + 1.7, wallZ + 0.12);
    const coffee = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 0.5), steelBright));
    coffee.position.set(1.0, floorY + 1.17, wallZ + 0.4);
    bld.add(backPanel, counter, pass, tiles, coffee);
    const shelfBays = [[-9.6, -6.6], [-3.4, -0.6]];
    const shelfYs = [1.25, 1.65, 2.05];
    const shelves = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 0.3), oak, shelfBays.length * shelfYs.length);
    const shelfLeds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.015, 0.02), lampMat, shelfBays.length * shelfYs.length);
    const bottleSpots = [];
    let si = 0, bs = 5;
    const brnd = () => ((bs = (bs * 16807) % 2147483647) / 2147483647);
    for (const [x0, x1] of shelfBays) for (const y of shelfYs) {
      m.compose(new THREE.Vector3((x0 + x1) / 2, floorY + y, wallZ + 0.26), new THREE.Quaternion(), new THREE.Vector3(x1 - x0, 1, 1));
      shelves.setMatrixAt(si, m);
      m.compose(new THREE.Vector3((x0 + x1) / 2, floorY + y - 0.03, wallZ + 0.38), new THREE.Quaternion(), new THREE.Vector3(x1 - x0, 1, 1));
      shelfLeds.setMatrixAt(si++, m);
      for (let x = x0 + 0.08; x < x1 - 0.05; x += 0.085 + brnd() * 0.03) if (brnd() > 0.12) bottleSpots.push([x, floorY + y + 0.02, wallZ + 0.24]);
    }
    for (let x = -9.4; x < 1.6; x += 0.11 + brnd() * 0.05) if (brnd() > 0.45 && (x < -6.6 || x > -3.4)) bottleSpots.push([x, floorY + 0.92, wallZ + 0.3]);
    const bottleGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.22, 10); bottleGeo.translate(0, 0.11, 0);
    const neckGeo = new THREE.CylinderGeometry(0.012, 0.03, 0.1, 8); neckGeo.translate(0, 0.27, 0);
    const bottleMat = new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1 });
    const bottles = new THREE.InstancedMesh(bottleGeo, bottleMat, bottleSpots.length);
    const necks = new THREE.InstancedMesh(neckGeo, bottleMat, bottleSpots.length);
    const bcols = [0x5a1016, 0x2f4a22, 0x7a4a14, 0xd8e0d6, 0x5a1016, 0x8c1a22];
    bottleSpots.forEach(([x, y, z], k) => {
      m.makeTranslation(x, y, z); bottles.setMatrixAt(k, m); necks.setMatrixAt(k, m);
      const c = new THREE.Color(bcols[k % bcols.length]); bottles.setColorAt(k, c); necks.setColorAt(k, c);
    });
    bld.add(shelves, shelfLeds, bottles, necks);

    // Stalen kap met het logo, aan kettingen; eronder rekken met hangende wijnglazen
    const hood = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.62, 0.7), blackWood));
    hood.position.set(-5.2, floorY + 2.85, wallZ + 0.95);
    const hoodSign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshStandardMaterial({ map: makeSign('#e9dcc4', true), transparent: true, emissive: new THREE.Color(0xfff0d8), emissiveIntensity: 0.35, emissiveMap: makeSign('#e9dcc4', true) }));
    hoodSign.scale.setScalar(0.4); hoodSign.position.set(-8.2, floorY + 2.85, wallZ + 1.305);
    bld.add(hood, hoodSign);
    const chains = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 4), blackWood, 4);
    [-9.6, -6.4, -3.6, -0.8].forEach((x, k) => {
      const top = EAVE + 0.25, bot = floorY + 3.16, len = top - bot;
      m.compose(new THREE.Vector3(x, bot + len / 2, wallZ + 0.95), new THREE.Quaternion(), new THREE.Vector3(1, len, 1)); chains.setMatrixAt(k, m);
    });
    bld.add(chains);
    const glassGeo = new THREE.LatheGeometry([new THREE.Vector2(0.004, 0), new THREE.Vector2(0.004, 0.08), new THREE.Vector2(0.04, 0.1), new THREE.Vector2(0.045, 0.15), new THREE.Vector2(0.035, 0.2)], 10);
    glassGeo.rotateX(Math.PI); // ondersteboven in het rek
    const glassList = [];
    for (let x = -9.7; x < -0.8; x += 0.13) for (const dz of [0.8, 1.1]) glassList.push([x, floorY + 2.53, wallZ + dz]);
    const glasses = new THREE.InstancedMesh(glassGeo, glassClear, glassList.length);
    glassList.forEach(([x, y, z], k) => { m.makeTranslation(x, y, z); glasses.setMatrixAt(k, m); });
    bld.add(glasses);

    // Op de bar: hoge groenblauwe glazen flessen, windlichtjes en een grote ronde pot met takken
    const tealBottles = new THREE.InstancedMesh(new THREE.LatheGeometry([new THREE.Vector2(0.001, 0), new THREE.Vector2(0.09, 0.02), new THREE.Vector2(0.1, 0.22), new THREE.Vector2(0.04, 0.4), new THREE.Vector2(0.03, 0.62)], 16), tealGlass, 3);
    [[-2.95, 0.05], [-2.7, -0.12], [-2.45, 0.08]].forEach(([x, dz], k) => { m.compose(new THREE.Vector3(x, floorY + 1.15, barZ + dz), new THREE.Quaternion(), new THREE.Vector3(1, k === 1 ? 1.25 : 1, 1)); tealBottles.setMatrixAt(k, m); });
    const pot = shadowAll(new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 16), new THREE.MeshStandardMaterial({ color: 0x3f4a3c, roughness: 0.6 })));
    pot.scale.set(1, 0.8, 1); pot.position.set(-8.6, floorY + 1.45, barZ - 0.05);
    bld.add(tealBottles, pot);
    bld.add(makeTufts([[-8.6, floorY + 1.7, barZ - 0.05]], 90, 0.7, grassMat, 0.5, { tilt: 2.4, width: 0.06, colors: [0x6e8668, 0x55704f, 0x93a58c] }));

    // Tafels: eiken met zwarte poten en taupe kuipstoelen; hoge tafels met krukken bij de bar
    const tables = [], seats = [], high = [];
    const addTable = (x, z, w, d, n) => {
      tables.push([x, z, w, d]);
      for (const s of [-1, 1]) for (let i = 0; i < n; i++) seats.push([x - w / 2 + (i + 0.5) * (w / n), z + s * (d / 2 + 0.28), s]);
    };
    for (let x = -10.8; x <= 11; x += 3.1) if (Math.abs(x - DOOR_X) > 1.2) addTable(x, frontZ - 1.15, 1.4, 0.8, 2); // vrije loop achter de deur
    addTable(-4.6, barZ + 1.45, 1.4, 0.8, 2);
    for (const x of [-11.2, -8.6]) high.push([x, barZ + 1.5]);
    const longX = 5.6, longW = 9.5;
    addTable(longX, barZ + 1.45, longW, 1.0, 10);
    const tGeo = new THREE.BoxGeometry(1, 0.05, 1);
    const tops = new THREE.InstancedMesh(tGeo, oak, tables.length + high.length);
    const tLegs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 1, 0.05), blackWood, (tables.length + high.length) * 4);
    [...tables.map((t) => [...t, 0.75]), ...high.map(([x, z]) => [x, z, 1.6, 0.7, 1.05])].forEach(([x, z, w, d, h], k) => {
      m.compose(new THREE.Vector3(x, floorY + h, z), new THREE.Quaternion(), new THREE.Vector3(w, 1, d));
      tops.setMatrixAt(k, m);
      let i = 0;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) { m.compose(new THREE.Vector3(x + sx * (w / 2 - 0.1), floorY + h / 2, z + sz * (d / 2 - 0.1)), new THREE.Quaternion(), new THREE.Vector3(1, h, 1)); tLegs.setMatrixAt(k * 4 + i++, m); }
    });
    // de lange tafel is zwart
    for (let k = 0; k < tops.count; k++) tops.setColorAt(k, k === tables.length - 1 ? new THREE.Color(0.06, 0.055, 0.05) : new THREE.Color(1, 1, 1));
    const stools = [];
    for (const [x, z] of high) for (const s of [-1, 1]) for (const dx of [-0.5, 0.5]) stools.push([x + dx, z + s * 0.62, s]);
    // Kuipstoel: zitting, een gebogen schaal als rug en armleuning, vier dunne zwarte poten
    const shellGeo = new THREE.CylinderGeometry(0.27, 0.25, 0.4, 20, 1, true, -Math.PI * 0.62, Math.PI * 1.24);
    const chairsAll = [...seats.map(([x, z, s]) => [x, z, s, 0]), ...stools.map(([x, z, s]) => [x, z, s, 0.32])];
    const seatM = new THREE.InstancedMesh(roundedBox(0.48, 0.12, 0.46, 0.05), fabric, chairsAll.length);
    const shellM = new THREE.InstancedMesh(shellGeo, fabric2, chairsAll.length);
    const legM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 5), blackWood, chairsAll.length * 4);
    chairsAll.forEach(([x, z, s, lift], k) => {
      const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s > 0 ? 0 : Math.PI);
      m.compose(new THREE.Vector3(x, floorY + 0.47 + lift, z), rot, new THREE.Vector3(1, 1, 1)); seatM.setMatrixAt(k, m);
      m.compose(new THREE.Vector3(x, floorY + 0.72 + lift, z), rot, new THREE.Vector3(1, 1, 1)); shellM.setMatrixAt(k, m);
      let i = 0;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const h = 0.42 + lift;
        m.compose(new THREE.Vector3(x + sx * 0.17, floorY + h / 2, z + sz * 0.16), new THREE.Quaternion().setFromEuler(new THREE.Euler(sz * 0.06, 0, -sx * 0.06)), new THREE.Vector3(1, h, 1));
        legM.setMatrixAt(k * 4 + i++, m);
      }
    });
    for (const o of [tops, tLegs, seatM, shellM, legM]) bld.add(shadowAll(o));
    const vases = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.12, 0.55, 14), tealGlass, 4);
    for (let k = 0; k < 4; k++) { m.makeTranslation(longX - 3 + k * 2, floorY + 1.05, barZ + 1.45); vases.setMatrixAt(k, m); }
    bld.add(vases);
    // Windlichtjes op elke tafel
    const allTops = [...tables.map(([x, z]) => [x, z, 0.775]), ...high.map(([x, z]) => [x, z, 1.075])];
    const holders = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.04, 0.09, 12), tealGlass, allTops.length);
    const flames = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 8, 6), bulbMat, allTops.length);
    allTops.forEach(([x, z, y], k) => {
      m.makeTranslation(x + 0.15, floorY + y + 0.045, z); holders.setMatrixAt(k, m);
      m.makeTranslation(x + 0.15, floorY + y + 0.05, z); flames.setMatrixAt(k, m);
    });
    bld.add(holders, flames);

    // Planten: olijfbomen in zwarte potten, monstera's op hoge donkere zuilen bij de ramen
    const trees = [[-12.2, frontZ - 0.6], [12.2, frontZ - 0.6], [11.6, barZ + 1]];
    const pots = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.32, 0.7, 16), blackWood, trees.length);
    const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.08, 1.6, 7), walnut, trees.length);
    trees.forEach(([x, z], k) => {
      m.makeTranslation(x, floorY + 0.35, z); pots.setMatrixAt(k, m);
      m.makeTranslation(x, floorY + 1.4, z); stems.setMatrixAt(k, m);
    });
    bld.add(shadowAll(pots), shadowAll(stems));
    bld.add(makeTufts(trees.map(([x, z]) => [x, floorY + 1.7, z]), 160, 0.45, grassMat, 1.1, { tilt: 3.2, width: 0.08, colors: [0x7d8a5f, 0x5f6e47, 0x98a07a] }));
    const zuilen = [[-6.15, frontZ - 0.32], [6.25, frontZ - 0.32]];
    const zuil = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 1.15, 0.42), new THREE.MeshStandardMaterial({ color: 0x1f2633, roughness: 0.5 }), zuilen.length);
    zuilen.forEach(([x, z], k) => { m.makeTranslation(x, floorY + 0.575, z); zuil.setMatrixAt(k, m); });
    bld.add(shadowAll(zuil));
    bld.add(makeTufts(zuilen.map(([x, z]) => [x, floorY + 1.15, z]), 22, 0.75, grassMat, 0.2, { tilt: 2.2, width: 0.42, colors: [0x2f5a2a, 0x24481f, 0x3f6e34] }));

    // Plafond: zwarte stroomrails met spots, een spiraalbuis voor de ventilatie,
    // lichtsnoer langs de ramen en houten kruisschoren in een paar glasvakken
    const railZs = [barZ + 0.6, frontZ - 1.3];
    const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(BW - 1, 0.04, 0.05), blackWood, railZs.length);
    railZs.forEach((z, k) => { m.makeTranslation(0, EAVE + 0.06, z); rails.setMatrixAt(k, m); });
    const spotList = [];
    for (const z of railZs) for (let x = -12; x <= 12; x += 1.7) spotList.push([x, z]);
    const spotGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.16, 12); spotGeo.rotateX(0.5);
    const spots = new THREE.InstancedMesh(spotGeo, blackWood, spotList.length);
    spotList.forEach(([x, z], k) => { m.makeTranslation(x, EAVE - 0.06, z); spots.setMatrixAt(k, m); });
    const duct = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, BW - 0.4, 20), steelBright);
    duct.rotation.z = Math.PI / 2; duct.position.set(0, rU(RCZ - 2.2) - 0.45, RCZ - 2.2);
    bld.add(rails, spots, duct);
    const fairy = [];
    for (let x = -BW / 2 + 0.1; x < BW / 2; x += 0.16) {
      const f = ((x + BW / 2) % 1.625) / 1.625;
      fairy.push([x, EAVE - 0.12 - Math.sin(f * Math.PI) * 0.14, frontZ - 0.12]);
    }
    const fairyM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.014, 6, 4), bulbMat, fairy.length);
    fairy.forEach(([x, y, z], k) => { m.makeTranslation(x, y, z); fairyM.setMatrixAt(k, m); });
    bld.add(fairyM);
    const xBays = [1, 4, 11, 14];
    const xb = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.12, 1), darkWood, xBays.length * 2);
    xBays.forEach((b, k) => {
      const x0 = -BW / 2 + b * 1.625, x1 = x0 + 1.625;
      for (const s of [0, 1]) {
        const A = new THREE.Vector3(s ? x1 : x0, floorY + 0.1, frontZ - 0.05), B = new THREE.Vector3(s ? x0 : x1, floorY + BH - 0.1, frontZ - 0.05);
        v.subVectors(B, A); const len = v.length();
        q.setFromUnitVectors(up, v.normalize());
        m.compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, len));
        xb.setMatrixAt(k * 2 + s, m);
      }
    });
    bld.add(shadowAll(xb));

    // Sputniklampen: bol met een stralenkrans die bij schemer gaat gloeien
    const starTex = makeStarburst();
    const pend = [];
    for (let x = -9.6; x <= 10; x += 3.9) if (Math.abs(x - DOOR_X) > 1) pend.push([x, frontZ - 1.15, 2.35]);
    for (let x = -8; x <= 0; x += 2.6) pend.push([x, barZ, 2.55]);
    for (let x = 2; x <= 9; x += 3.4) pend.push([x, barZ + 1.45, 2.4]);
    const pBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 10, 8), bulbMat, pend.length);
    const pCords = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 4), steel, pend.length);
    pend.forEach(([x, z, y], k) => {
      m.makeTranslation(x, floorY + y, z); pBulbs.setMatrixAt(k, m);
      const top = EAVE + 0.25, len = top - (floorY + y);
      m.compose(new THREE.Vector3(x, floorY + y + len / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, len, 1)); pCords.setMatrixAt(k, m);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, color: new THREE.Color(0xffc48a).multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      spr.position.set(x, floorY + y, z); spr.scale.setScalar(0.75);
      bld.add(spr); glowSprites.push(spr);
    });
    bld.add(pBulbs, pCords);

    // Glasgevels met donkere houten stijlen en een dichte borstwering onderaan
    const dL = DOOR_X - DOOR_W / 2, dR = DOOR_X + DOOR_W / 2;
    for (const [x0, x1, y0, y1] of [[-BW / 2, dL, 0, BH], [dR, BW / 2, 0, BH], [dL, dR, DOOR_H, BH]]) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), glass);
      pane.position.set((x0 + x1) / 2, floorY + (y0 + y1) / 2, frontZ);
      bld.add(pane);
    }
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.PlaneGeometry(BD - 3.2, BH), glass);
      side.rotation.y = Math.PI / 2;
      side.position.set(s * BW / 2, floorY + BH / 2, BZ + 1.6);
      bld.add(side);
    }
    const mGeo = new THREE.BoxGeometry(0.12, BH, 0.14);
    const posts = [];
    for (let x = -BW / 2; x <= BW / 2 + 0.01; x += 1.625) if (Math.abs(x - DOOR_X) > 0.5) posts.push([x, frontZ]);
    for (const s of [-1, 1]) for (let z = BZ - BD / 2 + 3.2; z < frontZ; z += 1.7) posts.push([s * BW / 2, z]);
    const mull = new THREE.InstancedMesh(mGeo, darkWood, posts.length);
    posts.forEach(([x, z], k) => { m.makeTranslation(x, floorY + BH / 2, z); mull.setMatrixAt(k, m); });
    bld.add(shadowAll(mull));
    for (const y of [0.06, 1.1, BH - 0.08]) {
      // de lage regels lopen niet door de deuropening
      const parts = y > 2 ? [[-BW / 2 - 0.06, BW / 2 + 0.06]] : [[-BW / 2 - 0.06, dL], [dR, BW / 2 + 0.06]];
      for (const [x0, x1] of parts) {
        const rail = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y === 1.1 ? 0.06 : 0.14, 0.16), darkWood));
        rail.position.set((x0 + x1) / 2, floorY + y, frontZ);
        bld.add(rail);
      }
    }
    // Deurkozijn, twee glazen deurvleugels die naar binnen opendraaien, wandlampjes ernaast
    for (const x of [dL - 0.06, dR + 0.06]) {
      const jamb = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(0.14, BH, 0.2), darkWood));
      jamb.position.set(x, floorY + BH / 2, frontZ);
      bld.add(jamb);
      const wl = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.1), lampMat);
      wl.position.set(x + Math.sign(x - DOOR_X) * 0.22, floorY + 2.15, frontZ + 0.1);
      bld.add(wl);
    }
    const head = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 0.26, 0.14, 0.2), darkWood));
    head.position.set(DOOR_X, floorY + DOOR_H + 0.05, frontZ);
    bld.add(head);
    for (const side of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(DOOR_X + side * DOOR_W / 2, floorY, frontZ);
      const lw = DOOR_W / 2 - 0.02, dirX = -side;
      const leafGlass = new THREE.Mesh(new THREE.PlaneGeometry(lw - 0.12, DOOR_H - 0.16), glass);
      leafGlass.position.set(dirX * lw / 2, DOOR_H / 2, 0);
      hinge.add(leafGlass);
      for (const [w, h, x, y] of [[0.07, DOOR_H, 0.035, DOOR_H / 2], [0.07, DOOR_H, lw - 0.035, DOOR_H / 2], [lw, 0.08, lw / 2, 0.04], [lw, 0.08, lw / 2, DOOR_H - 0.04]]) {
        const f = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), darkWood));
        f.position.set(dirX * x, y, 0);
        hinge.add(f);
      }
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.1, 0.03), bronze);
      handle.position.set(dirX * (lw - 0.15), 1.1, 0.07);
      hinge.add(handle);
      hinge.userData.side = side;
      bld.add(hinge);
      doorLeaves.push(hinge);
    }

    // Zadeldak: twee hellingen, nok over de lengte, staande naden van nok naar goot
    const a = Math.atan2(RH, RD / 2);
    const slopeW = (RD / 2) / Math.cos(a) + 0.2;
    const seams = makeSeamNormal();
    seams.repeat.set(RL / 0.5, 1);
    const roofMetal = new THREE.MeshStandardMaterial({ color: 0x62676d, metalness: 0.6, roughness: 0.38, normalMap: seams, normalScale: new THREE.Vector2(1.4, 1.4) });
    const plainMetal = new THREE.MeshStandardMaterial({ color: 0x62676d, metalness: 0.6, roughness: 0.42 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xb4b1ab, metalness: 0.45, roughness: 0.5 });
    for (const s of [1, -1]) {
      const slab = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(RL, 0.2, slopeW), [trim, trim, roofMetal, ceilingMat, trim, trim]));
      slab.position.set(0, EAVE + RH / 2, RCZ + s * RD / 4);
      slab.rotation.x = s * a;
      bld.add(slab);
      // Boeiboorden langs de topgevels
      for (const sx of [-1, 1]) {
        const barge = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, slopeW), trim));
        barge.position.set(sx * (RL / 2 + 0.03), EAVE + RH / 2 - 0.08, RCZ + s * RD / 4);
        barge.rotation.x = s * a;
        bld.add(barge);
      }
    }
    const ridge = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(RL + 0.1, 0.16, 0.55), trim));
    ridge.position.set(0, EAVE + RH + 0.08, RCZ);
    bld.add(ridge);

    // Topgevels (donker hout) met een lichte trekbalk, en een laag afdakje eronder
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-RD / 2 + 0.25, 0); gableShape.lineTo(RD / 2 - 0.25, 0); gableShape.lineTo(0, RH - 0.12); gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);
    const gableMat = new THREE.MeshStandardMaterial({ ...withRepeat(T_clad, 0.3, 0.3), color: 0x6b5b4f, roughness: 1, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const gable = shadowAll(new THREE.Mesh(gableGeo, gableMat));
      gable.rotation.y = Math.PI / 2;
      gable.position.set(s * BW / 2, EAVE, RCZ);
      bld.add(gable);
      const tie = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, RD - 0.3), trim));
      tie.position.set(s * BW / 2, EAVE - 0.1, RCZ);
      bld.add(tie);
      const skirt = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.16, RD - 0.4), [trim, trim, plainMetal, lightWood, trim, trim]));
      skirt.position.set(s * (BW / 2 + 1.4), EAVE - 0.42, RCZ);
      skirt.rotation.z = -s * 0.16;
      bld.add(skirt);
    }

    // Staanders en balk langs de veranda en de afdakjes
    const colPts = [];
    for (let x = -BW / 2; x <= BW / 2 + 0.01; x += BW / 8) colPts.push([x, RZ1 - 0.45, EAVE - 0.3]);
    for (const s of [-1, 1]) for (const z of [RZ0 + 0.5, RCZ, RZ1 - 0.45]) colPts.push([s * (BW / 2 + 2.6), z, EAVE - 0.72]);
    const cols = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 1, 0.16), darkWood, colPts.length);
    colPts.forEach(([x, z, top], k) => {
      m.compose(new THREE.Vector3(x, (floorY + top) / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, top - floorY, 1));
      cols.setMatrixAt(k, m);
    });
    bld.add(shadowAll(cols));
    const eaveBeam = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(BW + 0.4, 0.34, 0.22), darkWood));
    eaveBeam.position.set(0, EAVE - 0.17, RZ1 - 0.45);
    bld.add(eaveBeam);

    // Downlights onder de veranda
    const downs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 12), bulbMat, 10);
    const dz = RZ1 - 1.8;
    for (let k = 0; k < 10; k++) { m.makeTranslation(-BW / 2 + 1.3 + k * ((BW - 2.6) / 9), roofUnder(dz) - 0.04, dz); downs.setMatrixAt(k, m); }
    bld.add(downs);

    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshStandardMaterial({ map: makeSign(), transparent: true, roughness: 0.6 }));
    sign.position.set(0, EAVE - 0.17, RZ1 - 0.45 + 0.115);
    sign.scale.setScalar(0.28);
    bld.add(sign);
  }

  // Reling: lichte houten spijlen tussen palen, leuning erop, lampjes op de palen
  const STAIR_X = 8.5, STAIR_Z = -4.1; // zeetrap op de lange kant, duintrap op de korte kant
  {
    const spans = [
      [-DW / 2, DD / 2, STAIR_X - 1.7, DD / 2], [STAIR_X + 1.7, DD / 2, DW / 2, DD / 2],
      [-DW / 2, -DD / 2, DW / 2, -DD / 2], [-DW / 2, -DD / 2, -DW / 2, DD / 2],
      [DW / 2, -DD / 2, DW / 2, STAIR_Z - 1.7], [DW / 2, STAIR_Z + 1.7, DW / 2, DD / 2],
    ];
    const slats = [], posts = [];
    for (const [x0, z0, x1, z1] of spans) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.round(len / 0.2);
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
        if (i % 9 === 0 || i === n) posts.push([x, z]); else slats.push([x, z]);
      }
    }
    const m = new THREE.Matrix4();
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), wood, slats.length);
    slats.forEach(([x, z], k) => { m.makeTranslation(x, DECK_Y + 0.55, z); sl.setMatrixAt(k, m); });
    const ps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.15, 0.14), wood, posts.length);
    const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.14, 0.1), lampMat, posts.length);
    posts.forEach(([x, z], k) => {
      m.makeTranslation(x, DECK_Y + 0.58, z); ps.setMatrixAt(k, m);
      m.makeTranslation(x, DECK_Y + 1.23, z); lamps.setMatrixAt(k, m);
    });
    pav.add(shadowAll(sl), shadowAll(ps), lamps);
    for (const [x0, z0, x1, z1] of spans) {
      const len = Math.hypot(x1 - x0, z1 - z0), r = Math.atan2(-(z1 - z0), x1 - x0);
      for (const [y, h] of [[1.1, 0.07], [0.12, 0.06]]) {
        const rail = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(len, h, y > 1 ? 0.16 : 0.08), wood));
        rail.position.set((x0 + x1) / 2, DECK_Y + y, (z0 + z1) / 2); rail.rotation.y = r;
        pav.add(rail);
      }
    }
  }

  // Brede trappen: een aan zeezijde en een aan de duinkant, waar het strandpad op uitkomt
  // Trap in een eigen groep: lokaal loopt hij af richting +z, de groep draait hem op zijn plek
  const stair = (px, pz, rotY) => {
    const n = 15, run = 0.36, W = 3.0;
    const g = new THREE.Group();
    g.position.set(px, 0, pz); g.rotation.y = rotY;
    const c = Math.cos(rotY), sn = Math.sin(rotY);
    const endGround = groundY(px + n * run * sn, PZ + pz + n * run * c);
    const rise = (DECK_Y - endGround) / n;
    const steps = new THREE.InstancedMesh(new THREE.BoxGeometry(W, 0.07, run + 0.04), deckWood, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) { m.makeTranslation(0, DECK_Y - rise * (i + 1), i * run + run / 2); steps.setMatrixAt(i, m); }
    g.add(shadowAll(steps));
    const len = Math.hypot(n * run, DECK_Y - endGround);
    const ang = Math.atan2(DECK_Y - endGround, n * run);
    for (const s of [-1, 1]) {
      const str = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.34, len), wood));
      str.position.set(s * (W / 2 + 0.05), (DECK_Y + endGround) / 2 - 0.12, n * run / 2);
      str.rotation.x = ang;
      const hand = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, len), wood));
      hand.position.copy(str.position); hand.position.y += 1.0; hand.rotation.x = ang;
      g.add(str, hand);
      const bal = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 1.0, 0.08), wood, 5);
      for (let k = 0; k < 5; k++) {
        const t = k / 4;
        m.makeTranslation(s * (W / 2 + 0.05), DECK_Y - (DECK_Y - endGround) * t + 0.45, n * run * t);
        bal.setMatrixAt(k, m);
      }
      g.add(shadowAll(bal));
    }
    pav.add(g);
  };
  stair(STAIR_X, DD / 2 + 0.15, 0);
  stair(DW / 2 + 0.15, STAIR_Z, Math.PI / 2);

  // Loopschotten: houten latten dwars over het pad, van de duinen tot aan de trap
  {
    const len = PATH.getLength(), n = Math.floor(len / 0.34);
    const planks = new THREE.InstancedMesh(new THREE.BoxGeometry(1.7, 0.05, 0.24), wood, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), tng = new THREE.Vector3(), pt = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      PATH.getPointAt(u, pt); PATH.getTangentAt(u, tng);
      const y = groundY(pt.x, pt.z);
      const slope = Math.atan2(groundY(pt.x + tng.x * 0.3, pt.z + tng.z * 0.3) - y, 0.3);
      q.setFromEuler(e.set(-slope, Math.atan2(tng.x, tng.z), Math.sin(i * 2.7) * 0.03, 'YXZ'));
      m.compose(new THREE.Vector3(pt.x + Math.sin(i * 1.3) * 0.05, y + 0.06, pt.z), q, new THREE.Vector3(1, 1, 1));
      planks.setMatrixAt(i, m);
    }
    scene.add(shadowAll(planks));
  }

  // Terras: loungebanken op de veranda, aan de voorkant en op het open dek
  {
    const m = new THREE.Matrix4();
    const spots = [];
    for (let x = -13; x <= 9.5; x += 5.6) spots.push([x + BX + 2.5, (frontZ + RZ1) / 2 + 0.1], [x + BX + 2.5, DD / 2 - 1.55]);
    for (const z of [-6.6, -1.6, 3.4]) spots.push([16.6, z]);
    const seat = new THREE.InstancedMesh(roundedBox(2.5, 0.42, 0.9, 0.08), wicker, spots.length * 2);
    const backs = new THREE.InstancedMesh(roundedBox(2.5, 0.5, 0.2, 0.06), wicker, spots.length * 2);
    const cush = new THREE.InstancedMesh(roundedBox(2.3, 0.14, 0.7, 0.06), cushion, spots.length * 2);
    const tbl = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 0.06, 0.7), lightWood, spots.length);
    const tl = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.36, 0.6), steel, spots.length);
    spots.forEach(([x, z], k) => {
      for (const s of [0, 1]) {
        const dir = s ? 1 : -1, zz = z + dir * 1.05;
        m.makeTranslation(x, DECK_Y + 0.21, zz); seat.setMatrixAt(k * 2 + s, m);
        m.makeTranslation(x, DECK_Y + 0.67, zz + dir * 0.35); backs.setMatrixAt(k * 2 + s, m);
        m.makeTranslation(x, DECK_Y + 0.49, zz - dir * 0.05); cush.setMatrixAt(k * 2 + s, m);
      }
      m.makeTranslation(x, DECK_Y + 0.42, z); tbl.setMatrixAt(k, m);
      m.makeTranslation(x, DECK_Y + 0.2, z); tl.setMatrixAt(k, m);
    });
    for (const o of [seat, backs, cush, tbl, tl]) pav.add(shadowAll(o));

    // Houten bakken met palmen (zoals op de beelden langs de reling)
    const pp = [[19, 8.5], [19, -8.5], [12.6, 8.5], [12.6, -8.5], [19, 1.2], [-19.1, 8.5], [-19.1, -8.5], [-19.1, -4.6], [STAIR_X - 2.4, 8.5], [STAIR_X + 2.4, 8.5]];
    const box = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.7, 1.0), darkWood, pp.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.1, 1.3, 8), darkWood, pp.length);
    const crowns = [];
    pp.forEach(([x, z], k) => {
      m.makeTranslation(x, DECK_Y + 0.35, z); box.setMatrixAt(k, m);
      m.makeTranslation(x, DECK_Y + 1.3, z); trunk.setMatrixAt(k, m);
      crowns.push([x, DECK_Y + 1.95, z]);
    });
    pav.add(shadowAll(box), shadowAll(trunk));
    pav.add(makeTufts(crowns, 34, 1.0, grassMat, 0.12, { tilt: 2.6, width: 0.09, colors: [0x5f7040, 0x46562f, 0x7d8a4e] }));
    pav.add(makeTufts(pp.map(([x, z]) => [x, DECK_Y + 0.72, z]), 18, 0.6, grassMat, 0.7, { colors: [0x6f7c48, 0x55633a, 0x9aa36a] }));
  }

  // Strandhuisje van de buren, verderop aan de duinvoet
  {
    const hut = new THREE.Group();
    const hx = -64, hz = -19, hy = groundY(hx, hz) + 1.1;
    const body = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(11, 2.8, 6), cladding));
    body.position.set(hx, hy + 1.4, hz);
    const top = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.25, 7.2), roofMat));
    top.position.set(hx, hy + 2.95, hz); top.rotation.x = 0.04;
    const base = shadowAll(new THREE.Mesh(new THREE.BoxGeometry(13, 0.3, 8), deckWood));
    base.position.set(hx, hy - 0.15, hz + 0.6);
    const legs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.15, 3, 8), wood, 8);
    const m = new THREE.Matrix4(); let k = 0;
    for (const dx of [-6, -2, 2, 6]) for (const dz of [-3.2, 4.2]) { m.makeTranslation(hx + dx, hy - 1.6, hz + dz); legs.setMatrixAt(k++, m); }
    hut.add(body, top, base, shadowAll(legs));
    scene.add(hut);
  }

  // Helmgras op de duinen, strandpalen in zee
  {
    const spots = [];
    const count = small ? 1400 : 5200;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    while (spots.length < count) {
      const x = (rnd() - 0.5) * 480, z = -21 - Math.pow(rnd(), 0.7) * 110;
      if (fbm(x * 0.05, z * 0.05) < 0.3) continue; // in plukken, niet als tapijt
      if (pathDist(x, z) < 2.6) continue; // het pad blijft vrij
      spots.push([x, groundY(x, z), z]);
    }
    scene.add(makeTufts(spots, small ? 9 : 14, 1.2, grassMat, 0.7, { colors: [0x8d9460, 0x66743f, 0xc4b98a] }));

    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.18, 2.6, 10), wood, 26);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 26; i++) {
      const z = SHORE_Z - 12 + i * 2.0, x = 62 + Math.sin(i * 1.7) * 0.2;
      const g = Math.max(groundY(x, z), -1.8);
      m.compose(new THREE.Vector3(x, g + 0.5 - i * 0.02, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(i) * 0.03, 0, Math.cos(i * 2.3) * 0.04)), new THREE.Vector3(1, 1, 1));
      poles.setMatrixAt(i, m);
    }
    scene.add(shadowAll(poles));
  }

  // ---- Licht ----------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xcfe0ec, 0xa38b68, 0.5);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 4096, small ? 1024 : 4096);
  Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 28, bottom: -28, near: 1, far: 320 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  sun.target.position.set(0, DECK_Y, PZ);
  scene.add(sun, sun.target);
  const warmA = new THREE.PointLight(0xffa860, 0, 22, 2);
  const warmB = warmA.clone();
  warmA.position.set(BX - 6, DECK_Y + 2.4, PZ + BZ + 1.5);
  warmB.position.set(BX + 6, DECK_Y + 2.4, PZ + BZ + 1.5);
  const porch = new THREE.PointLight(0xffb070, 0, 18, 2);
  porch.position.set(BX, EAVE - 0.5, PZ + frontZ + 1.9);
  const warmC = new THREE.PointLight(0xffb070, 0, 16, 2);
  warmC.position.set(BX + 5.5, DECK_Y + 2.6, PZ - 1);
  const barLight = new THREE.PointLight(0xffa860, 0, 10, 2);
  barLight.position.set(BX - 4, DECK_Y + 2.3, PZ - 1.6);
  scene.add(warmA, warmB, warmC, barLight, porch);

  // Omgevingslicht uit de echte lucht, opnieuw gebakken als het licht flink verschuift
  const pmrem = new THREE.PMREMGenerator(renderer);
  // Licht en reflecties uit de echte HDRI's (gedraaid zoals de zichtbare lucht), overvloeiend
  const envScene = new THREE.Scene();
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { tA: { value: hdrDay }, tB: { value: hdrDusk }, uMix: { value: 0 }, rA: { value: skyMat.uniforms.rDay.value }, rB: { value: skyMat.uniforms.rDusk.value } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tA, tB; uniform float uMix; uniform mat3 rA, rB; varying vec3 vDir;
      vec2 eq(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5); }
      void main(){ vec3 d = normalize(vDir);
        vec3 c = mix(texture2D(tA, eq(rA * d)).rgb, texture2D(tB, eq(rB * d)).rgb, uMix);
        c = min(c, vec3(40.0));
        // onderste helft: warm zand in plaats van de lege onderkant van de HDRI
        float g = smoothstep(0.02, -0.12, d.y);
        c = mix(c, vec3(0.42, 0.36, 0.28) * (mix(texture2D(tA, vec2(0.5, 0.75)).rgb, texture2D(tB, vec2(0.5, 0.75)).rgb, uMix) * 0.6 + 0.1), g);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), envMat));
  let envTarget = null, envAt = -1;
  const bakeEnv = (t) => {
    if (Math.abs(t - envAt) < 0.06) return;
    envAt = t;
    envMat.uniforms.uMix.value = smoothstep(0.25, 0.9, t);
    const next = pmrem.fromScene(envScene, 0);
    if (envTarget) envTarget.dispose();
    envTarget = next;
    scene.environment = next.texture;
  };

  // ---- Nabewerking ------------------------------------------------------------
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: small ? 2 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  let gtao = null;
  if (!small) {
    gtao = new GTAOPass(scene, camera, 1, 1);
    gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12 });
    gtao.blendIntensity = 0.9;
    // De AO-pass tekent de scène opnieuw; de gloeiende lampsprites zouden daar als donkere vlakken in komen
    const gtaoRender = gtao.render.bind(gtao);
    gtao.render = (...args) => {
      for (const sp of glowSprites) sp.visible = false;
      gtaoRender(...args);
      for (const sp of glowSprites) sp.visible = true;
    };
    composer.addPass(gtao);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.25, 0.4, 2.2);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uWarm: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uWarm; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + uTime) * 43758.5453); }
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        // lichte S-curve, warme hooglichten en koele schaduwen
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c += vec3(0.025, 0.012, -0.02) * smoothstep(0.4, 1.0, l) * (1.0 + uWarm);
        c += vec3(-0.012, 0.0, 0.018) * smoothstep(0.45, 0.0, l);
        float v = smoothstep(1.15, 0.35, length(vUv - 0.5) * 1.35);
        c *= mix(0.78, 1.0, v);
        c += (h(vUv * 1000.0) - 0.5) * 0.028;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  composer.addPass(grade);

  // ---- Dagdeel: middag → zonsondergang ---------------------------------------
  const sunDay = new THREE.Color(0xfff4e2), sunDusk = new THREE.Color(0xff8a42);
  const waterDay = new THREE.Color(0x0f3a44), waterDusk = new THREE.Color(0x1d2530);
  function setLight(t) {
    const skyT = smoothstep(0.25, 0.9, t);
    const el = THREE.MathUtils.lerp(elDay, elDusk, skyT);
    const az = THREE.MathUtils.lerp(AZ_DAY, AZ_DUSK, skyT); // middagzon achter de camera, avondzon boven zee
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    skyMat.uniforms.uMix.value = skyT;
    skyMat.uniforms.uExposure.value = renderer.toneMappingExposure;
    scene.environmentIntensity = THREE.MathUtils.lerp(1.0, 0.42, skyT);
    water.material.uniforms.sunDirection.value.copy(sunDir);
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 160);
    sun.color.copy(sunDay).lerp(sunDusk, smoothstep(0.4, 1, t));
    sun.intensity = THREE.MathUtils.lerp(3.2, 1.6, t);
    water.material.uniforms.sunColor.value.copy(sun.color);
    water.material.uniforms.waterColor.value.copy(waterDay).lerp(waterDusk, t);
    hemi.intensity = THREE.MathUtils.lerp(0.55, 0.22, t);
    scene.fog.color.copy(fogDay).lerp(fogDusk, skyT);
    scene.fog.density = THREE.MathUtils.lerp(0.0007, 0.0009, t);
    foamMat.uniforms.uLight.value = THREE.MathUtils.lerp(1, 0.75, t);
    const glow = smoothstep(0.4, 1, t);
    bulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.3, 9, glow);
    lampMat.emissiveIntensity = THREE.MathUtils.lerp(0, 8, smoothstep(0.55, 1, t));
    ceilingMat.emissiveIntensity = THREE.MathUtils.lerp(0.02, 0.35, glow);
    warmA.intensity = warmB.intensity = THREE.MathUtils.lerp(0, 40, glow);
    porch.intensity = THREE.MathUtils.lerp(0, 25, glow);
    warmC.intensity = THREE.MathUtils.lerp(0, 30, glow);
    barLight.intensity = THREE.MathUtils.lerp(0, 14, glow);
    for (const sp of glowSprites) sp.material.opacity = glow;
    renderer.toneMappingExposure = THREE.MathUtils.lerp(0.9, 1.0, t);
    bloom.strength = THREE.MathUtils.lerp(0.15, 0.4, t);
    grade.uniforms.uWarm.value = t;
    bakeEnv(t);
  }

  // ---- Camera ---------------------------------------------------------------
  const target = new THREE.Vector3(0, DECK_Y + 1.2, PZ);
  const look = new THREE.Vector3();
  const right = new THREE.Vector3();
  const endPos = new THREE.Vector3(), endLook = new THREE.Vector3();
  const doorW = new THREE.Vector3(BX + DOOR_X, DECK_Y, PZ + frontZ); // deur in wereldcoördinaten
  const arcPt = (th, r, h) => new THREE.Vector3(target.x + Math.sin(th) * r, target.y + h, target.z + Math.cos(th) * r);
  const flyPts = [new THREE.Vector3(), arcPt(-1.9, 32, 4.2), arcPt(-0.95, 26, 3.2),
    new THREE.Vector3(doorW.x, DECK_Y + 2.3, doorW.z + 12), new THREE.Vector3(doorW.x, DECK_Y + 1.75, doorW.z + 4),
    new THREE.Vector3(doorW.x, DECK_Y + 1.7, doorW.z + 0.6), new THREE.Vector3(doorW.x, DECK_Y + 1.62, doorW.z - 0.5)];
  const fly = new THREE.CatmullRomCurve3(flyPts);
  const inLook = new THREE.Vector3(doorW.x - 0.8, DECK_Y + 1.45, PZ - 9);
  function orbit(p, pos, lk) {
    // Start aan de landkant (over het paviljoen naar zee), langs de zeekant, eindigt weer aan
    // de landkant recht tegen de ondergaande zon in: ruim 290 graden.
    const theta = THREE.MathUtils.lerp(2.5, -2.6, ease(p));
    const portrait = camera.aspect < 0.9;
    const r = (portrait ? 70 : THREE.MathUtils.lerp(48, 42, Math.sin(p * Math.PI))) * THREE.MathUtils.lerp(1, 0.8, smoothstep(0.7, 1, p));
    const h = THREE.MathUtils.lerp(6, 4.5, smoothstep(0.65, 1, p)) + 2.2 * Math.sin(p * Math.PI);
    pos.set(target.x + Math.sin(theta) * r, target.y + h, target.z + Math.cos(theta) * r);
    camera.position.copy(pos);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    lk.copy(target).addScaledVector(right, portrait ? 0 : -r * 0.16);
    if (portrait) lk.y -= 9;
    else lk.y += 1.5;
  }
  function setCamera(p) {
    const q = smoothstep(0.76, 1, p);
    orbit(Math.min(p / 0.76, 1), endPos, endLook);
    if (q > 0) {
      // Terug naar de zeekant, recht op de deur af; de deuren zwaaien open en we staan voor de bar
      flyPts[0].copy(endPos);
      fly.needsUpdate = true; // beginpunt verandert met de schermverhouding
      fly.getPointAt(ease(q), endPos);
      endLook.lerp(inLook, ease(smoothstep(0, 0.45, q)));
    }
    // Binnen is de ruimte maar een paar meter diep: de lens gaat wat wijder open
    const baseFov = camera.aspect < 0.9 ? 50 : 38;
    const fov = THREE.MathUtils.lerp(baseFov, baseFov + 22, smoothstep(0.7, 1, q));
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    const open = smoothstep(0.62, 0.82, q) * 1.45;
    for (const d of doorLeaves) d.rotation.y = -d.userData.side * open; // beide vleugels naar binnen
    camera.position.copy(endPos);
    camera.lookAt(endLook);
  }

  // ---- Lus -------------------------------------------------------------------
  let progress = 0, shown = 0, visible = true, raf = 0, last = performance.now(), time = 0;
  const readProgress = () => {
    const r = track.getBoundingClientRect();
    const span = Math.max(1, r.height - innerHeight);
    progress = THREE.MathUtils.clamp(-r.top / span, 0, 1);
  };
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.9 ? 50 : 38;
    camera.updateProjectionMatrix();
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (!reduced) time += dt;
    shown = reduced ? progress : shown + (progress - shown) * (1 - Math.exp(-dt * 4));
    clockU.value = time;
    water.material.uniforms.time.value = time * 0.6;
    foamMat.uniforms.uTime.value = time;
    grade.uniforms.uTime.value = reduced ? 0 : time % 10;
    setLight(smoothstep(0.12, 0.72, shown));
    renderer.toneMappingExposure *= 1 + 0.35 * smoothstep(0.9, 0.98, shown); // binnen iets lichter belichten
    setCamera(shown);
    composer.render(dt);
    if (visible && (!reduced || Math.abs(progress - shown) > 0.0005)) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  new ResizeObserver(() => { resize(); kick(); }).observe(canvas);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); }).observe(canvas);
  addEventListener('scroll', () => { readProgress(); kick(); }, { passive: true });
  readProgress(); resize(); shown = progress;
  frame(performance.now());
  requestAnimationFrame(() => document.documentElement.classList.add('scene-ready'));
}

// ---- Hulpjes -----------------------------------------------------------------
function desaturate(mat, amount, gain) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n{ float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l), ' + amount.toFixed(2) + ') * ' + gain.toFixed(2) + '; }');
  };
}
function makeStarburst() {
  const [c, g] = canvas2d(256, 256);
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,240,220,0.8)'); gr.addColorStop(0.3, 'rgba(255,200,150,0.12)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,235,210,0.55)'; g.lineWidth = 1.4;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2, r = 70 + (i % 3) * 22;
    g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function smoothstep(a, b, x) { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }
function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) { let s = 0, a = 0.5; for (let i = 0; i < 4; i++) { s += a * vnoise(x, y); x *= 2.02; y *= 2.02; a *= 0.5; } return s; }

function roundedBox(w, h, d, r) {
  // Eenvoudige afgeronde kist: box met afgeschuinde normalen via een kleine bevel.
  const shape = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  shape.moveTo(x + r, y); shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + d - r); shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  shape.lineTo(x + r, y + d); shape.quadraticCurveTo(x, y + d, x, y + d - r);
  shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(shape, { depth: h - r * 2, bevelEnabled: true, bevelThickness: r, bevelSize: r * 0.6, bevelSegments: 2, curveSegments: 3 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -h / 2 + r, 0);
  return g;
}

function makeTufts(spots, blades, height, material, spread, opt = {}) {
  const { tilt = 0.8, width = 0.05, colors = [0xb8ad7a, 0x8c9a5e, 0xd6c79c] } = opt;
  const blade = new THREE.PlaneGeometry(width, height, 1, 4);
  blade.translate(0, height / 2, 0);
  { // smaller naar de top
    const p = blade.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - p.getY(i) / height * 0.9));
  }
  const mesh = new THREE.InstancedMesh(blade, material, spots.length * blades);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const [base, green, dry] = colors.map((h) => new THREE.Color(h)), c = new THREE.Color();
  let i = 0, seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [x, y, z] of spots) for (let b = 0; b < blades; b++) {
    e.set((rnd() - 0.5) * tilt, rnd() * 6.28, (rnd() - 0.5) * tilt);
    q.setFromEuler(e);
    s.set(1, 0.55 + rnd() * 0.75, 1);
    p.set(x + (rnd() - 0.5) * spread, y - 0.05, z + (rnd() - 0.5) * spread);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    c.copy(base).lerp(rnd() < 0.5 ? green : dry, rnd() * 0.8);
    mesh.setColorAt(i, c);
    i++;
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ---- Procedurele texturen -------------------------------------------------------
function canvas2d(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, srgb, repeat) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(...repeat);
  return t;
}
// Houtnerf: lange gestreepte vezels met knoesten, als kleur- en bumptextuur.
function makeWood(hex, seed, vertical) {
  const W = 512, H = 512;
  const [c, g] = canvas2d(W, H);
  const [cb, gb] = canvas2d(W, H);
  const base = new THREE.Color(hex);
  g.fillStyle = hex; g.fillRect(0, 0, W, H);
  gb.fillStyle = '#808080'; gb.fillRect(0, 0, W, H);
  let s = seed * 999;
  const rnd = () => ((s = (s * 16807 + 7) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const y = rnd() * H, len = 80 + rnd() * 400, x = rnd() * W, th = 0.5 + rnd() * 2.2;
    const k = (rnd() - 0.5) * 0.22;
    const col = base.clone().offsetHSL(0, (rnd() - 0.5) * 0.06, k);
    g.strokeStyle = `#${col.getHexString()}`; g.globalAlpha = 0.5; g.lineWidth = th;
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * 6, x + len * 0.6, y + (rnd() - 0.5) * 6, x + len, y + (rnd() - 0.5) * 4); g.stroke();
    gb.strokeStyle = k > 0 ? '#9a9a9a' : '#5e5e5e'; gb.globalAlpha = 0.4; gb.lineWidth = th;
    gb.beginPath(); gb.moveTo(x, y); gb.lineTo(x + len, y); gb.stroke();
  }
  g.globalAlpha = 1; gb.globalAlpha = 1;
  for (let i = 0; i < 6; i++) {
    const x = rnd() * W, y = rnd() * H, r = 4 + rnd() * 7;
    g.fillStyle = `#${base.clone().offsetHSL(0, 0.05, -0.2).getHexString()}`;
    g.beginPath(); g.ellipse(x, y, r * 2.2, r, 0, 0, Math.PI * 2); g.fill();
  }
  const map = tex(c, true, vertical ? [1, 3] : [2, 2]);
  const bump = tex(cb, false, vertical ? [1, 3] : [2, 2]);
  if (vertical) { map.rotation = bump.rotation = Math.PI / 2; }
  return { map, bump };
}
function makeDeck() {
  const W = 1024, H = 1024, n = 16, ph = H / n;
  const [c, g] = canvas2d(W, H);
  const [cb, gb] = canvas2d(W, H);
  const grain = makeWood('#a5835e', 5).map.image;
  let s = 42;
  const rnd = () => ((s = (s * 16807 + 7) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    let x = -rnd() * 300;
    while (x < W) {
      const len = 260 + rnd() * 420;
      g.drawImage(grain, rnd() * 200, rnd() * 400, 300, ph * 0.9, x, i * ph, len, ph - 3);
      g.fillStyle = `rgba(${rnd() < 0.5 ? '255,240,220' : '40,25,12'},${rnd() * 0.12})`; g.fillRect(x, i * ph, len, ph - 3);
      gb.fillStyle = '#9a9a9a'; gb.fillRect(x, i * ph, len, ph - 3);
      g.fillStyle = '#2a1d12'; g.fillRect(x + len - 2, i * ph, 2, ph);
      gb.fillStyle = '#202020'; gb.fillRect(x + len - 2, i * ph, 2, ph);
      x += len;
    }
    g.fillStyle = '#20150c'; g.fillRect(0, i * ph + ph - 3, W, 3);
    gb.fillStyle = '#101010'; gb.fillRect(0, i * ph + ph - 3, W, 3);
  }
  return { map: tex(c, true, [5, 2.5]), bump: tex(cb, false, [5, 2.5]) };
}
function makeCladding() {
  const W = 512, H = 512;
  const [c, g] = canvas2d(W, H);
  const [cb, gb] = canvas2d(W, H);
  const grain = makeWood('#5e4838', 9, true).map.image;
  for (let x = 0; x < W; x += 16) {
    g.save(); g.translate(x, 0); g.rotate(0); g.drawImage(grain, Math.random() * 300, 0, 40, 512, 0, 0, 14, H); g.restore();
    g.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.15})`; g.fillRect(x, 0, 14, H);
    g.fillStyle = '#1b130d'; g.fillRect(x + 14, 0, 2, H);
    gb.fillStyle = '#a0a0a0'; gb.fillRect(x, 0, 14, H);
    gb.fillStyle = '#1a1a1a'; gb.fillRect(x + 14, 0, 2, H);
  }
  return { map: tex(c, true, [6, 1]), bump: tex(cb, false, [6, 1]) };
}
// Staande naden: smalle opstaande ribbels om de halve meter, als normaalmap.
function makeSeamNormal() {
  const N = 128;
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const d = Math.abs(x - 6);
    h[y * N + x] = (d < 3 ? 1 - d / 3 : 0) * 0.9 + (x > 20 && x < 108 ? Math.sin((x - 20) / 88 * Math.PI) * 0.04 : 0);
  }
  return heightToNormal(h, N, 4.0);
}
function makeWeave() {
  const [c, g] = canvas2d(128, 128);
  for (let y = 0; y < 128; y += 8) for (let x = 0; x < 128; x += 8) {
    const on = ((x + y) / 8) % 2 === 0;
    const gr = g.createLinearGradient(x, y, on ? x + 8 : x, on ? y : y + 8);
    gr.addColorStop(0, '#3a3a3a'); gr.addColorStop(0.5, '#d0d0d0'); gr.addColorStop(1, '#3a3a3a');
    g.fillStyle = gr; g.fillRect(x, y, 8, 8);
  }
  return tex(c, false, [6, 2]);
}
function makeShelves() {
  const [c, g] = canvas2d(512, 128);
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 128);
  for (let row = 0; row < 3; row++) {
    for (let x = 4; x < 508; x += 7 + Math.random() * 6) {
      const h = 14 + Math.random() * 14;
      g.fillStyle = `hsl(${20 + Math.random() * 30}, 60%, ${30 + Math.random() * 45}%)`;
      g.fillRect(x, row * 42 + 36 - h, 4, h);
    }
    g.fillStyle = '#ffcf9a'; g.fillRect(0, row * 42 + 37, 512, 2);
  }
  return tex(c, true);
}
function makeSign(col = '#efe9df', sub = false) {
  const [c, g] = canvas2d(1024, 256);
  g.strokeStyle = col; g.lineWidth = 9; g.strokeRect(12, 12, 1000, 232);
  g.fillStyle = col; g.font = '300 128px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('THE COAST', 512, sub ? 110 : 134);
  if (sub) { g.font = '300 34px "Helvetica Neue", Arial, sans-serif'; g.fillText('B E A C H   H O U S E', 512, 200); }
  const t = tex(c, true); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
// Groenblauwe cementtegels met een sierpatroon, zoals achter de koffiemachine.
function makeTiles() {
  const [c, g] = canvas2d(256, 256);
  g.fillStyle = '#2f5a57'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 64) for (let x = 0; x < 256; x += 64) {
    g.strokeStyle = 'rgba(150,200,195,0.55)'; g.lineWidth = 3;
    g.beginPath(); g.arc(x + 32, y, 32, 0, Math.PI); g.arc(x + 32, y + 64, 32, Math.PI, 0); g.stroke();
    g.beginPath(); g.arc(x + 32, y + 32, 10, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(10,30,30,0.6)'; g.lineWidth = 2; g.strokeRect(x, y, 64, 64);
  }
  return tex(c, true, [3, 1.6]);
}
// Zandribbels als normaalmap: gerichte golfjes met ruis.
function makeSandNormal() {
  const N = 256;
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    const warp = fbmT(u * 4, v * 4, 4) * 0.8;
    h[y * N + x] = Math.sin((v * 7 + warp * 1.6) * Math.PI * 2) * 0.35 * fbmT(u * 2, v * 2, 2) + fbmT(u * 32, v * 32, 32) * 0.7;
  }
  return heightToNormal(h, N, 3.0);
}
// Golfjes op zee: tileable fbm-hoogteveld omgezet naar normalen.
function makeWaterNormals() {
  const N = 256;
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    h[y * N + x] = fbmT(u * 8, v * 8, 8) + 0.5 * fbmT(u * 16 + 3, v * 16, 16) + 0.25 * fbmT(u * 32, v * 32 + 7, 32);
  }
  const t = heightToNormal(h, N, 6.0);
  return t;
}
function heightToNormal(h, N, strength) {
  const [c, g] = canvas2d(N, N);
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const l = h[y * N + ((x - 1 + N) % N)], r = h[y * N + ((x + 1) % N)];
    const d = h[((y - 1 + N) % N) * N + x], u = h[((y + 1) % N) * N + x];
    let nx = (l - r) * strength, ny = (d - u) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const i = (y * N + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (nz * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c, false);
}
// Tileable value-noise fbm (periode p bij schaal p).
function vnoiseT(x, y, p) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (a) => ((a % p) + p) % p;
  const a = hash2(w(xi), w(yi)), b = hash2(w(xi + 1), w(yi)), c = hash2(w(xi), w(yi + 1)), d = hash2(w(xi + 1), w(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbmT(x, y, p) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { s += a * vnoiseT(x * f, y * f, p * f); f *= 2; a *= 0.5; } return s; }
