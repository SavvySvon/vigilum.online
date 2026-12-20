import { sceneWidth, webgl } from '../methods.ts';

// The first, middle and last texels are sampled for frame verification.
export function frontIndex(slot: number, count: number) {
	return slot === 0 ? 0 : slot === 1 ? Math.floor(count / 2) : count - 1;
}

// One unit of phase crosses the entire axis. Folding elapsed time also handles
// frames long enough to cross several walls without accumulating position error.
function reflectAxis(phase: number, extent: number) {
	return (1 - 2 * Math.abs(1 - (phase % 2))) * extent;
}

export function positionBall(i: number, count: number, t: number, height: number) {
	const slot = i === 0 ? 0 : i === frontIndex(1, count) ? 1 : i === count - 1 ? 2 : -1;
	let x: number, y: number, depth: number, radius: number;
	if (slot >= 0) {
		// Stagger a 2:3 path so the three reference caps stay clear of one
		// another while each travels the full width and height.
		x = 0.32 + slot * 0.5 + t * 0.28;
		y = 1.5 * x + 0.25;
		depth = 1;
		radius = count === 1 ? 0.27 : 0.185 + 0.018 * slot;
	} else {
		// Independent initial phases and speeds, reproducible for any frame time.
		x = i * 1.236068 + t * (0.12 + (i % 11) * 0.021);
		y = i * 0.828427 + t * (0.18 + (i % 13) * 0.028);
		depth = -1.35 + ((i * 0.754878) % 1) * 1.8;
		radius = (0.085 + 0.018 * (i % 6)) * Math.min(1, Math.sqrt(42 / count));
	}
	// Reserve one render pixel for the frame marker and the sky reference.
	const inset = radius + 2 / height;
	return [reflectAxis(x, sceneWidth(1) - inset), reflectAxis(y, 1 - inset), depth, radius];
}

export const sphereShader = `
uniform highp sampler2D objects;
uniform int count;
vec4 ball(int i) {return texelFetch(objects,ivec2(i%${webgl.textureWidth},i/${webgl.textureWidth}),0);}
vec3 tint(int i){
  if(i%5==0) return vec3(.03,.77,.70);
  if(i%5==1) return vec3(1.,.48,.14);
  if(i%5==2) return vec3(.20,.49,1.);
  if(i%5==3) return vec3(.98,.18,.34);
  return vec3(.70,.36,.98);
}
vec3 sky(vec2 uv) {
  return vec3(.024,.045,.09)+vec3(.075,.15,.21)*exp(-.85*length(uv-vec2(sin(seconds*.35)*.65,.55)));
}
// Test the reflected ray and the light ray against the same moving geometry.
vec3 sphereLight(int id,vec3 p,vec3 n){
  vec3 light=normalize(vec3(-.48,.64,.60));
  vec3 ray=reflect(vec3(0.,0.,-1.),n);
  float nearest=10.;
  int reflected=-1;
  float visibility=1.;
  for(int i=0;i<count;i++){
    if(i==id) continue;
    vec4 b=ball(i);
    vec3 delta=b.xyz-p;
    float along=dot(delta,light);
    if(along>0.){
      float clearance=length(delta-along*light)-b.w;
      visibility=min(visibility,smoothstep(-.09*along,.09*along,clearance));
    }
    float projection=dot(delta,ray);
    float disc=b.w*b.w-dot(delta,delta)+projection*projection;
    if(disc>0.){
      float distance=projection-sqrt(disc);
      if(distance>.0001 && distance<nearest){nearest=distance;reflected=i;}
    }
  }
  vec3 bounce=vec3(.11,.22,.36)*(.7+.6*ray.y);
  if(reflected>=0){
    vec3 normal=normalize(p+nearest*ray-ball(reflected).xyz);
    bounce=tint(reflected)*(.32+.95*max(0.,dot(normal,light)));
  }
  float l=max(dot(n,vec3(-.48,.64,.60)),0.)*visibility;
  float rim=pow(max(0.,1.-n.z),2.);
  float spot=pow(max(0.,dot(n,normalize(vec3(-.34,.43,.84)))),52.);
  float fill=exp(-65.*((n.x-.55)*(n.x-.55)+(n.y-.48)*(n.y-.48)));
  vec3 surface=tint(id)*(.18+.86*l)+vec3(.50,.80,.96)*rim+.98*spot*visibility+.32*fill;
  return mix(surface,bounce,.18+.48*rim);
}
vec3 trace(vec2 uv){
  vec3 p=vec3(uv,1.8);
  for(int j=0;j<steps;j++){
    float gap=10.;
    int hit=0;
    for(int i=0;i<count;i++){
      vec4 b=ball(i);
      float sd=length(p-b.xyz)-b.w;
      if(sd<gap){gap=sd;hit=i;}
    }
    if(gap<.00004){
      vec4 b=ball(hit);
      return sphereLight(hit,p,normalize(p-b.xyz));
    }
    p.z-=gap;
    if(p.z < -1.65) return sky(uv);
  }
  // Grazing rays can exhaust the step budget, especially behind another
  // silhouette. Resolve the nearest intersection instead of cutting a hole.
  float front=-1.65;
  int id=-1;
  for(int i=0;i<count;i++){
    vec4 b=ball(i);
    vec2 d=uv-b.xy;
    float h=b.w*b.w-dot(d,d);
    if(h>=0.){
      float z=b.z+sqrt(h);
      if(z>front){front=z;id=i;}
    }
  }
  if(id<0) return sky(uv);
  p.z=front;
  return sphereLight(id,p,normalize(p-ball(id).xyz));
}`;

const colors = [
	[0.03, 0.77, 0.7],
	[1, 0.48, 0.14],
	[0.2, 0.49, 1],
	[0.98, 0.18, 0.34],
	[0.7, 0.36, 0.98]
];
// The reference intersects a ray analytically, independently of the distance march.
export function spherePixel(x: number, y: number, i: number, ball: number[]) {
	const a = (x - ball[0]) / ball[3],
		b = (y - ball[1]) / ball[3],
		z = Math.sqrt(1 - a * a - b * b);
	const light = Math.max(0, -0.48 * a + 0.64 * b + 0.6 * z);
	const spot = Math.max(0, (-0.34 * a + 0.43 * b + 0.84 * z) / Math.hypot(0.34, 0.43, 0.84)) ** 52;
	const fill = Math.exp(-65 * ((a - 0.55) ** 2 + (b - 0.48) ** 2));
	// The probes lie on the front caps. Both outgoing rays clear the other balls.
	const rim = (1 - z) ** 2;
	const reflectivity = 0.18 + 0.48 * rim;
	return colors[i % colors.length].map((c, k) => {
		const surface =
			c * (0.18 + 0.86 * light) + [0.5, 0.8, 0.96][k] * rim + 0.98 * spot + 0.32 * fill;
		const sky = [0.11, 0.22, 0.36][k] * (0.7 + 1.2 * b * z);
		return surface * (1 - reflectivity) + sky * reflectivity;
	});
}
export function skyPixel(x: number, y: number, t: number) {
	const l = Math.exp(-0.85 * Math.hypot(x - 0.65 * Math.sin(t * 0.35), y - 0.55));
	return [0.024 + 0.075 * l, 0.045 + 0.15 * l, 0.09 + 0.21 * l];
}
