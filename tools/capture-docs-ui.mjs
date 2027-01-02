import assert from 'node:assert/strict';

// The responsive harness intercepts every action; documentation contains fictional identities.
export function prepareDocsSnapshot(state, sessions, messages, showAllProviders = true) {
  Object.assign(state, {brandSub:'Your Codex workspace, across connected PCs',onboardingCompleted:true,
    connectedPeers:[{id:'fixture-local',name:'Studio desktop',local:true,connected:true,sessionCount:2},{id:'fixture-system',name:'Build laptop',connected:true,sessionCount:1}],
    tokenAutomation:{enabled:true},indexHealth:{status:'healthy'},terminalNotice:undefined,dailyUsageCache:[],usageHistory:[],usageSummary:undefined,
    encryptedSyncNeedsConfiguration:false,encryptedSyncNeedsSettingsSync:false});
  Object.assign(state.settings,{dashboardTheme:'dark',privacyMode:false,cloudflaredDomain:'dashboard.example',codexCliPath:'',codexAppPath:'',resolvedCodexAppPath:'',autoResumeEnabled:true});
  const names = showAllProviders
    ? ['Studio','Review','Claude Studio','Claude Build','Antigravity Studio','Antigravity Build']
    : ['Studio','Build','Review','Personal','Docs','Design','Research','Backup'];
  state.accounts=names.map((name,index)=>({
    id:`demo-${index}`,displayName:name,accountName:name,email:`${name.toLowerCase().replaceAll(' ','.')}@example.test`,authProviderLabel:'OAuth',accountStructureLabel:'Personal',workspaceLabel:name,isTeamWorkspace:false,
    subscriptionText:'24d left',subscriptionTitle:'Plus subscription',planTypeLabel:'Plus',addMethodLabel:'OAuth',addedAtLabel:'Today',
    isActive:index===0,isCurrentWindowAccount:index===0,enabled:true,switchQueued:false,queuePriority:false,tokenRefreshEnabled:true,canRefreshToken:true,showInStatusBar:true,canToggleStatusBar:true,statusToggleTitle:'Show quota',hasQuota402:false,healthKind:'healthy',healthLabel:'Ready',dismissedHealth:false,
    runningDeviceName:index===0?'Studio desktop':undefined,runningOnThisDevice:index===0,runningDeviceOnline:index===0,tags:index===0?['Daily']:index===1?['Build']:[],
    accountId:`demo-${name.toLowerCase()}`,loginAt:Date.now()-86400000,sessionStartedAt:Date.now()-1920000,totalUsageMs:21600000,lastQuotaAt:Date.now()-30000,autoSwitchLockedUntil:index===0?Date.now()+900000:undefined,
    metrics:[{key:'hourly',label:'5h',period:'hourly',percentage:92-index*11,resetAt:Math.floor(Date.now()/1000)+7200,visible:true},{key:'weekly',label:'Weekly',period:'weekly',percentage:84-index*9,resetAt:Math.floor(Date.now()/1000)+345600,visible:true}]
  }));
  if (showAllProviders) {
    Object.assign(state.settings,{claudeModuleEnabled:true,antigravityModuleEnabled:true,encryptedSyncEnabled:true});
    for (const [index, provider, plan] of [[2, 'claude', 'Max'], [3, 'claude', 'Pro'], [4, 'antigravity', 'Antigravity'], [5, 'antigravity', 'Antigravity']]) {
      Object.assign(state.accounts[index], { provider, authProviderLabel: plan, planTypeLabel: plan, subscriptionTitle: plan, subscriptionText: '' });
    }
    Object.assign(state.accounts[4], {isActive:true, isCurrentWindowAccount:true});
    state.accounts[5].metrics = state.accounts[5].metrics.map(metric => ({...metric, percentage:undefined, resetAt:undefined}));
  }
  state.peerAccounts={'fixture-system':[{...state.accounts[1],id:'remote-account',displayName:'Build',isActive:true,isCurrentWindowAccount:true,runningDeviceName:'Build laptop',runningOnThisDevice:true,runningDeviceOnline:true}]};
  sessions[0].title='Prepare the release';sessions[0].goal.objective='Complete the release checklist';sessions[1].title='Verify the desktop build';
  sessions[0].access={mode:'danger-full-access',approvalPolicy:'never',updatedAt:Date.now()};
  messages.splice(0,messages.length,
    {id:'docs-request',kind:'message',role:'user',text:'Review the changes and prepare the release checklist.'},
    {id:'docs-check',kind:'command',command:'npm run verify',text:'npm run verify',output:'Type checks and lint completed.',status:'completed',durationMs:2400},
    {id:'docs-change',kind:'file-change',text:'Updated release notes',status:'completed',changes:[{path:'src/app.ts',kind:'update',diff:'@@ -1 +1 @@\n-old\n+updated'},{path:'README.md',kind:'update'}]},
    {id:'docs-answer',kind:'message',role:'assistant',text:'### Release review\n\nThe workspace changes are ready for review.\n\n- Validation completed successfully.\n- Release notes include the new workspace features.\n- Project files remain in this session’s context.\n\nOpen the [Source file](src/app.ts:12) in Files, or review the [project guide](README.md).'}
  );
}

