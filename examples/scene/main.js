import * as THREE from 'three'
import { newWorld } from 'planetory'
import { show } from '../host.js'

const host = await show(newWorld('continents', 7), { sky: false })
const scene = new THREE.Scene()
// The system retains ownership of its contents, even when its scene is a child.
scene.add(host.system.scene)
scene.background = new THREE.Color('#101219')
const light = new THREE.DirectionalLight('#ffffff', 3)
light.position.set(20, 30, 40)
scene.add(light, new THREE.AmbientLight('#aabbcc', 1))
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: '#ecaa56' }))
cube.position.set(host.system.radius * 0.8, 0, host.system.radius * 1.5)
scene.add(cube)
// One ordinary render gives all objects the same depth buffer. No Planetory bloom.
host.draw = () => host.renderer.render(scene, host.camera)
host.beforeDraw = time => {
  cube.rotation.y = time * 0.3
}
addEventListener(
  'pagehide',
  () => {
    scene.remove(host.system.scene)
    cube.geometry.dispose()
    cube.material.dispose()
  },
  { once: true },
)
