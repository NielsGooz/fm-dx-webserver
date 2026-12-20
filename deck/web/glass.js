/** Reeded tuner glass with the live spectrum as lamps behind it. One full-screen triangle, WebGL2. */
// The lower part shows the stations of the band scan, in the same light.
// From BingBong, https://github.com/NielsGooz/BingBong, MIT, Copyright (c) 2026 Gooz.

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 res;uniform float time,power,needle,onair,flute;uniform vec3 lamp;uniform sampler2D spec,band;uniform float split;
out vec4 frag;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  vec2 uv=gl_FragCoord.xy/res;
  float n=res.x/flute;
  float cell=fract(uv.x*n)-.5;
  // Each flute is a small lens: it bends what is behind it and shows it squeezed.
  float x=uv.x+cell*(1.6+3.*cell*cell)/n*2.4;
  float y=max((uv.y-split)/(1.-split),0.);
  float aspect=res.x/(res.y*(1.-split));
  float d=abs(x-needle);
  // Bass sits at the needle, treble runs out to both sides.
  float f=texture(spec,vec2(clamp(pow(d*1.25,.85),0.,1.),.5)).r;
  float edge=smoothstep(1.05,.0,d);
  float h=f*f*.95*edge;
  float above=max(y-h,0.);
  float column=exp(-above*9.)*(f*.95+.03);
  float body=column*mix(.35,1.,smoothstep(0.,.5,y+.25));
  float pool=exp(-pow(d*aspect*.62,2.))*exp(-y*2.1)*.55;
  float spill=exp(-d*3.2)*.16;
  float drift=noise(vec2(x*5.+time*.07,uv.y*2.-time*.11));
  float light=(body*1.15+pool+spill)*(.72+.5*drift);
  if(uv.y<split){
    // The stations shine up from the edge. What the music lights above runs out downwards.
    float b=uv.y/split;
    float s=texture(band,vec2(uv.x+cell*.5/n,.5)).r;
    float tall=s*.74;
    float beam=exp(-max(b-tall,0.)*13.)*s*1.25*mix(.5,1.,smoothstep(0.,max(tall,.05),b));
    light=light*exp((b-1.)*2.8)+(beam+.035*(1.-b))*(.8+.35*drift);
  }
  vec3 tint=mix(lamp,vec3(1.,.07,.03),onair);
  // Soft shoulder: loud music saturates the lamp, it never bleaches the glass.
  light=1.-exp(-light*1.15);
  vec3 hot=mix(tint,vec3(1.,.96,.9),smoothstep(.5,.95,light)*.5);
  vec3 col=hot*light*.92;
  // Complementary cool falloff keeps the dark end from going grey.
  col+=mix(tint,vec3(.12,.2,.42),.75)*.05*(1.-y*.5);
  col*=power;
  float ridge=1.-smoothstep(.34,.5,abs(cell));
  col*=.62+.38*ridge;
  col+=(.012+light*.1*power)*smoothstep(.30,.02,abs(cell+.22));
  col*=mix(.42,1.,smoothstep(1.02,.35,y));
  col+=smoothstep(.985,1.,uv.y)*.05;
  col+=(hash(gl_FragCoord.xy+fract(time)*91.)-.5)*.022;
  frag=vec4(pow(max(col+vec3(.013,.014,.018),0.),vec3(.86)),1.);
}`;

export function createGlass(canvas, bandLevel) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null; // The CSS background of the glass stays visible.
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const at = (n) => gl.getUniformLocation(program, n);
  const u = { res: at("res"), time: at("time"), power: at("power"), needle: at("needle"), onair: at("onair"), flute: at("flute"), lamp: at("lamp"), split: at("split") };
  gl.uniform1i(at("band"), 1);

  const BINS = 96;
  const bars = new Uint8Array(BINS);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  for (const unit of [gl.TEXTURE1, gl.TEXTURE0]) {
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  let scale = 1;
  const fit = () => {
    scale = Math.min(devicePixelRatio, 1.5);
    canvas.width = Math.max(1, canvas.clientWidth * scale);
    canvas.height = Math.max(1, canvas.clientHeight * scale);
  };
  const watch = new ResizeObserver(fit);
  watch.observe(canvas);

  return {
    /** The band from left to right, from 0 to 1. */
    band(levels) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, levels.length, 1, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(levels, (v) => 255 * v));
      gl.activeTexture(gl.TEXTURE0);
    },
    draw(f) {
      for (let i = 0; i < BINS; i++) {
        // Log-spaced, 40 Hz to 14 kHz.
        bars[i] = 255 * bandLevel(40 * 350 ** (i / BINS), 40 * 350 ** ((i + 1) / BINS));
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BINS, 1, 0, gl.RED, gl.UNSIGNED_BYTE, bars);
      gl.uniform2f(u.res, canvas.width, canvas.height);
      gl.uniform1f(u.time, f.time % 1000);
      gl.uniform1f(u.power, f.power);
      gl.uniform1f(u.needle, f.needle);
      gl.uniform1f(u.split, f.split);
      gl.uniform1f(u.onair, f.onair);
      gl.uniform1f(u.flute, 15 * scale);
      gl.uniform3fv(u.lamp, f.lamp);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    destroy: () => watch.disconnect(),
  };
}
