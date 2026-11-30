import * as THREE from 'three';

const _camOffset = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _dummy = new THREE.Object3D();

export class SceneManager {
  constructor(engine) {
    this.engine = engine;
    this.scene = engine.scene;
    this.camera = engine.camera;

    this.vehicleGroup = new THREE.Group();
    this.currentModel = null;
    this.cameraMode = 'chase'; // 'chase' | 'cockpit'

    this.dirLight = null;
    this.scene.add(this.vehicleGroup);
  }

  initEnvironment() {
    // 1. Sky & Fog (zero post-processing atmospheric depth)
    this.scene.background = new THREE.Color(0x87ceeb);
    this.scene.fog = new THREE.FogExp2(0x87ceeb, 0.00035);

    // 2. Faked Realism Lighting: Hemisphere + 1 DirectionalLight (low-res shadow map)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f6212, 0.85);
    this.scene.add(hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xfffbeb, 2.0);
    this.dirLight.position.set(120, 180, 80);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(512, 512);
    this.dirLight.shadow.camera.near = 10;
    this.dirLight.shadow.camera.far = 400;
    const d = 60;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.001;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // 3. Procedural Valley & Mountain Terrain (1 draw call)
    const groundGeo = new THREE.PlaneGeometry(8000, 8000, 96, 96);
    groundGeo.rotateX(-Math.PI / 2);
    const posAttr = groundGeo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      // Keep airfield valley flat near x=0, z=[-1200, 400]
      const distFromRunway = Math.max(0, Math.abs(x) - 180);
      const h =
        distFromRunway > 0
          ? Math.sin(x * 0.0025) * Math.cos(z * 0.0025) * Math.min(260, distFromRunway * 0.25) +
            Math.sin(x * 0.008 + z * 0.006) * Math.min(45, distFromRunway * 0.06)
          : 0;
      const finalH = Math.max(0, h);
      posAttr.setY(i, finalH);

      // Vertex color: lush green valley -> rocky mountain -> snow peaks
      if (finalH > 160) {
        colors[i * 3] = 0.85; colors[i * 3 + 1] = 0.88; colors[i * 3 + 2] = 0.92;
      } else if (finalH > 55) {
        colors[i * 3] = 0.35; colors[i * 3 + 1] = 0.36; colors[i * 3 + 2] = 0.34;
      } else {
        colors[i * 3] = 0.22; colors[i * 3 + 1] = 0.38; colors[i * 3 + 2] = 0.20;
      }
    }
    groundGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    groundGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 4. Airfield Runway (1 draw call)
    const runwayGeo = new THREE.PlaneGeometry(36, 1200);
    runwayGeo.rotateX(-Math.PI / 2);
    const runwayMat = new THREE.MeshStandardMaterial({
      color: 0x262626,
      roughness: 0.85,
      metalness: 0.05
    });
    const runway = new THREE.Mesh(runwayGeo, runwayMat);
    runway.position.set(0, 0.05, -500);
    runway.receiveShadow = true;
    this.scene.add(runway);

    // 4b. Instanced Runway Centerline Markings (1 draw call)
    const stripeGeo = new THREE.PlaneGeometry(1.2, 16);
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const stripes = new THREE.InstancedMesh(stripeGeo, stripeMat, 30);
    for (let i = 0; i < 30; i++) {
      _dummy.position.set(0, 0.08, 60 - i * 38);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      stripes.setMatrixAt(i, _dummy.matrix);
    }
    stripes.instanceMatrix.needsUpdate = true;
    this.scene.add(stripes);

