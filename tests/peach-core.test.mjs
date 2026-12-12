import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Raycaster, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createPlasticBody } from '../src/plastic.js';
import { toys } from '../src/toys.js';

for (const toy of toys) {
  test(toy.name + '的彩蛋软芯可揉，任意方向都藏在完整脆壳下面', async () => {
    const file = await readFile(new URL('../public/models/' + toy.id + '.glb', import.meta.url));
    const loader = new GLTFLoader().register(() => ({name:'test-image',loadTexture: async () => new Texture()}));
    const { scene, parser } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length),'');
    scene.updateMatrixWorld(true);
    const core = scene.getObjectByName('Core_Body');
    const shell = scene.getObjectByName(toy.id === 'matcha' ? 'Coating_Body' : 'Coating_Intact');
    const image = toy.id === 'peach' ? 'peach-fox' : toy.id + '-secret';
    const material = parser.json.materials.find(entry => entry.name === core.material.name);
    const source = parser.json.textures[material.pbrMetallicRoughness.baseColorTexture.index].source;
    assert.equal(parser.json.images[source].name,image);
    assert.ok(core.material.map && core.material.map !== shell.material.map);
    if (toy.id === 'matcha') assert.notEqual(core.material,scene.getObjectByName('Core_Parasol').material);

    const count = scene.children.filter(node => /^Shell_(?:Parasol_)?\d+$/.test(node.name)).length;
    assert.equal(count,54);
    scene.traverse(node => {
      if (node.name.startsWith('Shell_')) {
        const cut = node.geometry.attributes._cut;
        assert.ok(cut?.array.includes(-1) && cut.array.includes(1) && cut.array.includes(2),
          node.name + ' 要能区分壳片的真实边缘、截面和内壁');
      }
      if (node.name.startsWith('Feature_')) {
        const anchor = scene.getObjectByName(node.userData.shellAnchor);
        assert.match(anchor?.name ?? '',/^Shell_\d+$/,node.name + ' 应挂在实体壳片上');
      }
    });
    const center = new Box3().setFromObject(core,true).getCenter(new Vector3());
    const ray = new Raycaster(), direction = new Vector3(), frontGaps = [];
    for (let i=0; i<144; i++) {
      const h = (i+.5)*2/144-1, ring = Math.sqrt(1-h*h);
      direction.set(ring*Math.sin(2.4*i),h,ring*Math.cos(2.4*i));
      ray.set(center.clone().addScaledVector(direction,3),direction.clone().negate());
      const skin = ray.intersectObject(shell,false)[0], flesh = ray.intersectObject(core,false)[0];
      assert.ok(skin && flesh,'每个方向都有闭合壳和内芯');
      const gap = flesh.distance - skin.distance;
      assert.ok(gap > .012,'软芯不能穿透完整的壳');
      if (direction.z > .45) frontGaps.push(gap);
    }
    assert.ok(Math.max(...frontGaps) - Math.min(...frontGaps) > .065, '内芯有独立于外壳的立体起伏');
    const body = createPlasticBody([{node:core,kind:'core'}],center);
    const pos = core.geometry.attributes.position, original = pos.array.slice();
    body.press(center.clone().add(new Vector3(.1,.2,.8)),.4);
    assert.ok(pos.array.some((v,i) => Math.abs(v-original[i]) > .025),'可以揉动彩蛋');
    body.reset();
    assert.deepEqual(pos.array,original,'换新后软芯复原');
  });
}
