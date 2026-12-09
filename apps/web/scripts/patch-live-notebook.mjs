import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,join,basename,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
const [baseline,output]=process.argv.slice(2).map(p=>resolve(p));
if(!baseline||!output||baseline===output)throw Error('Provide baseline script and separate output directory');
const script=await readFile(baseline,'utf8');
const digest=s=>createHash('sha256').update(s).digest('hex');
const expected='d07fae4c1a1ac3455eb24e3bec1676843d1c55937eecd52967ec8d1959d3d3b7';
if(digest(script)!==expected)throw Error('Unrecognized production release');
const original='(0,W.jsx)(Su,{client:e,workspace:e,account:t},t.id)';
const mount=script.lastIndexOf('{let e=nu();(0,Ml.createRoot)');
if(mount<0||script.split(original).length!==2)throw Error('Unrecognized production mount');
const readerBundle = await build({
  configFile: false,
  base: './',
  logLevel: 'error',
  build: {
    write: false,
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: fileURLToPath(new URL('../src/itinerary-files.ts', import.meta.url)),
      preserveEntrySignatures: 'strict',
    },
  },
});
const reader = readerBundle.output.find(item => item.type === 'chunk' && item.isEntry);
if (!reader) throw Error('Missing document reader entry');
const readerSource = './itinerary-files.ts';

const [bundle] = await build({
  configFile: false,
  logLevel: 'error',
  define: {'process.env.NODE_ENV': JSON.stringify('production')},
  build: {
    write: false,
    minify: false,
    cssMinify: false,
    lib: {
      entry: fileURLToPath(new URL('../src/notebook-workspace.tsx', import.meta.url)),
      name: 'TravelMasterNotebook',
      formats: ['iife'],
    },
    rolldownOptions: {
      external: ['react', 'react-dom', 'react/jsx-runtime', readerSource],
      output: {
        globals: { react: 'ReleaseReact', 'react-dom': 'ReleaseReactDOM', 'react/jsx-runtime': 'ReleaseReactJSX' },
      },
    },
  },
});
const js=bundle.output.find(x=>x.type==='chunk');const css=bundle.output.find(x=>x.type==='asset'&&x.fileName.endsWith('.css'));
if(!js||!css)throw Error('Missing workspace output');
const readerImport = `import(${JSON.stringify(readerSource)})`;
if (!js.code.includes(readerImport)) throw Error('Missing lazy document reader import');
const notebookCode = js.code.replaceAll(readerImport, `import(${JSON.stringify('./' + basename(reader.fileName))})`);
const adapter=`\nconst releaseNotebook=(function(ReleaseReact,ReleaseReactDOM,ReleaseReactJSX){const require=name=>{if(name==='react')return ReleaseReact;throw Error('Unexpected import '+name)};${notebookCode};return TravelMasterNotebook;})(U,c(),W);\n`;
if (!script.includes('function _u({detail:e,save:t,remove:n})')) throw Error('Missing production member panel');
const memberAdapter = `
function ReleaseMembers({client, tripId}) {
  const [detail, setDetail] = U.useState();
  const [error, setError] = U.useState('');
  U.useEffect(() => {
    const controller = new AbortController();
    client.detail(tripId, controller.signal).then(setDetail, failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '无法加载同行成员。');
    });
    return () => controller.abort();
  }, [client, tripId]);
  if (error) return W.jsx('p', {role:'alert', children:error});
  if (!detail) return W.jsx('p', {role:'status', children:'正在加载同行成员…'});
  if (detail.trip.role !== 'owner') return W.jsx('p', {role:'alert', children:'只有组织者可以管理同行成员。'});
  const refresh = async () => setDetail(await client.detail(tripId));
  return W.jsx(_u, {detail,
    save: async (email,role) => {await client.saveMember(tripId,{email,role}); await refresh();},
    remove: async userId => {await client.removeMember(tripId,userId); await refresh();},
  });
}
`;
const patched=script.slice(0,mount)+adapter+memberAdapter+script.slice(mount).replace(original,'(0,W.jsx)(releaseNotebook.TripWorkspace,{client:e,canCreate:true,useLiveDecisions:true,renderMembers:tripId=>W.jsx(ReleaseMembers,{client:e,tripId})},t.id)');
const name=`notebook-${digest(patched).slice(0,12)}.js`,style=`notebook-${digest(css.source).slice(0,12)}.css`;
await mkdir(join(output,'assets'),{recursive:true});
await Promise.all(readerBundle.output.map(async item => {
  const path = join(output, item.fileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, item.type === 'chunk' ? item.code : item.source);
}));
await copyFile(new URL('../public/gmail-icon.png', import.meta.url), join(output, 'gmail-icon.png'));
await writeFile(join(output,'assets',name),patched);await writeFile(join(output,'assets',style),css.source);
await writeFile(join(output,'index.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TravelMaster</title><script type="module" src="./assets/${name}"></script><link rel="stylesheet" href="./assets/index-DVPSr3XY.css"><link rel="stylesheet" href="./assets/trip-form-c6f77d657ea7.css"><link rel="stylesheet" href="./assets/${style}"></head><body><div id="root"></div></body></html>`);
console.log(output);
