import assert from 'node:assert/strict';
import test from 'node:test';
import { runVoiceConversation, isStop, toSpeech, suggestStops } from '../../.test-dist/voiceAgent.js';

function fake(script, asks = []) {
  const said = [];
  let started = false;
  const heard = [...script];
  return {
    said,
    get started() { return started; },
    deps: {
      agentName: 'Unity',
      vocabulary: ['Megenagna', 'Kality', 'Piassa Arada'],
      speak: async (t) => { said.push(t); },
      listen: async () => heard.shift() ?? [],
      ask: async (t) => { asks.push(t); return 'Bus SH016 arrives in 4 minutes. It has a ramp. Another bus comes later. Fourth sentence.'; },
      startTrip: async () => { started = true; },
    },
  };
}

test('greets, confirms the place it heard, answers and starts the trip', async () => {
  const asks = [];
  const f = fake([["I want to go to Megenaga"], ['yes'], ['yes please']], asks);
  await runVoiceConversation(f.deps);
  assert.match(f.said[0], /Hi, I'm Unity/);
  assert.ok(f.said.some((s) => s.includes('You want to go to Megenagna')));
  assert.deepEqual(asks, ['I want to go to Megenagna']);
  assert.ok(f.said.some((s) => s.includes('4 minutes')));
  assert.equal(f.started, true);
});

test('a "no" at the confirmation asks again and does not query the agent', async () => {
  const asks = [];
  const f = fake([['to Kality'], ['no'], ['stop']], asks);
  await runVoiceConversation(f.deps);
  assert.equal(asks.length, 0);
  assert.ok(f.said.some((s) => s.startsWith('Sorry about that')));
});

test('stops when the rider says stop, and after two silences', async () => {
  const f = fake([['okay stop']]);
  await runVoiceConversation(f.deps);
  assert.ok(f.said.at(-1).startsWith('Okay. Say Unity'));
  const g = fake([[], []]);
  await runVoiceConversation(g.deps);
  assert.ok(g.said.at(-1).startsWith("I'll stop listening"));
});

test('helpers', () => {
  assert.equal(isStop("that's all thanks"), true);
  assert.equal(isStop('next bus to Kality'), false);
  assert.ok(toSpeech('One. Two. Three. Four.').endsWith('Three.'));
});

test('asks "did you mean" when the place is only close, and accepts a yes', async () => {
  const asks = [];
  const f = fake([['to Megenag'], ['yes'], ['yes'], ['stop']], asks);
  f.deps.vocabulary = ['Megenagna', 'Kality'];
  await runVoiceConversation(f.deps);
  assert.equal(suggestStops('to Megenag', ['Megenagna', 'Kality'])[0], 'Megenagna');
  assert.ok(asks.length >= 1);
});

test('unclear place gets a retry prompt instead of a wrong search', async () => {
  const asks = [];
  const f = fake([['I want to go to Xqzvbn'], ['stop']], asks);
  await runVoiceConversation(f.deps);
  assert.equal(asks.length, 0);
  assert.ok(f.said.some((s) => s.includes("couldn't match")));
});

test('handles "from X to Y" and passes both on', async () => {
  const asks = [];
  const f = fake([['from Kality to Megenaga'], ['yes'], ['no'], ['stop']], asks);
  await runVoiceConversation(f.deps);
  assert.ok(f.said.some((x) => x.includes('Megenagna, from Kality')));
  assert.deepEqual(asks, ['I want to go from Kality to Megenagna']);
});

test('files a barrier report and switches language by itself', async () => {
  const f = fake([['there is a broken ramp at the stop'], ['switch to Amharic'], ['stop']]);
  const reports = [];
  const langs = [];
  f.deps.reportBarrier = async (d) => { reports.push(d); return 'Reported.'; };
  f.deps.switchLanguage = async (s) => { langs.push(s); return 'Okay, Amharic.'; };
  await runVoiceConversation(f.deps);
  assert.equal(reports.length, 1);
  assert.deepEqual(langs, ['Amharic']);
  assert.ok(f.said.includes('Reported.'));
});
