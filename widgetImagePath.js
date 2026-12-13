const path=require('path'),{pathToFileURL}=require('url');
function managed(file,userData){
 if(typeof file!=='string'||!path.isAbsolute(file))return false;
 const rel=path.relative(path.resolve(userData,'widget-backgrounds'),path.resolve(file));
 return /^[0-9a-f-]{36}\.png$/i.test(rel);
}
function url(file,userData){return managed(file,userData)?pathToFileURL(file).href:'';}
module.exports={managed,url};