import test from 'node:test';
import assert from 'node:assert/strict';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import register from './index.ts';
const ids = { astra: 'gpt-6.3-astra', sol: 'gpt-6.2-sol', terra: 'gpt-6.1-terra', luna: 'gpt-6-luna' };
const models = Object.fromEntries(openaiProvider().getModels().map(m => [m.id, m]));
const choice = choice => ({ type: 'choice', choice, confidence: .93 });
const decision = (m = 'sol', e = 'medium') => ({ stopReason: 'stop', answers: { model: choice(m), effort: choice(e), scope: choice('work') } });
const user = content => ({ role: 'user', content, timestamp: 1 });
const first = user('排查架构和开发约束，先讨论，不动手。');
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'previous visible reply' }, { type: 'thinking', thinking: 'NO_THINKING' }], stopReason: 'stop', usage: { totalTokens: 150, input: 100, output: 50, cacheRead: 0, cacheWrite: 0 } };
const tool = (toolName, isError = false) => ({ role: 'toolResult', toolName, toolCallId: 't', isError, content: [{ type: 'text', text: 'NO_TOOL_OUTPUT' }] });
const prior = { model: models[ids.astra], thinkingLevel: 'xhigh' };
const loop = { reason: 'continuation', previous: prior, messages: [first, assistant, tool('bash', true)] };
function fixture() {
    let def, why;
    const calls = [], events = [], branch = [], notices = [];
    const pi = { registerVirtualModel: d => def = d, registerCommand: (n, d) => { assert.equal(n, 'jev-why'); why = d.handler; }, on() { }, events: { emit: (n, e) => events.push(e) }, getSettings: () => ({}) };
    register(pi);
    const r = { find: (p, id) => p === 'openai' ? models[id] : undefined, hasConfiguredAuth: () => true, isUsingOAuth: () => true, getProvider: () => ({ auth: { oauth: { isSubscription: true } } }), getProviderAuthStatus: () => ({ configured: true, source: 'stored' }), findOfType: () => ({ provider: 'typesafe', api: 'typesafe-system-one', id: 'jev-latest', baseUrl: 'https://api.typesafe.ai/v1/' }), classify: async (m, q, o) => { calls.push([m, q, o]); return decision(); } };
    const ctx = { sessionManager: { getBranch: () => branch }, ui: { notify: s => notices.push(s) }, modelRegistry: r };
    const req = { reason: 'user', messages: [first], model: def, thinkingLevel: 'medium' };
    return { def, ctx, r, branch, calls, events, notices, why: () => why('', ctx), route: (extra = {}) => def.route({ ...req, ...extra }, ctx), pi };
}
for (const [role, id] of Object.entries(ids))
    for (const level of ['off', 'low', 'medium', 'high', 'xhigh', 'max'])
        test(`Jev ${role}/${level}`, async () => {
            const { route, r, events } = fixture();
            r.classify = async () => decision(role, level);
            const out = await route();
            assert.equal(out.model.id, id);
            assert.equal(out.thinkingLevel, level === 'off' && ['astra', 'sol'].includes(role) ? 'low' : level);
            assert.equal(events[0].model, id);
            assert.equal(events[0].thinkingLevel, out.thinkingLevel);
        });
for (const [why, overrides] of Object.entries({ api: { isUsingOAuth: () => false }, runtime: { getProviderAuthStatus: () => ({ configured: true, source: 'runtime' }) }, other: { getProvider: () => ({ auth: { oauth: { isSubscription: false } } }) }, missing: { hasConfiguredAuth: () => false }, unavailable: { find: () => undefined }, wrongProvider: { find: (p, id) => ({ ...models[id], provider: 'other' }) }, wrongId: { find: (p, id) => ({ ...models[id], id: 'unlisted' }) }, endpoint: { find: (p, id) => ({ ...models[id], baseUrl: 'https://example.invalid' }) }, header: { find: (p, id) => ({ ...models[id], headers: { Authorization: 'blocked' } }) } }))
    test(`reject ${why}`, async () => {
        const { route, r, events, calls } = fixture();
        Object.assign(r, overrides);
        await assert.rejects(route(), /订阅/);
        assert.equal(events.length, 0);
        assert.equal(calls.length, 0);
    });

test('post-decision auth change blocks dispatch', async () => { const { route, r, events } = fixture(); r.classify = async () => { r.isUsingOAuth = () => false; return decision(); }; await assert.rejects(route(), /不可用/); assert.equal(events.length, 0); });

test('read, retry, summary and preview do not classify', async () => { const { route, def, ctx, calls } = fixture(); assert.equal(def.preview({}, ctx).id, ids.astra); assert.equal((await route({ ...loop, messages: [first, assistant, tool('read')] })).thinkingLevel, 'xhigh'); assert.equal((await route({ reason: 'retry', failed: prior })).thinkingLevel, 'xhigh'); assert.equal((await route({ reason: 'direct' })).state, undefined); assert.equal(calls.length, 0); });

