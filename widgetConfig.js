(function(root,factory){const api=factory(typeof module==="object"&&module.exports?require("./obs/designer/design"):root.WidgetDesign);if(typeof module==='object'&&module.exports)module.exports=api;else root.widgetConfig=api;})(globalThis,(Design)=>{
const kinds=['timer','lowerthird','alert'],animations=['fade','slide-up','slide-down','scale','none'];
const layouts={timer:[0,0,1,1],lowerthird:[.06,.74,.88,.22],alert:[.18,.24,.64,.28]};
const fonts=['Sans','Arial','Segoe UI','Roboto','Georgia','Times New Roman','Verdana','Tahoma','Courier New','Monospace','Serif'];
const defaults={timer:{seconds:'60',title:'',subtitle:''},lowerthird:{name:'',title:'',primary:'#1a1a2e',secondary:'#0f3460',accent:'#e94560',text:'#ffffff',textsecondary:'#b8bcc8',animation:'slide',theme:'default',position:'bottomleft',style:'1',timeout:'',boxAlign:'center'},alert:{title:'',color:'#380848',boxAlign:'center'}};
function normalize(w){w=w||{};const kind=kinds.includes(w.kind)?w.kind:'timer',params={...defaults[kind],font:'Sans'};for(const key of Object.keys(params))if(w.params?.[key]!=null)params[key]=String(w.params[key]).slice(0,500);
 if(!fonts.includes(params.font))params.font='Sans';
 const n=(x,f)=>Number.isFinite(Number(x))?Math.max(0,Math.min(1,Number(x))):f;const [x,y,width,height]=layouts[kind],l=w.layout||{};
 const design=Design.normalize(w.design,kind);return {design,mode:w.mode==='independent'?'independent':'follow',kind,params,layout:{x:n(l.x,x),y:n(l.y,y),w:Math.max(.05,n(l.w,width)),h:Math.max(.05,n(l.h,height))},shown:w.shown!==false,entry:animations.includes(w.entry)?w.entry:'fade',exit:animations.includes(w.exit)?w.exit:'fade',revision:Number.isSafeInteger(w.revision)?w.revision:0};}
return {normalize,defaults,layouts,animations,kinds,fonts};
});