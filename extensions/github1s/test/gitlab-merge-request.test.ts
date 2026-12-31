import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Replace the network layer and other webpack-only imports with small stubs, and compile the
// decorators of the data source, so it can run directly in Node.
const stubs: Record<string, string> = {
	'../types': `export class DataSource {}
export const CodeReviewState = { Open: 'Open', Merged: 'Merged', Closed: 'Closed' };
export const FileChangeStatus = {};
export const FileType = {};`,
	'./fetcher': 'export const GitLabFetcher = { getInstance: () => globalThis.gitLab1sTestFetcher };',
	'../sourcegraph/data-source': 'export const SourcegraphDataSource = { getInstance: () => ({}) };',
	'js-base64': 'export const toUint8Array = undefined;',
	'match-sorter': 'export const matchSorter = undefined;',
	'@/helpers/func': 'export const decorate = () => () => {}; export const memorize = undefined;',
	'@/helpers/util': `export const trimStart = undefined;
export const normalizePath = undefined;
export const isString = undefined;`,
};
const hooks = registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier in stubs) return { url: `stub:${specifier}`, shortCircuit: true };
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.startsWith('stub:')) return { format: 'module', source: stubs[url.slice(5)], shortCircuit: true };
		if (!url.endsWith('/gitlab1s/data-source.ts')) return nextLoad(url, context);
		const { outputText } = ts.transpileModule(ts.sys.readFile(fileURLToPath(url))!, {
			compilerOptions: {
				module: ts.ModuleKind.ESNext,
				target: ts.ScriptTarget.ES2022,
				experimentalDecorators: true,
			},
		});
		return { format: 'module', source: outputText, shortCircuit: true };
	},
});
const { GitLab1sDataSource } = await import('../src/adapters/gitlab1s/data-source.ts');
hooks.deregister();

const time = '2024-05-01T10:00:00.000Z';
const mergeRequests = [
	{ iid: 1, state: 'opened', merged_at: null, closed_at: null },
	{ iid: 2, state: 'merged', merged_at: time, closed_at: null },
	{ iid: 3, state: 'closed', merged_at: null, closed_at: time },
].map((item) => ({ ...item, title: 'title', created_at: time, diff_refs: { head_sha: 'head', base_sha: 'base' } }));
const expectedStates = ['Open', 'Merged', 'Closed'];

const mockResponse = (data: unknown) => {
	(globalThis as any).gitLab1sTestFetcher = { request: async () => ({ data }) };
};

test('the GitLab merge request list tells merged requests from closed ones', async () => {
	mockResponse(mergeRequests);
	const codeReviews = await GitLab1sDataSource.getInstance().provideCodeReviews('owner/repo');
	assert.deepEqual(
		codeReviews.map(({ state }) => state),
		expectedStates,
	);
	assert.equal(codeReviews[1].mergeTime?.toISOString(), time);
});

test('a single GitLab merge request has the same state as in the list', async () => {
	for (const [index, mergeRequest] of mergeRequests.entries()) {
		mockResponse(mergeRequest);
		const codeReview = await GitLab1sDataSource.getInstance().provideCodeReview('owner/repo', `${mergeRequest.iid}`);
		assert.equal(codeReview.state, expectedStates[index]);
	}
});
