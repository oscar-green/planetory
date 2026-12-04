/*
 * Impact craters with analytic gradients. Each octave scans the 2x2x2 jittered
 * cells nearest the point; crater centres are projected onto the sphere so
 * every crater is a full circle on the surface. Profiles: parabolic bowl, sharp
 * raised rim, decaying ejecta blanket and a central peak on large craters.
 * Young craters also return a bright ray system for albedo.
 */
/** GLSL source for analytic crater shape and gradient functions used by moon shaders. */
export const forgeCraters = /* glsl */ `
float craterProfile(float r, float peak) {
  float bowl = (r * r - 1.0) * (1.0 - smoothstep(0.82, 1.0, r));
  float rim = exp(-pow((r - 1.0) / 0.17, 2.0)) * 0.38;
  float ejecta = 0.16 * exp(-max(r - 1.0, 0.0) * 2.4) * smoothstep(0.75, 1.05, r);
  float centre = peak * 0.45 * exp(-r * r * 38.0);
  return bowl + rim + ejecta + centre;
}
/** x: height (radius units), yzw: gradient. fresh/floor accumulate albedo cues. */
vec4 craterOctave(vec3 p, float frequency, float density, float seed, float footprint,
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
    vec3 centreDir = normalize(jitter);
    vec3 centre = centreDir * frequency;
    float radius = 0.16 + 0.3 * h.y * h.y;
    vec3 delta = q - centre;
    float d = length(delta), r = d / radius;
    if (r > 2.6) continue;
    float peak = smoothstep(0.32, 0.42, radius);
    float depth = 0.22 * radius / frequency;
    float e = 0.01;
    float profile = craterProfile(r, peak);
    float dProfile = (craterProfile(r + e, peak) - craterProfile(max(r - e, 0.0), peak)) / (r + e - max(r - e, 0.0));
    vec3 dir = delta / max(d, 1e-5);
    sum += fade * vec4(profile * depth, dProfile * depth * frequency / radius * dir);
    floorMask = max(floorMask, fade * (1.0 - smoothstep(0.7, 0.95, r)));
    if (h.z > 0.84) {
      vec3 t1 = normalize(cross(centreDir, vec3(0.31, 1.0, 0.17)));
      vec3 t2 = cross(centreDir, t1);
      float angle = atan(dot(delta, t2), dot(delta, t1));
      float rays = pow(max(0.0, sin(angle * 11.0 + h.y * 37.0) * sin(angle * 5.3 + h.x * 91.0)), 2.0);
      float reach = exp(-max(r - 0.9, 0.0) * (1.1 + h.y));
      fresh = max(fresh, fade * (rays * reach * step(0.9, r) + (1.0 - smoothstep(0.85, 1.25, r)) * 0.8));
    }
  }
  return sum;
}
`
