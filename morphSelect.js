(() => {
'use strict';
const states=new Map(),skip=new Set(['audio-device','video-device','restream-title-target']);
let sequence=0;
function attach(select){
 if(states.has(select)||skip.has(select.id)||select.multiple||select.size>1)return;
 const id='morph-choice-'+(++sequence),button=document.createElement('button'),text=document.createElement('span'),icon=document.createElement('i');
 const label=select.getAttribute('aria-label')||select.labels?.[0]?.textContent.trim()||select.id||'Choose option';
 button.type='button';button.id=id;button.className='button secondary morph-select';button.setAttribute('aria-label',label);button.setAttribute('aria-haspopup','menu');icon.className='fa-solid fa-chevron-down';icon.setAttribute('aria-hidden','true');button.append(text,icon);
 select.classList.add('morph-select-native');select.after(button);
 let menu;
 function sync(){text.textContent=select.selectedOptions[0]?.label||'Choose option';button.disabled=select.disabled||!select.options.length;button.hidden=select.hidden;button.title=text.textContent;if(button.disabled||button.hidden)menu?.close(true);}
 const choose=index=>{if(select.disabled)return;const option=select.options[Number(index)];if(!option||option.disabled||option.parentElement?.disabled)return;select.selectedIndex=Number(index);select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));sync();};
 menu=window.createSourceAddMenu(button,choose,{id:id+'-menu',label,matchAnchor:true,width:()=>Math.max(240,button.offsetWidth),options:()=>[...select.options].flatMap((o,i)=>o.disabled||o.parentElement?.disabled?[]:[[String(i),o.label,o.selected?'check':'circle']])});
 const change=()=>sync();select.addEventListener('change',change);
 const labels=[...select.labels].filter(l=>l.htmlFor===select.id&&select.id);for(const l of labels)l.htmlFor=id;
 const props=['value','selectedIndex'];for(const name of props){const d=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,name);Object.defineProperty(select,name,{configurable:true,get(){return d.get.call(this);},set(v){d.set.call(this,v);sync();}});}
 const observer=new MutationObserver(()=>{sync();if(menu.isOpen())menu.refresh();});observer.observe(select,{attributes:true,childList:true,subtree:true,characterData:true});
 const form=select.form,reset=()=>queueMicrotask(sync);form?.addEventListener('reset',reset);
 states.set(select,{button,dispose(){observer.disconnect();menu.destroy();button.remove();select.classList.remove('morph-select-native');select.removeEventListener('change',change);form?.removeEventListener('reset',reset);for(const name of props)delete select[name];for(const l of labels)if(l.htmlFor===id)l.htmlFor=select.id;}});
 sync();
}
function scan(node){if(node.nodeType!==1)return;if(node.matches('select'))attach(node);for(const select of node.querySelectorAll('select'))attach(select);}
function start(){scan(document.body);new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)scan(node);for(const [select,state] of states)if(!select.isConnected||state.button.parentNode!==select.parentNode){state.dispose();states.delete(select);if(select.isConnected)attach(select);}}).observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
