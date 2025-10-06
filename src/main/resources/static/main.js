// Three.js base + OrbitControls (CDN)
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';

const container = document.getElementById('app');

// Renderer
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

// Scene & camera
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f1116);

const camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.1, 1000);
camera.position.set(5, 5, 7);

// Controls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.set(0, 0, 0);

// Lights
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const dir = new THREE.DirectionalLight(0xffffff, 1.0);
dir.position.set(5, 8, 5);
dir.castShadow = true;
scene.add(dir);

// Floor
const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 50),
    new THREE.MeshStandardMaterial({ color: 0x0b1220, metalness: 0.1, roughness: 0.9 })
);
plane.rotation.x = -Math.PI / 2;
plane.position.y = -2.25; // como lo dejaste
plane.receiveShadow = true;
scene.add(plane);

// --- Rubik 3x3x3 (solo visual) ---
const COLORS = {
    U: 0xffffff,   // Up
    D: 0xffd500,   // Down
    L: 0xff8c00,   // Left
    R: 0xcc0000,   // Right
    F: 0x009e60,   // Front
    B: 0x0046ad,   // Back
    X: 0x22262b    // interior
};

// Orden de materiales en BoxGeometry: +X, -X, +Y, -Y, +Z, -Z
function faceMaterialsFor(x, y, z) {
    const mats = [
        new THREE.MeshStandardMaterial({ color: x === 1  ? COLORS.R : COLORS.X }), // +X
        new THREE.MeshStandardMaterial({ color: x === -1 ? COLORS.L : COLORS.X }), // -X
        new THREE.MeshStandardMaterial({ color: y === 1  ? COLORS.U : COLORS.X }), // +Y
        new THREE.MeshStandardMaterial({ color: y === -1 ? COLORS.D : COLORS.X }), // -Y
        new THREE.MeshStandardMaterial({ color: z === 1  ? COLORS.F : COLORS.X }), // +Z
        new THREE.MeshStandardMaterial({ color: z === -1 ? COLORS.B : COLORS.X })  // -Z
    ];
    mats.forEach(m => { m.metalness = 0.1; m.roughness = 0.6; });
    return mats;
}

function makeCubie(x, y, z) {
    const geo = new THREE.BoxGeometry(0.95, 0.95, 0.95);
    const mats = faceMaterialsFor(x, y, z);
    const cubie = new THREE.Mesh(geo, mats);
    cubie.castShadow = true;
    cubie.position.set(x, y, z).multiplyScalar(1.02);
    cubie.userData.coord = { x, y, z };

    const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: 0x000000 })
    );
    cubie.add(edges);
    return cubie;
}

const rubik = new THREE.Group();
for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
            rubik.add(makeCubie(x, y, z));
        }
    }
}
scene.add(rubik);
controls.target.copy(rubik.position);
controls.update();

// --- Paso 3: Rotaciones con animación ---
let isAnimating = false;
let isSolving = false;
const history = [];
const moveQueue = [];

const rotGroup = new THREE.Group();
rubik.add(rotGroup); // pivote local al cubo

function layerFilter(face) {
    switch (face) {
        case 'U': return c => c.userData.coord.y === 1;
        case 'D': return c => c.userData.coord.y === -1;
        case 'L': return c => c.userData.coord.x === -1;
        case 'R': return c => c.userData.coord.x === 1;
        case 'F': return c => c.userData.coord.z === 1;
        case 'B': return c => c.userData.coord.z === -1;
    }
}

function axisFor(face) {
    switch (face) {
        case 'U': case 'D': return new THREE.Vector3(0, 1, 0);
        case 'L': case 'R': return new THREE.Vector3(1, 0, 0);
        case 'F': case 'B': return new THREE.Vector3(0, 0, 1);
    }
}
function axisName(face) {
    switch (face) {
        case 'U': case 'D': return 'y';
        case 'L': case 'R': return 'x';
        case 'F': case 'B': return 'z';
    }
}

// Actualiza coordenadas lógicas (x,y,z ∈ {-1,0,1}) tras 90°
function rotateCoords(coord, axis, dir) {
    let { x, y, z } = coord, t;
    if (axis === 'y') { t = x; x = dir * z; z = -dir * t; }
    else if (axis === 'x') { t = y; y = -dir * z; z = dir * t; }
    else if (axis === 'z') { t = x; x = -dir * y; y = dir * t; }
    return { x: Math.round(x), y: Math.round(y), z: Math.round(z) };
}

async function queueMove(face, dir = 1) {
    if (!'UDLRFB'.includes(face)) return;
    moveQueue.push({ face, dir });
    if (isAnimating) return;
    while (moveQueue.length) {
        const { face: f, dir: d } = moveQueue.shift();
        // eslint-disable-next-line no-await-in-loop
        await doRotate(f, d);
    }
}

