'use strict';
const fs=require('fs/promises');
const path=require('path');
const crypto=require('crypto');
const {promisify}=require('util');
const net=require('net');
const forge=require('node-forge');
const generateKeyPair=promisify(crypto.generateKeyPair);
const pki=forge.pki;
const serial=()=> '01'+crypto.randomBytes(15).toString('hex');
async function keys(){const {publicKey,privateKey}=await generateKeyPair('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});return {publicKey:pki.publicKeyFromPem(publicKey),privateKey:pki.privateKeyFromPem(privateKey),pem:privateKey};}
function certBase(k,days){const c=pki.createCertificate();c.publicKey=k.publicKey;c.serialNumber=serial();c.validity.notBefore=new Date(Date.now()-5*60000);c.validity.notAfter=new Date(Date.now()+days*86400000);return c;}
async function createLocalCertificate(directory,host){
 if(!(net.isIP(host)===4||/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(host)))throw Error('Invalid camera hostname');
 const [rootKeys,leafKeys]=await Promise.all([keys(),keys()]);
 const root=certBase(rootKeys,400),leaf=certBase(leafKeys,365);
 const rootName=[{name:'commonName',value:'Liturgia Stream Camera '+crypto.randomBytes(4).toString('hex')}];
 root.setSubject(rootName);root.setIssuer(rootName);root.setExtensions([{name:'basicConstraints',cA:true,pathLenConstraint:0,critical:true},{name:'keyUsage',keyCertSign:true,cRLSign:true,critical:true},{name:'subjectKeyIdentifier'}]);root.sign(rootKeys.privateKey,forge.md.sha256.create());
 leaf.setSubject([{name:'commonName',value:host}]);leaf.setIssuer(rootName);leaf.setExtensions([{name:'basicConstraints',cA:false,critical:true},{name:'keyUsage',digitalSignature:true,keyEncipherment:true,critical:true},{name:'extKeyUsage',serverAuth:true},{name:'subjectAltName',altNames:[net.isIP(host)?{type:7,ip:host}:{type:2,value:host}]},{name:'subjectKeyIdentifier'}]);leaf.sign(rootKeys.privateKey,forge.md.sha256.create());
 const rootPem=pki.certificateToPem(root),leafPem=pki.certificateToPem(leaf),x=new crypto.X509Certificate(rootPem);
 const dir=path.join(directory,'wireless-cert-'+crypto.randomUUID());await fs.mkdir(dir,{recursive:true,mode:0o700});
 const cert=path.join(dir,'server.pem'),key=path.join(dir,'server-key.pem'),ca=path.join(dir,'liturgia-camera-root.cer');
 await Promise.all([fs.writeFile(cert,leafPem+rootPem,{mode:0o600}),fs.writeFile(key,leafKeys.pem,{mode:0o600}),fs.writeFile(ca,x.raw,{mode:0o600})]);
 // Intentionally never save the CA private key: the installed root cannot be
 // used to issue further certificates if the Stream machine is compromised.
 return {cert,key,ca,fingerprint:x.fingerprint256,expires:leaf.validity.notAfter.toISOString()};
}
function inspectCertificate(pem,host){const x=new crypto.X509Certificate(pem);const match=net.isIP(host)?x.checkIP(host):x.checkHost(host);if(!match)throw Error('Certificate does not match '+host);if(Date.parse(x.validFrom)>Date.now()||Date.parse(x.validTo)<=Date.now())throw Error('Certificate is expired or not yet valid');return new Date(x.validTo).toISOString();}
module.exports={createLocalCertificate,inspectCertificate};