test('error does not force upgrade; steps in order, no output', async () => { const { route, calls } = fixture(); const out = await route({ ...loop, messages: [...loop.messages, assistant, tool('edit')] }); assert.equal(out.model.id, ids.sol); assert.equal(out.thinkingLevel, 'medium'); const [m, q, o] = calls[0]; assert.equal(m.id, 'jev-1.14.0'); assert.equal(o.maxRetries, 0); assert.equal(o.timeoutMs, 2000); assert.deepEqual(q.state.recentRoundsOldestFirst, ['bash:error', 'edit:ok']); assert.doesNotMatch(JSON.stringify(q), /NO_TOOL_OUTPUT|NO_THINKING/); assert.equal(q.questions.scope, undefined); });

test('Jev can both raise and restore the same model', async () => { const { route, r } = fixture(); for (const level of ['max', 'medium']) {
    r.classify = async () => decision('astra', level);
    assert.equal((await route(loop)).thinkingLevel, level);
} });

test('current branch, not projected wrapper, skill body, or hidden thought', async () => { const { branch, route, calls } = fixture(); branch.push(...[first, assistant, user('<skill name="demo" location="/demo/SKILL.md">\nNO_SKILL_BODY\n</skill>\n\n选 B')].map(message => ({ type: 'message', message }))); await route(); const q = calls[0][1]; assert.equal(q.state.task, '选 B'); assert.equal(q.state.lastReply, 'previous visible reply'); assert.doesNotMatch(JSON.stringify(q), /NO_THINKING|NO_SKILL_BODY/); });

test('sensitive marker skips Jev; missing classifier leaves effort intact', async () => { const { route, r, calls } = fixture(); assert.equal((await route({ messages: [user('讨论 .env 读取')] })).state.source, 'private'); r.findOfType = () => undefined; assert.equal((await route(loop)).thinkingLevel, 'xhigh'); assert.equal(calls.length, 0); });

test('failure and bad model label fall back visibly', async () => { const { r, route } = fixture(); r.classify = async () => { throw Error('offline'); }; assert.equal((await route()).state.source, 'jev-exception'); r.classify = async () => decision('toString', 'max'); assert.equal((await route()).state.source, 'invalid-jev'); r.classify = async () => ({ stopReason: 'error' }); assert.equal((await route(loop)).state.source, 'jev-error'); });

test('abort does not become fallback', async () => { const { r, route, events } = fixture(); const ctrl = new AbortController(); r.classify = async () => { ctrl.abort(); return decision(); }; await assert.rejects(route({ signal: ctrl.signal }), { name: 'AbortError' }); assert.equal(events.length, 0); });

test('explicit AstraPlan executor is respected; effort remains adaptive', async () => { const { r, branch, route } = fixture(); branch.push({ type: 'custom', customType: 'astraplan-mode', data: { phase: 'execute', execTarget: 'sol' } }); r.classify = async () => decision('astra', 'high'); assert.equal((await route()).model.id, ids.sol); branch.length = 0; assert.equal((await route()).model.id, ids.astra); });

test('budget at boundary, disabled compaction, old host override and tool reserve', async () => { const { ctx, route, pi } = fixture(); pi.getSettings = () => ({ compaction: { enabled: false, modelOverrides: { 'router/auto-jev': { reserveTokens: 20000 }, ['openai/' + ids.sol]: { reserveTokens: 30000 } } } }); await route({ contextTokens: 242000 }); await assert.rejects(route({ contextTokens: 242001 }), /compact/); ctx.getCompactionSettings = m => ({ enabled: true, reserveTokens: 25000 }); await route({ ...loop, contextTokens: 144000 }); await assert.rejects(route({ ...loop, contextTokens: 144001 }), /compact/); await route({ contextTokens: 248000 }); await assert.rejects(route({ reason: 'direct', contextTokens: 248000 }), /compact/); });

test('commit only, /jev-why reads branch, no duplicated state', async () => { const { branch, events, route, why, notices } = fixture(); let publish; const out = await route({ onCommit: fn => publish = fn }); assert.equal(events.length, 0); publish(); assert.equal(events.length, 1); branch.push({ type: 'custom', customType: 'pi.virtual-model-state', data: { provider: 'router', modelId: 'auto', state: out.state } }); await why(); assert.match(notices[0], /sol · medium · jev/); assert.equal((await route({ state: out.state })).state, undefined); });

test('router/auto replaces legacy selection without reusing obsolete state', async () => {
    const { branch, def, route, why, notices } = fixture();
    assert.equal(`${def.provider}/${def.id}`, 'router/auto');
    const state = { phase: 'deliberate', lastIntent: 'code' };
    branch.push({ type: 'custom', customType: 'pi.virtual-model-state', data: { provider: 'router', modelId: 'auto', state } });
    await why();
    assert.doesNotMatch(notices[0], /undefined|NaN/);
    const next = await route({ state });
    assert.equal(next.state.role, 'sol');
    assert.equal(next.state.source, 'jev');
});
