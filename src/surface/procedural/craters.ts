/*
 * Impact craters with analytic gradients. Each octave scans the 2x2x2 jittered
 * cells nearest the point; crater centres are projected onto the sphere so
 * every crater is a full circle on the surface. Only cells near the surface
 * hold a crater, and a crater ends within reach of the scan, so none is ever
 * cut by a cell edge. Profiles: a bowl (flat-floored
 * with a central peak on large craters), raised rim and decaying ejecta
 * blanket. Every crater has an age: old ones are shallow with soft rims, the
 * youngest also return a bright ray system for albedo.
 */
/** GLSL source for analytic crater shape and gradient functions used by moon shaders. */
export const forgeCraters = /* glsl */ `
/** complex: 0 simple bowl, 1 flat floor and central peak. age: 0 worn, 1 fresh. */
float craterProfile(float r, float complex, float age) {
  float bowl = (pow(r, mix(2.0, 5.0, complex)) - 1.0) * (1.0 - smoothstep(0.82, 1.0, r)) * mix(1.0, 0.6, complex);
  float edge = (r - 1.0) / mix(0.3, 0.15, age);
  float rim = exp(-edge * edge) * mix(0.16, 0.38, age);
  float ejecta = 0.16 * exp(-max(r - 1.0, 0.0) * 2.4) * smoothstep(0.75, 1.05, r);
  float centre = complex * 0.22 * exp(-r * r * 38.0);
  return bowl * mix(0.4, 1.0, age) + rim + ejecta + centre;
}
/**
 * x: height (radius units), yzw: gradient. fresh/floor accumulate albedo cues.
 * bury (0..1) is how deep later plains cover the ground here: craters older
 * than the plains survive only as ghosts, younger ones lie on top untouched.
 */
vec4 craterOctave(vec3 p, float frequency, float density, float seed, float footprint, float bury,
                  inout float fresh, inout float floorMask) {
  vec3 q = p * frequency;
  vec3 base = floor(q - 0.5);
  vec4 sum = vec4(0.0);
  // Craters smaller than about a pixel would only shimmer.
  float fade = 1.0 - smoothstep(0.35, 0.9, footprint * frequency * 3.0);
  if (fade <= 0.0) return sum;
  for (int z = 0; z <= 1; z++) for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    vec3 cell = base + vec3(x, y, z);
    vec3 h = forgeHash3(cell + seed);
    if (h.x > density) continue;
    vec3 jitter = cell + 0.5 + (forgeHash3(cell - seed) - 0.5) * 0.6;
    // A centre this far off the surface would project beyond the scanned cells.
    if (abs(length(jitter) - frequency) > 0.4) continue;
    vec3 centreDir = normalize(jitter);
    vec3 centre = centreDir * frequency;
    float radius = 0.16 + 0.3 * h.y * h.y;
    vec3 delta = q - centre;
    float d = length(delta), r = d / radius;
    if (d > 0.57) continue;
    float age = h.z;
    float kept = fade * (age > 0.72 ? 1.0 : 1.0 - bury * 0.93) * (1.0 - smoothstep(0.45, 0.57, d));
    float complex = smoothstep(0.035, 0.06, radius / frequency);
    float depth = 0.22 * radius / frequency;
    float e = 0.01;
    float profile = craterProfile(r, complex, age);
    float dProfile = (craterProfile(r + e, complex, age) - craterProfile(max(r - e, 0.0), complex, age)) / (r + e - max(r - e, 0.0));
    vec3 dir = delta / max(d, 1e-5);
    sum += kept * vec4(profile * depth, dProfile * depth * frequency / radius * dir);
    floorMask = max(floorMask, kept * (1.0 - smoothstep(0.7, 0.95, r)));
    if (age > 0.95) {
      vec3 t1 = normalize(cross(centreDir, vec3(0.31, 1.0, 0.17)));
      vec3 t2 = cross(centreDir, t1);
      float angle = atan(dot(delta, t2), dot(delta, t1));
      float rays = pow(max(0.0, sin(angle * 11.0 + h.y * 37.0) * sin(angle * 5.3 + h.x * 91.0)), 2.0);
      float reach = exp(-max(r - 0.9, 0.0) * (1.1 + h.y));
      fresh = max(fresh, kept * (rays * reach * step(0.9, r) + 0.3 * (1.0 - smoothstep(0.85, 1.25, r)) + 0.6 * exp(-(r - 1.05) * (r - 1.05) / 0.09)));
    }
  }
  return sum;
}
`
