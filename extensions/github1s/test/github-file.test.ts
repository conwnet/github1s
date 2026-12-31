import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Replace the network layer and other webpack-only imports with small stubs, and compile the
// decorators of the data source, so it can run directly in Node.
const stubs: Record<string, string> = {
	'../types': `export class DataSource {}
export const CodeReviewState = {};
export const FileChangeStatus = {};
export const FileType = {};`,
	'./fetcher': 'export const GitHubFetcher = { getInstance: () => globalThis.gitHub1sTestFetcher };',
	'./graphql': 'export const FILE_BLAME_QUERY = undefined;',
	'./search': `export const getGitHubTextSearchResults = undefined;
export const getSearchcodeTextSearchResults = undefined;`,
	'../sourcegraph/data-source': 'export const SourcegraphDataSource = { getInstance: () => ({}) };',
	'match-sorter': 'export const matchSorter = undefined;',
	'@/helpers/func': 'export const decorate = () => () => {}; export const memorize = undefined;',
	'@/helpers/util': `export const trimStart = (value) => value.replace(/^\\/+/, '');
export const normalizePath = undefined;
export const concatPath = undefined;
export const isString = undefined;`,
};
const hooks = registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier in stubs) return { url: `stub:${specifier}`, shortCircuit: true };
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.startsWith('stub:')) return { format: 'module', source: stubs[url.slice(5)], shortCircuit: true };
		if (!url.endsWith('/github1s/data-source.ts')) return nextLoad(url, context);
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
const { GitHub1sDataSource } = await import('../src/adapters/github1s/data-source.ts');
hooks.deregister();

const CONTENTS = 'GET /repos/{owner}/{repo}/contents/{path}';
const BLOB = 'GET /repos/{owner}/{repo}/git/blobs/{file_sha}';

const readFile = async (responses: Record<string, object>) => {
	const requests: [string, object][] = [];
	(globalThis as any).gitHub1sTestFetcher = {
		getPreferSourcegraphApi: async () => false,
		request: async (route: string, params: object) => {
			requests.push([route, params]);
			if (!responses[route]) throw new Error(`Unexpected request: ${route}`);
			return { data: responses[route] };
		},
	};
	const { content } = await GitHub1sDataSource.getInstance().provideFile('owner/repo', 'main', '/dir/file.bin');
	return { content: Buffer.from(content), requests };
};

const contentsRequest = [CONTENTS, { owner: 'owner', repo: 'repo', ref: 'main', path: 'dir/file.bin' }];

test('GitHub file larger than 1 MB is read from the blobs API', async () => {
	const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0a, 0xe4, 0xbd, 0xa0]);
	const { content, requests } = await readFile({
		[CONTENTS]: { sha: 'abc123', size: 1048577, encoding: 'none', content: '' },
		// GitHub breaks the base64 text into lines
		[BLOB]: { sha: 'abc123', encoding: 'base64', content: bytes.toString('base64').replace(/.{4}/g, '$&\n') },
	});
	assert.deepEqual(content, bytes);
	assert.deepEqual(requests, [contentsRequest, [BLOB, { owner: 'owner', repo: 'repo', file_sha: 'abc123' }]]);
});

for (const text of ['hello', '']) {
	test(`GitHub file with the content "${text}" needs a single request`, async () => {
		const { content, requests } = await readFile({
			[CONTENTS]: { sha: 'abc123', encoding: 'base64', content: Buffer.from(text).toString('base64') },
		});
		assert.equal(content.toString(), text);
		assert.deepEqual(requests, [contentsRequest]);
	});
}
