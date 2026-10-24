import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { parse, compileScript } from '@vue/compiler-sfc';
import * as Vue from 'vue';
const storage = new Map();
const localStorage = {getItem: k => storage.get(k) ?? null, setItem:(k,v) => storage.set(k,v), removeItem:k=>storage.delete(k)};
const hooks=[];
const context = vm.createContext({console, localStorage, sessionStorage: localStorage, window:{localStorage, addEventListener(){}, removeEventListener(){}}, document:{addEventListener(){}, removeEventListener(){}}, navigator:{}, setTimeout,clearTimeout,setInterval,clearInterval, Blob, URL, AbortController});
const synthetic = exports => new vm.SyntheticModule(Object.keys(exports), function(){for(const [k,v] of Object.entries(exports)) this.setExport(k,v);}, {context});
const tokenStore = {gameTokens:[],gameData:{}, selectedToken:null, getValidGroupTokenIds:()=>[], getWebSocketStatus:()=> 'disconnected'};
const mocks = {
  vue: synthetic({...Vue,onMounted:fn=>hooks.push(fn),onBeforeUnmount:()=>{}}),
  'naive-ui': synthetic({useMessage:()=>({success(){},error(){},warning(){},info(){}}),useDialog:()=>({})}),
  'vue-router':synthetic({useRouter:()=>({push(){}})}),
  '@/stores/tokenStore':synthetic({useTokenStore:()=>tokenStore,gameTokens:Vue.ref([]),tokenGroups:Vue.ref([])}),
  '@/stores/events/index.ts':synthetic({$emit(){}}),
  '@/utils/dailyTaskRunner':synthetic({DailyTaskRunner:class{}}),
  '@/utils/studyQuestionsFromJSON.js':synthetic({preloadQuestions(){}}),
  '@/stores/gameRoles':synthetic({useGameRolesStore:()=>({gameRoles:[],fetchGameRoles:async()=>{}})}),
  '@/stores/localTokenManager':synthetic({useLocalTokenStore:()=>({})}),
  '@/stores/auth':synthetic({useAuthStore:()=>({})}),
  '@/components/Daily/DailyTaskCard.vue':synthetic({default:{}}),
};
const cache=new Map();
async function getModule(specifier,parent=path.join(process.cwd(),'entry.js')) {
  if(mocks[specifier]) return mocks[specifier];
  if(!specifier.startsWith('.') && !specifier.startsWith('@/') && !path.isAbsolute(specifier)) {
    if(!cache.has(specifier)) cache.set(specifier,synthetic(await import(specifier)));
    return cache.get(specifier);
  }
  let file=specifier.startsWith('@/') ? path.resolve('src',specifier.slice(2)) : path.resolve(path.dirname(parent),specifier);
  if(!fs.existsSync(file)) {for(const suffix of ['.js','.ts','/index.js']) if(fs.existsSync(file+suffix)){file+=suffix;break;}}
  if(fs.statSync(file).isDirectory()) file=path.join(file,"index.js"); if(cache.has(file))return cache.get(file);
  let source=fs.readFileSync(file,'utf8');
  if(file.endsWith('.vue')) source=compileScript(parse(source).descriptor,{id:'smoke',inlineTemplate:true}).content;
  if(file.endsWith('.ts')) {const ts=await import('typescript');source=ts.transpile(source,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext});}
  const mod = new vm.SourceTextModule(source,{context,identifier:file});cache.set(file,mod);
  await mod.link(child=>getModule(child,file));return mod;
}
for(const file of ['src/views/BatchDailyTasks.vue','src/views/DailyTasks.vue']) {
  const mod=await getModule(path.resolve(file)); await mod.evaluate();
  try { const exposed=mod.namespace.default.setup({}, {expose(){}}); console.log('PASS setup',file,typeof exposed); const html=await (await import('@vue/server-renderer')).renderToString(Vue.createSSRApp(mod.namespace.default)); console.log('PASS render',file,html.length);}
  catch(e){ console.error('FAIL setup',file,e.stack); process.exitCode=1;}
}
process.exit(process.exitCode??0);
