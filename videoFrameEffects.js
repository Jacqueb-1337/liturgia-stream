(() => {
'use strict';
const api=window.streamVideoEffects,states=new Map();
const canvas=()=>document.createElement('canvas');
const resize=(c,w,h)=>{if(c.width!==w||c.height!==h){c.width=w;c.height=h;}return c;};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const surface=canvas();let gl=null;
let shader=null,tex=null,lutTex=null,uniforms={},lutKey=null;
const vertex='#version 300 es\nin vec2 pos;out vec2 uv;void main(){uv=vec2((pos.x+1.0)*.5,(1.0-pos.y)*.5);gl_Position=vec4(pos,0,1);}';
const fragment=`#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;out vec4 outColor;
uniform sampler2D src;uniform sampler3D lut;
uniform int mode;uniform vec2 px;uniform vec4 p;uniform mat3 inverseProjection;uniform vec3 keyColor,domainMin,domainMax;
vec4 at(vec2 q){return texture(src,clamp(q,0.0,1.0));}
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main(){
 vec4 c=at(uv);vec3 rgb=c.rgb;
 if(mode==1){rgb*=vec3(1.0+p.x*.35,1.0+p.y*.25,1.0-p.x*.35);}
 if(mode==2){vec3 n=at(uv+vec2(px.x,0)).rgb+at(uv-vec2(px.x,0)).rgb+at(uv+vec2(0,px.y)).rgb+at(uv-vec2(0,px.y)).rgb;rgb+=p.x*(rgb-n*.25)*2.0;}
 if(mode==3){vec3 sum=rgb;float wt=1.0;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){if(x==0&&y==0)continue;vec3 n=at(uv+vec2(float(x),float(y))*px).rgb;float w=exp(-dot(n-rgb,n-rgb)/(0.002+p.x*.025))*exp(-float(x*x+y*y)*.3);sum+=n*w;wt+=w;}rgb=mix(rgb,sum/wt,p.x);}
 if(mode==4){rgb=pow(max(rgb,0.0),vec3(1.0/max(.05,p.x)));}
 if(mode==5){vec3 mid=clamp(vec3(p.y,p.z,p.w)+p.x-.5,.01,.99);rgb=mix(2.0*rgb*mid,mid+(rgb-.5)*2.0*(1.0-mid),step(vec3(.5),rgb));}
 if(mode==6){vec3 k=normalize(keyColor+vec3(.0001));float d=length(normalize(rgb+vec3(.0001))-k);float a=smoothstep(p.x*.6,p.x*.6+max(.01,p.y*.5),d);float excess=max(0.0,dot(rgb,k)-dot(rgb,vec3(.57735)));rgb-=k*excess*(1.0-a)*p.z;c.a*=a;}
 if(mode==7){float n=p.y;vec3 q=clamp((rgb-domainMin)/(domainMax-domainMin),0.0,1.0);rgb=mix(rgb,texture(lut,(q*(n-1.0)+.5)/n).rgb,p.x);}
 if(mode==8){vec2 q=uv-.5;float r=dot(q,q);q*=1.0+p.x*.9*r;vec2 s=q+.5;c=(any(lessThan(s,vec2(0)))||any(greaterThan(s,vec2(1))))?vec4(0,0,0,1):at(s);rgb=c.rgb;}
 if(mode==9){rgb*=p.x;}
 if(mode==10){rgb-=p.x*max(rgb-vec3(.5),0.0)*.8;}
 if(mode==11){float v=smoothstep(.15,.71,length(uv-.5));rgb*=1.0-v*p.x;}
 if(mode==12){vec3 q=inverseProjection*vec3(uv-.5,1.0);vec2 s=q.xy/q.z+.5;if(q.z<=0.0||any(lessThan(s,vec2(0)))||any(greaterThan(s,vec2(1)))){outColor=vec4(0);return;}c=at(s);rgb=c.rgb;}
 outColor=vec4(clamp(rgb,0.0,1.0),c.a);
}`;
function init(){
 if(!gl)gl=surface.getContext('webgl2',{alpha:true,premultipliedAlpha:false,preserveDrawingBuffer:true,antialias:false});
 if(!gl||gl.isContextLost())throw Error('WebGL2 unavailable for advanced video effects');
 if(shader)return;
 const compile=(type,code)=>{const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
 const v=compile(gl.VERTEX_SHADER,vertex),f=compile(gl.FRAGMENT_SHADER,fragment);shader=gl.createProgram();gl.attachShader(shader,v);gl.attachShader(shader,f);gl.linkProgram(shader);gl.deleteShader(v);gl.deleteShader(f);if(!gl.getProgramParameter(shader,gl.LINK_STATUS)){const log=gl.getProgramInfoLog(shader);gl.deleteProgram(shader);shader=null;throw Error(log);}
 gl.useProgram(shader);const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);const loc=gl.getAttribLocation(shader,'pos');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
 for(const k of ['src','lut','mode','px','p','keyColor','domainMin','domainMax','inverseProjection'])uniforms[k]=gl.getUniformLocation(shader,k);
 tex=gl.createTexture();lutTex=gl.createTexture();gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,lutTex);gl.texStorage3D(gl.TEXTURE_3D,1,gl.RGB8,2,2,2);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
 gl.uniform1i(uniforms.src,0);gl.uniform1i(uniforms.lut,1);
}
surface.addEventListener('webglcontextlost',e=>{e.preventDefault();shader=null;lutKey=null;});surface.addEventListener('webglcontextrestored',()=>{shader=null;lutKey=null;});
function gpu(input,dest,mode,p,key=[0,1,0],lut=null,matrix=null){
 init();resize(surface,dest.width,dest.height);gl.viewport(0,0,surface.width,surface.height);gl.useProgram(shader);
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,input);
 if(lut&&lut.data!==lutKey){gl.activeTexture(gl.TEXTURE1);gl.deleteTexture(lutTex);lutTex=gl.createTexture();gl.bindTexture(gl.TEXTURE_3D,lutTex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);const bytes=Uint8Array.from(atob(lut.data),x=>x.charCodeAt(0));gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,lut.size,lut.size,lut.size,0,gl.RGB,gl.UNSIGNED_BYTE,bytes);gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,axis,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);lutKey=lut.data;}
 if(matrix)gl.uniformMatrix3fv(uniforms.inverseProjection,false,new Float32Array([matrix[0],matrix[3],matrix[6],matrix[1],matrix[4],matrix[7],matrix[2],matrix[5],matrix[8]]));
 gl.uniform1i(uniforms.mode,mode);gl.uniform2f(uniforms.px,1/dest.width,1/dest.height);gl.uniform4fv(uniforms.p,p);gl.uniform3fv(uniforms.keyColor,key);gl.uniform3fv(uniforms.domainMin,lut?.min||[0,0,0]);gl.uniform3fv(uniforms.domainMax,lut?.max||[1,1,1]);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
 const ctx=dest.getContext('2d');ctx.clearRect(0,0,dest.width,dest.height);ctx.drawImage(surface,0,0);
}
function small(input,state){
 const c=state.small||(state.small=canvas());resize(c,64,36);const ctx=c.getContext('2d',{willReadFrequently:true});ctx.clearRect(0,0,64,36);ctx.drawImage(input,0,0,64,36);const b=ctx.getImageData(0,0,64,36).data;const out=new Float32Array(64*36);for(let i=0;i<out.length;i++)out[i]=(.2126*b[i*4]+.7152*b[i*4+1]+.0722*b[i*4+2])/255;return out;
}
function motion(current,previous){
 let best=Infinity,bx=0,by=0;
 for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){let err=0;for(let y=6;y<30;y+=2)for(let x=6;x<58;x+=2){const d=current[y*64+x]-previous[(y-dy)*64+x-dx];err+=Math.abs(d);}err+=.025*(Math.abs(dx)+Math.abs(dy));if(err<best){best=err;bx=dx;by=dy;}}
 return best>55?[0,0]:[bx,by];
}
function delay(input,dest,state,ms,now){
 const c=dest.getContext('2d'),w=dest.width,h=dest.height;
 if(!ms){c.drawImage(input,0,0,w,h);return;}
 const count=Math.ceil(ms/40)+3,scale=Math.min(1,Math.sqrt((16*1024*1024)/(count*w*h*4)));
 const bw=Math.max(1,Math.floor(w*scale)),bh=Math.max(1,Math.floor(h*scale));
 if(state.ms!==ms||state.w!==bw||state.h!==bh){state.frames=[];state.ms=ms;state.w=bw;state.h=bh;}
 const frames=state.frames||(state.frames=[]);if(!frames.length||now-frames[frames.length-1].t>=40){const f=frames.length>=count?frames.shift():{c:canvas()};resize(f.c,bw,bh);const x=f.c.getContext('2d');x.clearRect(0,0,bw,bh);x.drawImage(input,0,0,bw,bh);f.t=now;frames.push(f);}
 const frame=frames.findLast(f=>f.t<=now-ms)||frames[0];c.drawImage(frame.c,0,0,w,h);
}
function process(id,source,chain,force=false,target=null){
 if(!source||!(api.advanced(chain)||(force&&api.filter(chain)!=='none')))return source;
 const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;if(!w||!h)return source;
 let s=states.get(id);if(!s){s={a:canvas(),b:canvas(),output:canvas(),effects:new Map()};states.set(id,s);}
 const now=performance.now(),signature=chain;const targetRatio=target?.width>0&&target?.height>0?target.width/target.height:0;
 if(s.source===source&&s.signature===signature&&s.targetRatio===targetRatio&&s.time===(source.currentTime??source.streamFxVersion)&&now-s.last<40)return s.error?source:s.output;
 if(s.source!==source){if(s.source?.srcObject!==source.srcObject||!source.srcObject)s.effects.clear();s.source=source;}
 s.signature=signature;s.targetRatio=targetRatio;s.time=source.currentTime??source.streamFxVersion;s.last=now;
 const scale=Math.min(1,1920/w,1080/h);let width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
 let input=source,dest=s.a;const active=new Set();let delayCount=0;
 try{
 for(const f of chain){if(!api.active(f))continue;if(f.type==='crop'&&f.mode!=='mask'&&targetRatio>0){const scale=Math.min(1,1920/w,1080/h),maxW=Math.max(1,Math.round(w*scale)),maxH=Math.max(1,Math.round(h*scale));if(maxW/maxH>targetRatio){width=Math.max(1,Math.round(maxH*targetRatio));height=maxH;}else{width=maxW;height=Math.max(1,Math.round(maxW/targetRatio));}}resize(dest,width,height);const n=f.value/100,c=dest.getContext('2d');c.clearRect(0,0,width,height);
 let e=s.effects.get(f.id);if(!e){e={};s.effects.set(f.id,e);}active.add(f.id);
 const basic=api.types[f.type][7];if(basic){c.filter=api.filter([f]);c.drawImage(input,0,0,width,height);c.filter='none';}
 else switch(f.type){
 case 'whiteBalance':gpu(input,dest,1,[n,f.tint/100,0,0]);break;
 case 'sharpen':gpu(input,dest,2,[n,0,0,0]);break;
 case 'denoise':gpu(input,dest,3,[n,0,0,0]);break;
 case 'gamma':gpu(input,dest,4,[f.value,0,0,0]);break;
 case 'curves':gpu(input,dest,5,[n,f.red/100,f.green/100,f.blue/100]);break;
 case 'chroma':gpu(input,dest,6,[n,f.softness/100,f.spill/100,0],f.color.slice(1).match(/../g).map(x=>parseInt(x,16)/255));break;
 case 'lut':if(!f.lut)continue;gpu(input,dest,7,[n,f.lut.size,0,0],[0,1,0],f.lut);break;
 case 'lens':gpu(input,dest,8,[n,0,0,0]);break;
 case 'crop':case 'pan':case 'zoom':case 'position':case 'aspect':{
  const sw=input.videoWidth||input.naturalWidth||input.width,sh=input.videoHeight||input.naturalHeight||input.height;
  const pan=f.type==='crop'?chain.find(x=>x.type==='pan'&&x.cropId===f.id):null;
  const {src,dst}=api.framing(f,sw,sh,width,height,pan);
  c.drawImage(input,src.x,src.y,src.w,src.h,dst.x,dst.y,dst.w,dst.h);break;
 }
 case 'perspective':gpu(input,dest,12,[0,0,0,0],[0,1,0],null,api.invertMatrix(api.perspectiveMatrix(f,width/height)));break;
 case 'transform':{const rad=f.value*Math.PI/180,cs=Math.abs(Math.cos(rad)),sn=Math.abs(Math.sin(rad)),k=Math.min(width/(width*cs+height*sn),height/(width*sn+height*cs));c.save();c.translate(width/2,height/2);c.rotate(rad);c.scale((f.flipX?-1:1)*k,(f.flipY?-1:1)*k);c.drawImage(input,-width/2,-height/2,width,height);c.restore();break;}
 case 'stabilize':{const cur=small(input,e),delta=e.prev?motion(cur,e.prev):[0,0];e.prev=cur;e.x=clamp((e.x||0)*.9+delta[0]/64,-.08,.08);e.y=clamp((e.y||0)*.9+delta[1]/36,-.08,.08);const z=1+.18*n;c.drawImage(input,(1-z)*width/2-e.x*n*width,(1-z)*height/2-e.y*n*height,width*z,height*z);break;}
 case 'delay':if(++delayCount>1){c.drawImage(input,0,0,width,height);break;}delay(input,dest,e,f.value,now);break;
 case 'exposure':{const q=small(input,e),avg=q.reduce((sum,x)=>sum+x,0)/q.length,target=f.target/100;const gain=clamp(target/Math.max(.08,avg),.5,2.5);e.gain=e.gain===undefined?1:e.gain*.92+gain*.08;gpu(input,dest,9,[1+(e.gain-1)*n,0,0,0]);break;}
 case 'highlights':gpu(input,dest,10,[n,0,0,0]);break;
 case 'vignette':gpu(input,dest,11,[n,0,0,0]);break;
 default:continue;
 }
 input=dest;dest=dest===s.a?s.b:s.a;
 }
 for(const k of s.effects.keys())if(!active.has(k))s.effects.delete(k);
 resize(s.output,width,height);const out=s.output.getContext('2d');out.clearRect(0,0,width,height);out.drawImage(input,0,0,width,height);s.output.streamFxVersion=(s.output.streamFxVersion||0)+1;s.error='';return s.output;
 }catch(error){if(s.error!==error.message){console.warn('Video FX bypassed:',id,error.message);const msg=document.getElementById('video-message');if(msg)msg.textContent='Advanced video effects bypassed: '+error.message;}s.error=error.message;s.effects.clear();return source;}
}
function prune(){const now=performance.now();for(const [id,s] of states)if(now-s.last>2000)states.delete(id);}
setInterval(prune,1000);
window.videoFrameEffects={process,error:id=>states.get(id)?.error||'',prune};
})();
