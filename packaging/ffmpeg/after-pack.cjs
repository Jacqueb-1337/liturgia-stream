'use strict';
const path=require('node:path');
const verify=require('./verify.cjs');
module.exports=async function(ctx){
 const dir=ctx.electronPlatformName==='darwin'?path.join(ctx.appOutDir,ctx.packager.appInfo.productFilename+'.app','Contents','Resources','ffmpeg'):path.join(ctx.appOutDir,'resources','ffmpeg');
 verify(dir);
};