export async function captureDocsScreenshots(page,{origin,width,parentId,version}) {
  await page.addInitScript(()=>{window.__docsFixture=true;window.__systemFixture=true;window.__tagTheme='dark';});
  const shot=async(name,clip)=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:`media/docs-${name}.png`,animations:'disabled',clip});};
  const rail=async()=>{const show=page.getByRole('button',{name:'Show sessions sidebar',exact:true});if(await show.isVisible())await show.click();};
  const tool=async name=>{
    const tab=page.getByRole('tab',{name,exact:true});
    if(!await tab.isVisible()){
      await page.getByRole('button',{name:'Add workspace tool',exact:true}).click();
      await page.getByRole('menuitem',{name,exact:true}).click();
    }else await tab.click();
    await tab.waitFor();
  };
  await page.goto(origin+'/');await page.locator('#dashboard-main').waitFor();await page.locator('.saved-card-container').first().waitFor();
  assert.match(await page.locator('body').innerText(),/example\.test|Studio/);
  if (width >= 760) assert.equal(await page.locator('.brand-version').textContent(), `v${version}`);
  const badges = await page.locator('.accounts-grid .saved-plan-badge').allTextContents();
  assert.equal(badges.filter(badge => badge.trim() === 'Plus').length, 2);
  assert.equal(badges.filter(badge => /^Claude/.test(badge.trim())).length, 2);
  assert.equal(badges.filter(badge => /^Antigravity/.test(badge.trim())).length, 2);
  if (width < 760) await shot('mobile');
  else {
    const accounts = await page.locator('.accounts-grid').boundingBox();
    assert.ok(accounts);
    const height = Math.min(page.viewportSize().height, Math.ceil(accounts.y + accounts.height + 24));
    await shot('dashboard',{x:0,y:0,width,height});
  }
  if(width>=760){
    await page.locator('#settingsOpenButton').click();await page.locator('#settings-tab-automation').click();
    await page.getByRole('button',{name:'Auto resume sessions',exact:true}).scrollIntoViewIfNeeded();
    await shot('settings');
    await page.goto(origin+'/?settings=sync');
    await page.locator('#settings-panel-sync').getByRole('button',{name:'Sync now',exact:true}).waitFor();
    await shot('sync');
    await page.goto(origin+'/?settings=modules');
    await page.locator('#settings-panel-modules').waitFor();
    await shot('providers');
    await page.goto(origin+'/workspace');await page.locator('.cli-workspace').waitFor();await rail();
    await page.getByRole('button',{name:'API access',exact:true}).click();
    await page.getByRole('region',{name:'API access',exact:true}).getByRole('cell',{name:'Project reader',exact:true}).waitFor();
    await shot('api');
    await page.goto(origin+'/workspace');await page.locator('.cli-workspace').waitFor();await rail();
    await page.getByRole('combobox',{name:'System',exact:true}).selectOption('fixture-system');
    await page.locator('.cli-session-row-select').filter({hasText:'Remote system session'}).click();
    await page.locator('.cli-session-message').first().waitFor();
    await shot('remote');
    await page.goto(origin+'/workspace');await page.locator('.cli-workspace').waitFor();await rail();
    await page.getByRole('combobox',{name:'System',exact:true}).selectOption('fixture-local');
    await page.getByRole('button',{name:'Project task board',exact:true}).click();
    await page.locator('.task-board-card').first().waitFor();await shot('board');
  }
  await page.goto(`${origin}/workspace/${parentId}`);await page.getByRole('textbox',{name:'Message Codex',exact:true}).waitFor();
  const hide=page.getByRole('button',{name:'Hide sessions sidebar',exact:true});if(width<760&&await hide.isVisible())await hide.click();
  if(width<760)await shot('session-mobile');
  else{
    await tool('Info');
    const artifacts=page.locator('details[aria-label="Session artifacts"]');
    await artifacts.getByRole('button',{name:'src/app.ts',exact:true}).waitFor();
    assert.equal(await page.getByRole('checkbox',{name:'Session auto approve',exact:true}).isChecked(),true);
    await shot('info');
    await rail();
    const accountMenu=page.getByRole('button',{name:'Account menu',exact:true});
    for (const name of ['Artifacts Manager','Queue Manager']) {
      await accountMenu.click();
      const menu=page.getByRole('menu',{name:'Account menu',exact:true});
      assert.equal(await menu.getByRole('menuitem',{name:'Account center',exact:true}).count(),0);
      await menu.getByRole('menuitem',{name,exact:true}).click();
      await page.getByRole('dialog',{name,exact:true}).waitFor();
      await page.getByRole('button',{name:`Close ${name}`,exact:true}).click();
    }
    await page.getByRole('link',{name:'Source file',exact:true}).click();
    await page.locator('.cli-file-editor .cm-content').waitFor();
    assert.equal(await page.getByRole('tab',{name:'app.ts',exact:true}).count(),1);
    const resize = page.getByRole('complementary',{name:'Workspace tools',exact:true}).getByRole('separator',{name:'Resize terminal panel',exact:true});
    for (let i = 0; i < 7; i++) await resize.press('ArrowLeft');
    await shot('workspace');
    await tool('Git');
    await page.getByRole('textbox',{name:'Commit message',exact:true}).waitFor();
    await page.locator('.workspace-git-file').filter({hasText:'app.ts'}).waitFor();
    await shot('git');
    await tool('Terminal');
    await page.getByRole('button',{name:'New shared terminal',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('.workspace-xterm textarea')?.readOnly === false);
    await shot('terminal');

    const demo = await page.context().newPage();
    await demo.setViewportSize({width:560,height:400});
    await demo.setContent(`<main style="margin:48px;font:21px system-ui;color:#16243a">
      <div style="color:#365bfd;font-weight:700">Release preview</div>
      <h1 style="font-size:40px;margin:16px 0">Ready for review</h1>
      <p>The build passed. Review the changes before publishing.</p>
      <button style="background:#365bfd;border:0;border-radius:8px;color:white;font:inherit;padding:12px 20px">Review changes</button>
    </main>`);
    const preview = 'data:image/png;base64,' + (await demo.screenshot()).toString('base64');
    await demo.close();
    const url = 'https://demo.example.test/release';
    await page.evaluate(({image,url}) => {
      window.__docsBrowserPreview = image;
      window.__fixtureBrowserPages = [{id:crypto.randomUUID(),title:'Release preview',url,revision:'1',openedBy:'user'}];
    }, {image:preview,url});
    await page.getByRole('button',{name:'Add workspace tool',exact:true}).click();
    await page.getByRole('menuitem',{name:'Browser',exact:true}).click();
    await page.getByRole('tab',{name:'Release preview',exact:true}).click();
    await page.getByRole('img',{name:`Browser preview of ${url}`,exact:true}).waitFor();
    await shot('browser');

    await page.goto(origin+'/workspace?docs-vscode');
    await rail();
    await page.locator('.cli-session-row-select').filter({hasText:'Prepare the release'}).click();
    const panel = page.getByRole('complementary',{name:'Workspace tools',exact:true});
    const header = page.locator('.cli-conversation-header');
    const toggle = header.getByRole('button',{name:/^(Show|Hide) workspace tools$/});
    await toggle.waitFor();
    if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
    await panel.waitFor({state:'hidden'});
    await toggle.click();
    await panel.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await page.getByRole('link',{name:'Source file',exact:true}).click();
    await panel.locator('.cli-file-editor .cm-content').waitFor();
    await page.waitForFunction(() => window.__uiActions.some(action =>
      action.action === 'readWorkspaceFile' && action.payload?.filePath === 'src/app.ts'));
    await shot('vscode');
  }
}
