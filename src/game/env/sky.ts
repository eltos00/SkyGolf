// 第五層：天空（碧海晴灣全景天空盒 sky.webp，等距柱狀投影 Shader，取代程序化雲）
import { Scene, Mesh, MeshBuilder, ShaderMaterial, Effect, Texture, Vector3 } from '../bjs';

Effect.ShadersStore['skyBoxVertexShader'] = `precision highp float;
attribute vec3 position; uniform mat4 worldViewProjection; varying vec3 vDir;
void main(){ vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore['skyBoxFragmentShader'] = `precision highp float;
varying vec3 vDir; uniform sampler2D skyTex; uniform float uOff; uniform float horizonV; uniform vec3 hazeColor;
void main(){
  vec3 d = normalize(vDir);
  float u = fract(atan(d.x, d.z) / 6.2831853 + uOff);
  float el = asin(clamp(d.y, -1.0, 1.0));
  float v = clamp(horizonV - el / 3.1415927, 0.001, 0.999);
  vec3 c = texture2D(skyTex, vec2(u, v)).rgb;
  // 地平線一帶與場景霧色融合，避免遠方地形與天空接縫
  float h = 1.0 - smoothstep(0.0, 0.09, abs(d.y + 0.004));
  c = mix(c, hazeColor, h * 0.35);
  gl_FragColor = vec4(c, 1.0);
}`;

/** 天空盒圖上太陽位置 u=0.75、仰角約 45°；以 uOff 旋轉使太陽落在 sunDir 反方向 */
const SKY_SUN_U = 0.75;
const SKY_HORIZON_V = 0.506;

export class Sky {
  dome: Mesh; sunDir: Vector3;
  constructor(scene: Scene, sunDir: Vector3, _center: Vector3, haze: { r: number; g: number; b: number }) {
    this.sunDir = sunDir.scale(-1).normalize(); // 指向太陽
    const az = Math.atan2(this.sunDir.x, this.sunDir.z) / (Math.PI * 2);
    const uOff = SKY_SUN_U - az;
    const dome = this.dome = MeshBuilder.CreateSphere('skyDome', { diameter: 7000, segments: 32, sideOrientation: Mesh.BACKSIDE }, scene);
    const sm = new ShaderMaterial('skyBoxMat', scene, { vertex: 'skyBox', fragment: 'skyBox' }, { attributes: ['position'], uniforms: ['worldViewProjection', 'uOff', 'horizonV', 'hazeColor'], samplers: ['skyTex'] });
    // 無 mipmap：避免經度接縫處 mip 跳級產生細線
    const tex = new Texture('env/blue_bay/skybox/sky.webp', scene, true, false, Texture.BILINEAR_SAMPLINGMODE);
    tex.wrapU = Texture.WRAP_ADDRESSMODE; tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    sm.setTexture('skyTex', tex); sm.setFloat('uOff', uOff); sm.setFloat('horizonV', SKY_HORIZON_V);
    sm.setVector3('hazeColor', new Vector3(haze.r, haze.g, haze.b));
    sm.backFaceCulling = false; sm.disableDepthWrite = true;
    dome.material = sm; dome.infiniteDistance = true; dome.isPickable = false; dome.renderingGroupId = 0;
  }
  update(_dt: number) { /* 天空盒為靜態全景 */ }
}
