// Public UI host double only. All plugin consumers, producer processes and HTTP remain real.
class HostClass {}
class Notice { constructor(message){globalThis.__flowdeskTestNotice?.(message);} }
class Component {
  children=[];callbacks=[];loaded=false;
  load(){this.loaded=true;for(const child of this.children)child.load();}
  unload(){for(const child of this.children)child.unload();for(const callback of this.callbacks)callback();this.callbacks=[];this.loaded=false;}
  addChild(child){this.children.push(child);if(this.loaded)child.load();return child;}
  removeChild(child){child.unload();this.children=this.children.filter(value=>value!==child);return child;}
  register(callback){this.callbacks.push(callback);}
}
class MarkdownRenderChild extends Component {
  constructor(containerEl){super();this.containerEl=containerEl;}
  registerDomEvent(element,event,callback,options){
    element.addEventListener(event,callback,options);
    this.register(()=>element.removeEventListener(event,callback,options));
  }
}
class Plugin {
  views = new Map();
  markdownPostProcessors = [];
  async loadData(){return {};}
  registerView(name,factory){this.views.set(name,factory);}
  registerMarkdownPostProcessor(processor){this.markdownPostProcessors.push(processor);return processor;}
  addRibbonIcon(){} addCommand(){} registerEvent(){} addSettingTab(){}
}
class ItemView extends Component {
  constructor(leaf){super();this.leaf=leaf;this.app=leaf.app;this.contentEl=leaf.contentEl;this.containerEl=leaf.contentEl;this.load();}
  // The host calls open() to mount the view, then invokes the plugin's onOpen hook.
  async open() {
    this.leaf.containerEl.appendChild(this.containerEl);
    await this.onOpen?.();
  }
  registerEvent(ref){ if (ref?.e?.offref) this.register(() => ref.e.offref(ref)); }
}
class Modal {
  constructor(app){this.app=app;const Element=app.workspace.getLeavesOfType()[0].view.contentEl.constructor;this.contentEl=new Element('div');this.titleEl=new Element('h2');this.containerEl=new Element('div');this.modalEl=this.containerEl;this.containerEl.appendChild(this.titleEl);this.containerEl.appendChild(this.contentEl);}
  setTitle(title){this.titleEl.setText(title);}
  open(){this.app.activeModal=this;this.onOpen?.();}
  close(){this.onClose?.();if(this.app.activeModal===this)this.app.activeModal=null;}
}
function visibleLabel(value){return value.replace(/&#x([0-9a-f]+);|&#([0-9]+);|&(amp|lt|gt|quot|apos|nbsp);/gi,(entity,hex,decimal,name)=>{
  if(hex||decimal){const point=parseInt(hex??decimal,hex?16:10);return point>0&&point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff)?String.fromCodePoint(point):"\ufffd";}
  return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"}[name.toLowerCase()]??entity;
});}
// Small independent host rendering subset; original text remains available for fidelity assertions.
async function renderMarkdown(app,text,element,source,component){
  app?.observeMarkdownScope?.(component);
  if(app?.markdownDelayBefore)await app.markdownDelayBefore();
  element.setText(text);
  const visible=text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm,"").replace(/`+[^`\n]*`+/g,"").replace(/<!--[\s\S]*?-->/g,"");
  for(const match of visible.matchAll(/(?<![\\!])\[\[([^\]]+)\]\]|(?<![\\!])\[([^\]]+)\]\(([^)]+)\)/g)){
    const wiki=match[1]!==undefined,parts=wiki?match[1].split("|"):[];
    const target=wiki?parts[0]:match[3].replace(/^<|>$/g,"");
    element.createEl("a",{text:visibleLabel(wiki?(parts[1]??parts[0]):match[2]),attr:{href:target,...(wiki?{"data-href":target}:{} )}});
  }
  if(app?.markdownDelay)await app.markdownDelay();
}
class TFile { static [Symbol.hasInstance](value){return !!value && typeof value.path==='string' && typeof value.extension==='string';} constructor(path){this.path=path;this.extension='md';} }
class TFolder { static [Symbol.hasInstance](value){return !!value && Array.isArray(value.children);} }
class FileSystemAdapter { static [Symbol.hasInstance](value){return !!value && typeof value.getBasePath==='function';} }
module.exports = {
  App: HostClass, Component, ItemView, MarkdownRenderer: { render:renderMarkdown }, MarkdownView: HostClass,
  FileSystemAdapter, MarkdownRenderChild, Modal, Notice, Plugin, PluginSettingTab: HostClass,
  Setting: HostClass, TFile, TFolder, WorkspaceLeaf: HostClass, setIcon() {},
  parseLinktext(value){const index=value.indexOf("#");return index<0?{path:value,subpath:""}:{path:value.slice(0,index),subpath:value.slice(index)};},
};
