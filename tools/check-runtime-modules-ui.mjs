import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { useWorkspaceDashboardAssets } from './workspace-dashboard-assets.mjs';

const origin = 'http://127.0.0.1:39875';
const output = path.resolve('output/playwright/runtime-modules');
await mkdir(output, { recursive: true });
const css = await readFile('media/webview/shared.css', 'utf8') + await readFile('media/webview/quotaSummary.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), sourcefile: 'runtime-ui.tsx', loader: 'tsx', contents: `
import { render } from 'preact'; import { useState } from 'preact/hooks';
import { WorkspaceRuntimeSettings, WorkspaceRuntimeDetails } from './webview-src/dashboard/workspaceRuntimeSettings';
function App() {
  const [settings,setSettings]=useState({codexModuleEnabled:false,claudeModuleEnabled:false});
  const [connected,setConnected]=useState(true); window.__connect=setConnected;
  const sendAction=(action,_account,payload)=>{
    const requestId=crypto.randomUUID(); const request=payload.runtimeRequest; window.__requests.push(request);
    if(window.__mode==='hold')return requestId;
    const failed=window.__mode==='error', available=window.__mode==='available', missing=window.__mode==='missing';
    setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{data:{
      type:'dashboard:action-result',requestId,action,status:failed?'failed':'completed',
      error:failed?'Download failed: no disk space.':undefined,
      payload:{workspaceRuntime:{provider:request.provider,available:request.operation==='enable'||!missing,
        enabled:request.operation==='enable',version:'2.0.0',executable:'C:/Runtime/'+request.provider+'.exe',
        ...(request.operation==='checkUpdate'?{latestVersion:'2.0.1',updateAvailable:available}:{}),
        loginCommand:"& 'C:/Runtime/claude.exe' auth login",
        message:request.operation==='enable'?'Runtime verified and module enabled.':'Runtime checked.'}}
    }})),25);return requestId;
  };
  return <main><WorkspaceRuntimeSettings settings={settings} connected={connected} parentOpen
    onEnabled={provider=>setSettings(value=>({...value,[provider+'ModuleEnabled']:true}))}
    onDisable={provider=>setSettings(value=>({...value,[provider+'ModuleEnabled']:false}))} sendAction={sendAction}/>
    <WorkspaceRuntimeDetails settings={settings} connected={connected} sendAction={sendAction}/></main>;
}
render(<App/>,document.getElementById('app'));
` }, bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact' });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [1440,390]) {
    const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message)); page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await useWorkspaceDashboardAssets(page,origin);
    const started=performance.now(); await page.goto(origin); await page.locator('.cli-workspace').waitFor();
    const rail=page.getByRole('button',{name:'Show sessions sidebar',exact:true}); if(await rail.isVisible())await rail.click();
    await page.getByRole('button',{name:'Account menu',exact:true}).click();await page.getByRole('menuitem',{name:'Settings',exact:true}).click();
    if(width===390)await page.getByRole('combobox',{name:'Settings section',exact:true}).selectOption('sessions');else await page.getByRole('tab',{name:'Workspace',exact:true}).click();
    await page.getByRole('heading',{name:'Session modules',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Codex',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:'Claude',exact:true}).count(),1);
    for (const row of await page.locator('.settings-runtime-module .settings-toggle-head').all()) {
      assert.ok(await row.evaluate(head => {
        const content = head.querySelector('.settings-block-head').getBoundingClientRect();
        return [...head.querySelectorAll(':scope > button')].every(button => {
          const rect = button.getBoundingClientRect();
          return rect.top < content.bottom && rect.bottom > content.top && rect.right <= head.getBoundingClientRect().right + 1;
        });
      }), 'Runtime description, update action and toggle share one row');
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(output,`live-settings-${width}.png`)});
    console.log(JSON.stringify({width,loadMs:Math.round(performance.now()-started),checks:'read-only local Workspace settings, no console errors, responsive module switches'}));await context.close();
  }
  for(const host of ['browser','vscode'])for(const width of [1440,390]){
    const context=await browser.newContext({viewport:{width,height:900}});const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.addInitScript(()=>{window.__requests=[];window.__mode='missing';});
    await page.route(origin+'/?runtime-module-check',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html data-dashboard-host="${host}" data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css} body{padding:16px;margin:0;box-sizing:border-box;min-width:0}main{max-width:640px;min-width:0;margin:auto}</style></head><body><div id="app"></div><script type="module">${bundle.outputFiles[0].text}</script></body></html>`}));
    await page.goto(origin+'/?runtime-module-check');
    const modules=page.getByRole('region',{name:'Session modules',exact:true});
    const details=page.getByRole('region',{name:'Codex runtime details',exact:true});
    await details.getByText('Runtime checked.',{exact:true}).waitFor();
    await page.evaluate(()=>window.__requests=[]);
    const codex=page.getByRole('button',{name:'Codex',exact:true}),claude=page.getByRole('button',{name:'Claude',exact:true});
    await codex.click();const dialog=page.getByRole('dialog',{name:'Set up Codex module',exact:true});await dialog.getByRole('button',{name:'Done',exact:true}).waitFor();
    assert.equal(await codex.getAttribute('aria-pressed'),'true');assert.equal(await claude.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await page.evaluate(()=>window.__requests),[{provider:'codex',operation:'check'},{provider:'codex',operation:'enable'}]);
    await dialog.getByText('Sign in on this host',{exact:false}).waitFor();await page.screenshot({path:path.join(output,`success-${host}-${width}.png`)});await dialog.getByRole('button',{name:'Done',exact:true}).click();
    await page.evaluate(()=>window.__mode='error');await claude.click();const claudeDialog=page.getByRole('dialog',{name:'Set up Claude module',exact:true});await claudeDialog.getByRole('alert').filter({hasText:'no disk space'}).waitFor();
    assert.equal(await claude.getAttribute('aria-pressed'),'false');await page.evaluate(()=>window.__mode='success');await claudeDialog.getByRole('button',{name:'Retry setup',exact:true}).click();await claudeDialog.getByRole('button',{name:'Done',exact:true}).waitFor();await claudeDialog.getByRole('button',{name:'Done',exact:true}).click();
    await claude.click();assert.equal(await claude.getAttribute('aria-pressed'),'false');
    await page.evaluate(()=>window.__mode='available');
    await modules.getByRole('button',{name:'Check Codex runtime for updates',exact:true}).click();
    await modules.getByRole('button',{name:'Update Codex runtime to 2.0.1',exact:true}).waitFor();
    await page.evaluate(()=>window.__mode='error');
    await modules.getByRole('button',{name:'Update Codex runtime to 2.0.1',exact:true}).click();
    await dialog.getByRole('alert').filter({hasText:'no disk space'}).waitFor();
    await modules.getByRole('button',{name:'Check Codex runtime for updates',exact:true}).waitFor({state:'attached'});
    await page.evaluate(()=>window.__mode='success');
    const updates=await page.evaluate(()=>window.__requests.filter(r=>r.operation==='update').length);
    await dialog.getByRole('button',{name:'Check update status',exact:true}).click();
    await dialog.getByText('Runtime checked.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__requests.filter(r=>r.operation==='update').length),updates,'Uncertain updates check status without repeating installation');
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await details.getByRole('button',{name:'Check Codex runtime for updates',exact:true}).click();
    await details.getByText('Up to date',{exact:true}).waitFor();
    await page.evaluate(()=>window.__connect(false));
    await details.getByRole('alert').filter({hasText:'Reconnect'}).waitFor();
    assert.ok(await details.getByRole('button',{name:'Check Codex runtime for updates',exact:true}).isDisabled());
    await page.evaluate(()=>window.__connect(true));
    await details.getByText('Runtime checked.',{exact:true}).waitFor();
    assert.equal(await details.getByText('Not checked',{exact:true}).count(),2,'Reconnect invalidates old registry information');
    await page.evaluate(()=>window.__mode='hold');await page.clock.install();await claude.click();await page.clock.runFor(1_000);await page.clock.fastForward(600_100);await claudeDialog.getByRole('alert').filter({hasText:'outcome is unconfirmed'}).waitFor();
    assert.equal(await claude.getAttribute('aria-pressed'),'false');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(output,`timeout-${host}-${width}.png`)});console.log(JSON.stringify({host,width,checks:'detect then enable, isolated providers, install success, failure, safe retry, disable, timeout, update icons, runtime details and reconnect feedback'}));await context.close();
  }
}finally{await browser.close();}
