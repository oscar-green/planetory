// An ordinary three.js renderer and camera. Nothing here is specific to Planetory.
import * as THREE from 'three'

export const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)

export const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)
