import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Api = require('../client/lib/api.js');
const Cep = require('../client/lib/cepBridge.js');

test('API review links migrate from beta without changing tokens or custom origins', async () => {
  for (const [input, expected] of [
    ['https://beta.crewcut.in/review/abc123xyz?download=1#notes', 'https://app.crewcut.in/review/abc123xyz?download=1#notes'],
    ['https://app.crewcut.in/review/abc123xyz', 'https://app.crewcut.in/review/abc123xyz'],
    ['https://custom.example/review/abc123xyz', 'https://custom.example/review/abc123xyz'],
    ['https://beta.crewcut.in.example/review/abc123xyz', 'https://beta.crewcut.in.example/review/abc123xyz'],
  ]) {
    const client = Api.createApiClient({
      apiKey: 'cc_live_0123456789abcdef',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ reviewUrl: input, reviewToken: 'abc123xyz', recentVideos: [{ id: 'v1', reviewUrl: input }] }),
      }),
    });
    for (const response of [await client.signUpload({}), await client.getOrCreateReviewLink('v1'), await client.getContext()]) {
      assert.equal(response.reviewUrl, expected);
      assert.equal(response.reviewToken, 'abc123xyz');
      assert.equal(response.recentVideos[0].reviewUrl, expected);
    }
  }
});

test('new and saved plugin configurations use the current app domain', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = null;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => saved,
    setItem: (_, value) => { saved = value; },
  } });
  try {
    assert.equal(Cep.loadConfig().appOrigin, 'https://app.crewcut.in');
    saved = JSON.stringify({ apiKey: 'existing-key', appOrigin: 'https://beta.crewcut.in/' });
    assert.equal(Cep.loadConfig().appOrigin, 'https://app.crewcut.in');
    assert.equal(Cep.loadConfig().apiKey, 'existing-key');
    assert.equal(Cep.saveConfig({ appOrigin: 'https://beta.crewcut.in' }).appOrigin, 'https://app.crewcut.in');
    assert.equal(JSON.parse(saved).appOrigin, 'https://app.crewcut.in');
    assert.equal(Cep.saveConfig({ appOrigin: 'http://localhost:5173/' }).appOrigin, 'http://localhost:5173');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', original);
  }
});