function doRotate(face, dir = 1) {
    return new Promise(resolve => {
        isAnimating = true;

        const axis = axisFor(face);
        const axName = axisName(face);
        const inLayer = layerFilter(face);
        const cubies = rubik.children.filter(o => o.isMesh && inLayer(o));

        // Mover cubies al grupo de rotación
        cubies.forEach(c => rotGroup.attach(c));
        rotGroup.position.set(0, 0, 0);
        rotGroup.rotation.set(0, 0, 0);

        const duration = 250; // ms
        const start = performance.now();
        const target = dir * Math.PI / 2;

        function step(now) {
            const t = Math.min(1, (now - start) / duration);
            rotGroup.setRotationFromAxisAngle(axis, target * t);
            if (t < 1) {
                requestAnimationFrame(step);
            } else {
                rotGroup.setRotationFromAxisAngle(axis, target);
                cubies.forEach(c => rubik.attach(c));     // volver al grupo
                rotGroup.rotation.set(0, 0, 0);

                // Actualizar coords y alinear posiciones a la grilla
                cubies.forEach(c => {
                    c.userData.coord = rotateCoords(c.userData.coord, axName, dir);
                    c.position.set(
                        c.userData.coord.x * 1.02,
                        c.userData.coord.y * 1.02,
                        c.userData.coord.z * 1.02
                    );
                });

                if (!isSolving) history.push({ face, dir });

                isAnimating = false;
                resolve();
            }
        }
        requestAnimationFrame(step);
    });
}

// Teclado: letra = +90°, Shift = inversa
window.addEventListener('keydown', (e) => {
    const key = e.key.toUpperCase();
    if ('UDLRFB'.includes(key)) {
        const dir = e.shiftKey ? -1 : 1;
        queueMove(key, dir);
    }
});

// Resolver (revierte historial con animación)
async function solveFromHistory() {
    if (isAnimating || isSolving) return;
    moveQueue.length = 0;
    isSolving = true;
    const seq = history.slice().reverse().map(m => ({ face: m.face, dir: -m.dir }));
    for (const m of seq) {
        // eslint-disable-next-line no-await-in-loop
        await doRotate(m.face, m.dir);
    }
    history.length = 0;
    isSolving = false;
}
document.getElementById('solveBtn')?.addEventListener('click', solveFromHistory);

// --- Helpers
scene.add(new THREE.AxesHelper(2));

function onResize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
}
window.addEventListener('resize', onResize);

// --- Gamepad (Xbox) robusto ---
let gamepadActive = false;
let prevButtons = [];
const gpStatus = document.getElementById('gp-status');

function setGpStatus(txt){ if (gpStatus) gpStatus.textContent = txt; }
document.getElementById('gpBtn')?.addEventListener('click', () => {
    gamepadActive = true;
    setGpStatus('🎮 Buscando mando... Presiona un botón');
});
// fallback: cualquier interacción activa
window.addEventListener('keydown', () => gamepadActive = true, { once: true });
renderer.domElement.addEventListener('pointerdown', () => gamepadActive = true, { once: true });

window.addEventListener('gamepadconnected', (e) => setGpStatus(`🎮 ${e.gamepad.id} conectado`));
window.addEventListener('gamepaddisconnected', () => setGpStatus('🎮 Gamepad: no detectado'));

function getPad() {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
    return pads.find(p => p && p.connected);
}

function pollGamepad() {
    if (!gamepadActive) return;
    const gp = getPad();
    if (!gp) return;

    if (gpStatus && gpStatus.textContent.includes('no detectado')) {
        setGpStatus(`🎮 ${gp.id}`);
    }

    const btn = i => gp.buttons[i] || { pressed:false, value:0 };
    const pressed = i => !!btn(i).pressed;
    const edge = i => {
        const p = pressed(i);
        const was = prevButtons[i] || false;
        prevButtons[i] = p;
        return p && !was;
    };

    // Inversa: LT (6) o LB (4)
    const invert = (btn(6).value > 0.4) || pressed(4);
    const dir = invert ? -1 : 1;

    // D-Pad
    if (edge(12)) queueMove('U', dir);
    if (edge(13)) queueMove('D', dir);
    if (edge(14)) queueMove('L', dir);
    if (edge(15)) queueMove('R', dir);

    // A=0 → F, X=2 → B
    if (edge(0)) queueMove('F', dir);
    if (edge(2)) queueMove('B', dir);

    // Stick derecho: rota el cubo
    const rx = gp.axes[2] || 0;
    const ry = gp.axes[3] || 0;
    const dead = 0.15, speed = 0.05;
    const ax = Math.abs(rx) > dead ? rx : 0;
    const ay = Math.abs(ry) > dead ? ry : 0;
    rubik.rotation.y += ax * speed;
    rubik.rotation.x += ay * speed;

    if (!prevButtons.length) prevButtons = gp.buttons.map(b => !!b.pressed);
}

// --- Drag para girar el cubo completo ---
let dragging = false;
let lastX = 0, lastY = 0;
let vx = 0, vy = 0; // inercia
const dragSpeed = 0.01;
const friction = 0.92;

function onPointerDown(e) {
    if (isAnimating) return;
    dragging = true;
    controls.enabled = false;
    lastX = e.clientX;
    lastY = e.clientY;
    vx = vy = 0;
    renderer.domElement.setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;

    vx = dx; vy = dy;
    rubik.rotation.y += dx * dragSpeed; // horizontal → Y
    rubik.rotation.x += dy * dragSpeed; // vertical → X
}

function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    controls.enabled = true;
    renderer.domElement.releasePointerCapture(e.pointerId);

    // Inercia
    let ax = vx * dragSpeed, ay = vy * dragSpeed;
    function spin() {
        ax *= friction; ay *= friction;
        rubik.rotation.y += ax;
        rubik.rotation.x += ay;
        if (Math.abs(ax) + Math.abs(ay) > 0.0005) requestAnimationFrame(spin);
    }
    spin();
}

renderer.domElement.addEventListener('pointerdown', onPointerDown);
renderer.domElement.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onPointerUp);

// Loop
function animate() {
    pollGamepad();
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
}
animate();