    // 4c. Instanced Hangars & Buildings (1 draw call)
    const bldgGeo = new THREE.BoxGeometry(18, 10, 26);
    bldgGeo.translate(0, 5, 0);
    const bldgMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.7, metalness: 0.2 });
    const buildings = new THREE.InstancedMesh(bldgGeo, bldgMat, 8);
    buildings.receiveShadow = true;
    for (let i = 0; i < 8; i++) {
      _dummy.position.set(i < 4 ? -48 : 48, 0, -120 - (i % 4) * 70);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, i === 0 ? 2.4 : 1, 1);
      _dummy.updateMatrix();
      buildings.setMatrixAt(i, _dummy.matrix);
    }
    buildings.instanceMatrix.needsUpdate = true;
    this.scene.add(buildings);

    // 4d. Instanced Low-Poly Clouds (1 draw call)
    const cloudGeo = new THREE.DodecahedronGeometry(35, 0);
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, 60);
    for (let i = 0; i < 60; i++) {
      _dummy.position.set(
        (Math.random() - 0.5) * 5000,
        280 + Math.random() * 220,
        (Math.random() - 0.5) * 5000
      );
      _dummy.rotation.set(0, Math.random() * Math.PI, 0);
      _dummy.scale.set(1.8 + Math.random() * 1.5, 0.5, 1.2 + Math.random());
      _dummy.updateMatrix();
      clouds.setMatrixAt(i, _dummy.matrix);
    }
    clouds.instanceMatrix.needsUpdate = true;
    this.scene.add(clouds);

    // 5. InstancedMesh Trees (1 draw call for 300 trees)
    const treeGeo = new THREE.ConeGeometry(3.5, 14, 6);
    treeGeo.translate(0, 7, 0);
    const treeMat = new THREE.MeshStandardMaterial({
      color: 0x1e4620,
      roughness: 0.9,
      metalness: 0.0
    });
    const treeCount = 300;
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
    trees.castShadow = false;
    trees.receiveShadow = true;

    for (let i = 0; i < treeCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const x = side * (60 + Math.random() * 1200);
      const z = (Math.random() - 0.5) * 3000;
      const scale = 0.7 + Math.random() * 0.9;
      _dummy.position.set(x, 0, z);
      _dummy.rotation.y = Math.random() * Math.PI * 2;
      _dummy.scale.setScalar(scale);
      _dummy.updateMatrix();
      trees.setMatrixAt(i, _dummy.matrix);
    }
    trees.instanceMatrix.needsUpdate = true;
    this.scene.add(trees);

    // 6. Default Placeholder Aircraft
    this.createPlaceholderVehicle('aircraft');
  }

  createPlaceholderVehicle(type = 'aircraft') {
    this._disposeCurrentModel();

    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.4
    });

    if (type === 'drone') {
      const core = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 1.2), bodyMat);
      core.castShadow = true;
      group.add(core);
    } else {
      const fuselage = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.8, 3.6), bodyMat);
      fuselage.castShadow = true;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.12, 1.2), bodyMat);
      wing.position.set(0, 0.2, -0.2);
      wing.castShadow = true;
      group.add(fuselage, wing);
    }

    this.currentModel = group;
    this.vehicleGroup.add(this.currentModel);
  }

  showWeaponPreview(weapon) {
    this._disposeCurrentModel();

    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: weapon.color,
      roughness: 0.45,
      metalness: 0.7
    });

    const receiver = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.18, weapon.length * 1.4),
      mat
    );
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.03, weapon.length * 1.1, 8),
      mat
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.04, -weapon.length * 0.9);

    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.12), mat);
    mag.position.set(0, -0.18, -0.1);
    mag.rotation.x = 0.2;

    group.add(receiver, barrel, mag);
    group.scale.setScalar(2.2);
    this.currentModel = group;
    this.vehicleGroup.add(this.currentModel);
  }

  async loadGLBFromFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const gltf = await this.engine.gltfLoader.loadAsync(url);
      this._disposeCurrentModel();

      const model = gltf.scene;
      // Normalize scale to ~4m wingspan/length
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      model.scale.setScalar(4.0 / maxDim);

      model.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = false;
        }
      });

      this.currentModel = model;
      this.vehicleGroup.add(this.currentModel);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  setCameraMode(mode) {
    this.cameraMode = mode === 'cockpit' ? 'cockpit' : 'chase';
  }

  updateCameraAndShadow(vehiclePos, vehicleQuat) {
    this.vehicleGroup.position.copy(vehiclePos);
    this.vehicleGroup.quaternion.copy(vehicleQuat);

    // Keep directional shadow frustum centered on the aircraft
    if (this.dirLight) {
      this.dirLight.position.set(
        vehiclePos.x + 80,
        vehiclePos.y + 120,
        vehiclePos.z + 60
      );
      this.dirLight.target.position.copy(vehiclePos);
      this.dirLight.target.updateMatrixWorld();
    }

    if (this.cameraMode === 'cockpit') {
      _camOffset.set(0, 0.65, -0.4).applyQuaternion(vehicleQuat).add(vehiclePos);
      this.camera.position.copy(_camOffset);
      _camTarget.set(0, 0.5, -20).applyQuaternion(vehicleQuat).add(vehiclePos);
      this.camera.lookAt(_camTarget);
    } else {
      _camOffset.set(0, 3.2, 10.5).applyQuaternion(vehicleQuat).add(vehiclePos);
      this.camera.position.lerp(_camOffset, 0.15);
      _camTarget.set(0, 0.8, -6).applyQuaternion(vehicleQuat).add(vehiclePos);
      this.camera.lookAt(_camTarget);
    }
  }

  _disposeCurrentModel() {
    if (!this.currentModel) return;
    this.vehicleGroup.remove(this.currentModel);
    this.currentModel.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) mats[i].dispose();
      }
    });
    this.currentModel = null;
  }
}
