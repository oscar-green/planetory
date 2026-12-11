/*
 * Forge noise: arithmetic hashes (no lattice texture) with analytic
 * derivatives. Relief is lit from exact gradients, so it stays crisp at any
 * magnification without the screen-space slope streaks an 8-bit texture gives.
 * Every function returns vec4(value, d/dx, d/dy, d/dz) in the caller's space.
 */
/** The eight lattice values noised() interpolates; hosts with a lattice texture may replace them. */
export const FORGE_NOISE_CORNERS = /* glsl */ `
  float a = forgeHash(i), b = forgeHash(i + vec3(1, 0, 0));
  float c = forgeHash(i + vec3(0, 1, 0)), d = forgeHash(i + vec3(1, 1, 0));
  float e = forgeHash(i + vec3(0, 0, 1)), g = forgeHash(i + vec3(1, 0, 1));
  float h = forgeHash(i + vec3(0, 1, 1)), k = forgeHash(i + vec3(1, 1, 1));`
/** GLSL source for arithmetic noise and analytic derivatives used by surface shaders. */
export const forgeNoise = /* glsl */ `
uint forgeHashU(uvec3 v) {
  v = v * uvec3(1664525u, 1013904223u, 2654435761u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v.x ^ v.y ^ v.z;
}
uvec3 forgeCell(vec3 p) { return uvec3(ivec3(floor(p)) + ivec3(32768)); }
float forgeHash(vec3 p) { return float(forgeHashU(forgeCell(p))) * (1.0 / 4294967295.0); }
vec3 forgeHash3(vec3 p) {
  uint h = forgeHashU(forgeCell(p));
  return vec3(float(h & 1023u), float((h >> 10u) & 1023u), float((h >> 20u) & 1023u)) / 1023.0;
}
/** Quintic value noise in [-1, 1] with its exact gradient. */
vec4 noised(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
${FORGE_NOISE_CORNERS}
  float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d;
  float k5 = a - c - e + h, k6 = a - b - e + g, k7 = -a + b + c - d + e - g - h + k;
  float value = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y);
  return vec4(value * 2.0 - 1.0, grad * 2.0);
}
const mat3 FORGE_TURN = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
/** Octaves fade out before they become smaller than the pixel footprint. */
float forgeOctaveFade(float frequency, float footprint) {
  return 1.0 - smoothstep(0.25, 0.6, frequency * footprint);
}
/** Plain fBm with gradient. */
vec4 fbmd(vec3 p, float frequency, int octaves, float gain, float footprint) {
  vec4 sum = vec4(0.0);
  float amplitude = 1.0, norm = 0.0;
  mat3 turn = mat3(1.0);
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    float fade = forgeOctaveFade(frequency, footprint);
    if (fade <= 0.0) break;
    // Same continuous weighting as latticeFbm, including the first-band fade.
    norm += amplitude * fade;
    vec4 n = noised(turn * p * frequency + float(i) * 17.31);
    sum += amplitude * fade * vec4(n.x, transpose(turn) * n.yzw * frequency);
    amplitude *= gain; frequency *= 2.03; turn = FORGE_TURN * turn;
  }
  return sum / max(1.0, norm);
}
/*
 * Erosion-like fBm: each octave is damped by the slope accumulated so far, so
 * steep flanks stay smooth and detail gathers on ridges and valley floors.
 * The gradient ignores the damping's own derivative, which reads correctly.
 */
vec4 erodedd(vec3 p, float frequency, int octaves, float footprint) {
  float value = 0.0, amplitude = 1.0, norm = 0.0;
  vec3 slope = vec3(0.0), grad = vec3(0.0);
  mat3 turn = mat3(1.0);
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    float fade = forgeOctaveFade(frequency, footprint);
    if (fade <= 0.0) break;
    vec4 n = noised(turn * p * frequency + float(i) * 11.7);
    vec3 g = transpose(turn) * n.yzw * frequency;
    slope += g * amplitude / frequency;
    float damping = 1.0 / (1.0 + dot(slope, slope) * 2.5);
    value += amplitude * fade * n.x * damping;
    grad += amplitude * fade * g * damping;
    norm += amplitude * fade;
    amplitude *= 0.5; frequency *= 2.01; turn = FORGE_TURN * turn;
  }
  return vec4(value, grad) / max(1.0, norm);
}
/** Sharp ridges: 1 - |n|, squared, with gradient. */
vec4 ridged(vec4 n) {
  float r = 1.0 - abs(n.x);
  return vec4(r * r, -2.0 * r * sign(n.x) * n.yzw);
}
/** Voronoi on the 3x3x3 neighbourhood: x = nearest, y = second nearest, zw unused. */
vec2 voronoi(vec3 p, out vec3 nearestCell) {
  vec3 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0; nearestCell = i;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 cell = vec3(x, y, z);
    vec3 r = cell + forgeHash3(i + cell) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; nearestCell = i + cell; } else if (d < d2) d2 = d;
  }
  return sqrt(vec2(d1, d2));
}
`
