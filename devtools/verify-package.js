'use strict';
const fs=require('fs');
const path=require('path');
const asar=require('@electron/asar');
const stagingDir=process.env.LITURGIA_STREAM_PACKAGE_DIR ||
  path.join(__dirname,'..','..','liturgia-stream-multistream-build');
const archive=path.join(stagingDir,'win-unpacked','resources','app.asar');
const installer=path.join(stagingDir,'liturgia-stream.exe');
if(!fs.existsSync(archive)||!fs.existsSync(installer)) throw new Error('Installer or asar missing');
for (const file of ['multiOutputManager.js','renderer.js','index.html','styles.css','main.js','preload.js','facebookProducerController.js','facebookProducerRecovery.js']) {
  const original=fs.readFileSync(path.join(__dirname,'..',file));
  const packaged=asar.extractFile(archive,file);
  if (!original.equals(packaged)) throw new Error('Installer code mismatch: '+file);
  console.log('MATCH',file,packaged.length);
}
console.log('Installer bytes:',fs.statSync(installer).size);
