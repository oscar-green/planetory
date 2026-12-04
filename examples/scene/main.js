import * as THREE from 'three'
import { newWorld } from 'planetory'
import { show } from '../host.js'

// show() creates the renderer, camera and system, and calls system.update every frame.
const host = await show(newWorld('continents', 7))
const { system, renderer, camera } = host

const scene = new THREE.Scene()
scene.background = new THREE.Color('#101219')
scene.add(system.scene)

// Your lights are for your objects. The planet has its own sun.
const light = new THREE.DirectionalLight('#ffffff', 3)
light.position.set(20, 30, 40)
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: '#ecaa56' }))
cube.position.set(system.radius * 0.8, 0, system.radius * 1.5)
scene.add(light, new THREE.AmbientLight('#aabbcc', 1), cube)

// One ordinary render: the cube and the planet share a depth buffer.
host.draw = () => renderer.render(scene, camera)
host.beforeDraw = time => {
  cube.rotation.y = time * 0.3
}
addEventListener(
  'pagehide',
  () => {
    scene.remove(system.scene)
    cube.geometry.dispose()
    cube.material.dispose()
  },
  { once: true },
)
