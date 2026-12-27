import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const mocks: Record<string, string> = {
	vscode: 'export const Uri = {};',
	'@/adapters/types': "export const PageType = { Tree: 'tree', Blob: 'blob' }; export let RouterState;",
	'@/helpers/context': 'export const getBrowserUrl = async () => "";',
	'./data-source':
		'export const GitHub1sDataSource = { getInstance: () => ({ extractRefPath: async (_repo, path) => ({ ref: "master", path: path.slice(7) }) }) };',
};
const hooks = registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier in mocks) return { url: `mock:${specifier}`, shortCircuit: true };
		if (specifier.startsWith('@/')) specifier = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href;
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.startsWith('mock:')) return { format: 'module', source: mocks[url.slice(5)], shortCircuit: true };
		return nextLoad(url, context);
	},
});
const { parseGitHubPath } = await import('../src/adapters/github1s/parse-path.ts');
hooks.deregister();

for (const [hash, startLine, endLine] of [
	['#L10', 10, 10],
	['#L10-L20', 10, 20],
	['#L10C5-L20C3', 10, 20],
] as const) {
	test(`GitHub blob path selects lines from ${hash}`, async () => {
		const state = await parseGitHubPath(`/conwnet/github1s/blob/master/package.json${hash}`);
		assert.equal(state.filePath, 'package.json');
		assert.deepEqual([state.startLine, state.endLine], [startLine, endLine]);
	});
}
