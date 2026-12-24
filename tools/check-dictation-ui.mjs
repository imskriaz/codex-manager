import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { useWorkspaceDashboardAssets } from './workspace-dashboard-assets.mjs';

const origin = process.env.CODEX_MANAGER_UI_URL || 'http://127.0.0.1:39875';
const native = process.argv.includes('--native');
const installed = process.argv.includes('--installed');
const android = process.argv.includes('--android');
const ios = process.argv.includes('--ios');
const mobile = android || ios;
const speechFixture = process.env.CODEX_MANAGER_DICTATION_WAV;
assert.ok(!native || speechFixture, 'Set CODEX_MANAGER_DICTATION_WAV to a spoken audio fixture for the native check.');
assert.ok(!native || !mobile, 'The mobile checks use emulated devices with controlled results.');
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge',
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...(native ? [`--use-file-for-fake-audio-capture=${speechFixture}`] : [])
  ]
});

try {
  for (const width of mobile ? [390] : [1440, 390]) {
    const context = await browser.newContext({
      ...(mobile ? devices[android ? 'Pixel 7' : 'iPhone 13'] : {}),
      locale: 'en-US',
      viewport: { width, height: 900 }
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (!installed) await useWorkspaceDashboardAssets(page, origin, context);
    await page.addInitScript(({ useNative, useDirectMicrophone, singlePhrase }) => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.dictationTracks = [];
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (useDirectMicrophone) throw new Error('This browser should leave capture to the speech recognizer');
        if (window.denyDictation) throw new DOMException('Denied for this check', 'NotAllowedError');
        const stream = await getUserMedia(constraints);
        window.dictationTracks.push(...stream.getAudioTracks());
        return stream;
      };
      if (useNative) {
        const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
        if (!Recognition) return;
        window.dictationEvents = [];
        window.SpeechRecognition = class extends Recognition {
          constructor() {
            super();
            for (const type of ['start', 'audiostart', 'speechstart', 'result', 'error', 'end']) {
              this.addEventListener(type, event => {
                window.dictationEvents.push(type === 'result'
                  ? Array.from(event.results, result => ({ final: result.isFinal, alternatives: result.length, length: result[0]?.transcript?.length ?? 0 }))
                  : event.error ?? type);
              });
            }
          }
        };
        return;
      }
      window.SpeechRecognition = class {
        start(...args) {
          if (useDirectMicrophone) {
            if (args.length || (singlePhrase && this.continuous)) throw new Error('Mobile speech recognition needs the default microphone');
            if (window.denyDictation) {
              this.onerror?.({ error: 'not-allowed' });
              return;
            }
          } else if (args[0] !== window.dictationTracks.at(-1) || args[0]?.readyState !== 'live') {
            throw new Error('Recognition must start with the live capture track');
          }
          window.dictationRecognition = this;
          window.dictationStarts = (window.dictationStarts ?? 0) + 1;
          this.onstart?.();
        }
        result(...results) {
          this.onresult?.({
            resultIndex: 0,
            results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }))
          });
        }
        stop() {
          this.result(['browser words', true]);
          this.onend?.();
        }
        abort() {}
      };
    }, { useNative: native, useDirectMicrophone: mobile, singlePhrase: android });

    await page.goto(origin + '/workspace');
    const draft = page.locator('.cli-composer textarea');
    const start = page.getByRole('button', { name: 'Start dictation', exact: true });
    const stop = page.getByRole('button', { name: 'Stop dictation', exact: true });
    const existing = 'Existing draft';
    await page.waitForFunction(() => {
      const mic = document.querySelector('button[aria-label="Start dictation"]');
      return mic && !mic.disabled;
    });
    await draft.fill(existing);
    await start.click();
    await stop.waitFor();

    if (native) {
      try {
        await page.waitForFunction(({ base, phrase }) => {
          const value = document.querySelector('.cli-composer textarea').value;
          return value.startsWith(base + ' ') && (!phrase || value.toLowerCase().includes(phrase));
        }, { base: existing, phrase: process.env.CODEX_MANAGER_DICTATION_EXPECTED?.toLowerCase() }, { timeout: 20_000 });
      } catch (error) {
        throw new Error('Native recognition events and draft: ' + JSON.stringify({
          events: await page.evaluate(() => window.dictationEvents.slice(-8)),
          draft: await draft.inputValue()
        }), { cause: error });
      }
    } else {
      await page.waitForFunction(() => window.dictationRecognition);
      if (mobile) await page.locator('.voice-dictation-activity[data-speaking=false]').waitFor();
      else await page.locator('canvas.voice-dictation-wave').waitFor();
      await page.evaluate(() => window.dictationRecognition.result(['browser', false]));
      assert.equal(await draft.inputValue(), existing + ' browser');
      if (mobile) await page.locator('.voice-dictation-activity[data-speaking=true]').waitFor();
      await page.evaluate(() => {
        const recognition = window.dictationRecognition;
        recognition.result(['browser', true]);
        recognition.result(['browser', true], ['words', false]);
        recognition.onend();
      });
      assert.equal(await draft.inputValue(), existing + ' browser words');
      await page.waitForFunction(() => window.dictationStarts === 2);
      await page.evaluate(() => {
        window.dictationRecognition.result(['next phrase', true]);
        window.dictationRecognition.onend();
      });
      await page.waitForFunction(() => window.dictationStarts === 3);
      for (let run = 4; run <= 8; run += 1) {
        await page.evaluate(() => {
          const recognition = window.dictationRecognition;
          recognition.onerror({ error: 'no-speech' });
          recognition.onend();
        });
        await page.waitForFunction(expectedStarts => window.dictationStarts === expectedStarts, run);
        assert.ok(await stop.isVisible(), 'Silence keeps the Stop control available');
      }
      assert.equal(await draft.inputValue(), existing + ' browser words next phrase', 'Text accumulates across runs and survives pauses');
      await draft.fill(existing);
      await page.evaluate(() => window.dictationRecognition.result(['browser', false]));
    }

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Dictation fits the viewport');
    await stop.click();
    await start.waitFor();
    const expected = await draft.inputValue();
    assert.ok(expected.startsWith(existing + ' '), 'The composer retains the transcript after Stop');
    if (native && process.env.CODEX_MANAGER_DICTATION_EXPECTED) {
      assert.ok(expected.toLowerCase().includes(process.env.CODEX_MANAGER_DICTATION_EXPECTED.toLowerCase()), 'The draft contains the expected spoken phrase');
    }
    if (!native) assert.equal(expected, existing + ' browser words', 'The last final result replaces interim text');
    assert.deepEqual(await page.evaluate(() => window.dictationTracks.map(track => track.readyState)), mobile ? [] : ['ended']);
    await page.reload();
    await page.waitForFunction(value => document.querySelector('.cli-composer textarea')?.value === value, expected);

    if (mobile) {
      await start.click();
      await page.getByRole('status').filter({ hasText: 'Listening…' }).waitFor();
      await page.evaluate(() => {
        window.dictationRecognition.result(['next phrase', true]);
        window.dictationRecognition.onend?.();
        document.querySelector('button[aria-label="Stop dictation"]').click();
      });
      await start.waitFor();
      assert.equal(await draft.inputValue(), expected + ' next phrase');
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(() => window.dictationStarts), 1, 'Stop cancels a scheduled restart');
      await draft.fill(expected);
    }
    await page.evaluate(() => { window.denyDictation = true; });
    await start.click();
    await page.getByText(/Microphone access was denied/).first().waitFor();
    assert.equal(await draft.inputValue(), expected);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ width, recognition: native ? 'native speech service' : 'controlled speech results', device: android ? 'Android' : ios ? 'iPhone' : 'desktop', draftRestored: true, permissionFailurePreservesDraft: true }));
    await context.close();
  }
} finally {
  await browser.close();
}
