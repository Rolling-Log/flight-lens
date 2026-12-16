// Model coordinates are metres, nose along +X. Derivatives preserve panel widths in distant views.
export const skinPrimitives = /* glsl */`
  float edge(float d, float width) {
    float pixel = max(.0001, fwidth(d));
    return (1.0 - smoothstep(max(0., width - .5*pixel), width + .65*pixel, abs(d))) * min(1., 1.55*width / pixel);
  }
  float repeatEdge(float d, float stepSize) {
    return mod(d + .5*stepSize, stepSize) - .5*stepSize;
  }
  float roundedRect(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + radius;
    return min(max(q.x,q.y),0.) + length(max(q,0.)) - radius;
  }
  float coverage(float distanceToEdge) {
    float a = max(.0001, .55*fwidth(distanceToEdge));
    return 1. - smoothstep(-a,a,distanceToEdge);
  }
`;

const wing = /* glsl */`
  float span = abs(p.z);
  float lead = 8.44 - .675*span;
  float trail = -2.16 - max(0.,span-4.)*.164 - max(0.,span-10.)*.328;
  float chord = max(1.1,lead-trail);
  float aft = (lead - p.x) / chord;
  float rearSpar = (.715 - aft)*chord;
  float leadingEdge = coverage(lead-p.x-.12*chord);
  float flap = coverage(rearSpar);
  float panel = repeatEdge(span-.5,1.24);
  float splice = edge(panel,.009);
  float joint = edge(rearSpar,.023) + edge((aft-.12)*chord,.014);
  float spoiler = max(abs(aft-.619)-.078, max((span-14.)*.4,(4.4-span)*.4));
  joint += edge(spoiler*chord,.012);
  joint += edge(repeatEdge(span-4.5,2.48),.023)*flap;
  float ribs = finishHash(vec3(floor(span/1.24+.1),floor(aft*5.),.1));
  skin = mix(vec3(.59,.64,.67),vec3(.71,.76,.79),flap);
  skin = mix(skin,vec3(.83,.845,.86),leadingEdge);
  skin *= 1. + (ribs-.5)*.064 - coverage(spoiler)*.085;
  steel = mix(.40,.82,flap);
  steel = mix(steel,.96,leadingEdge);
  polish = mix(.37,.19,leadingEdge);
  seam = min(1.,joint + splice*.55 + .23*edge((aft-.36)*chord,.009));
  relief = .00135 * sin(span*5.06) - seam*.0025;
  skin *= 1. - .2*exp(-max(0.,span-2.)*.96);
`;

const fuselage = /* glsl */`
  float side = smoothstep(.6,1.65,abs(p.z));
  float barrel = side * coverage(p.y-3.65);
  float doorX = min(abs(p.x-15.65), abs(p.x+13.72));
  float door = roundedRect(vec2(doorX,p.y-1.25),vec2(.51,1.04),.19);
  float windowX = repeatEdge(p.x+12.321,.8763);
  float windowD = roundedRect(vec2(windowX,p.y-1.54),vec2(.209,.283),.077);
  float row = coverage(abs(p.x-.82)-13.7)*side;
  float stations = repeatEdge(p.x-1.05,1.7526);
  float lap = edge(stations,.006) * barrel;
  float strip = edge(p.y-.92,.021)*side;
  float belt = coverage(abs(p.y-1.54)-.42)*side;
  float reach = coverage(abs(p.x-1.35)-16.7);
  skin = mix(skin, vec3(.012,.066,.132), belt*.93*reach);
  skin = mix(skin, vec3(.70,.78,.82), (strip + edge(p.y-2.,.016)*side)*reach);
  skin = mix(skin,vec3(.72,.76,.78),edge(windowD,.021)*row);
  skin = mix(skin,vec3(.62,.69,.74),edge(door+.023,.025)*side);
  float latch = roundedRect(vec2(doorX-.30,p.y-1.1),vec2(.089,.033),.017);
  float hatch = roundedRect(vec2(abs(p.x-7.8),p.y+.53),vec2(1.18,.56),.12);
  seam = side*(edge(door,.027) + edge(latch,.021) + edge(hatch,.017)) + lap*.28;
  seam += barrel * .15 * edge(repeatEdge(p.y-.8,.74),.008);
  relief = .00082*sin(p.x*7.17) * barrel - seam*.0017;
`;

const turbine = /* glsl */`
  float station = intakeFront - p.x;
  float lip = coverage(station-.27);
  float hot = coverage(3.56-station);
  float seamX = min(abs(station-.28), min(abs(station-1.25), abs(station-3.55)));
  float access = roundedRect(vec2(station-1.85,p.y-intakeY),vec2(.43,.29),.08);
  seam = edge(seamX,.017) + .6*edge(access,.012) + .48*edge(p.y-intakeY+.61,.012);
  skin = mix(vec3(.78,.795,.82), vec3(.29,.30,.32), hot);
  steel = .91;
  polish = mix(.255,.106,lip) + .15*hot;
  relief = -.003*seam + .0009*sin(station*8.);
`;

const glazing = /* glsl */`
  float frame = edge(p.x-20.29,.044) + edge(p.z,.042);
  float pane = finishHash(vec3(floor((p.x+12.759)/.8763),1.,1.));
  skin = mix(vec3(.004,.012,.021), vec3(.031,.068,.099), pane*.7);
  skin = mix(skin, vec3(.28,.33,.36),min(1.,frame)*step(19.,p.x));
  steel = .24;
  polish = .073;
`;

export function skinFor(body: number, name: string) {
  if (body === 2 || body === 24) return wing;
  if ([1,10,13,18].includes(body)) return turbine;
  if (name.includes("glass")) return glazing;
  if (body === 5) return fuselage;
  return "";
}
