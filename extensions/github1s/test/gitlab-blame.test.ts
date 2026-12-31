import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

// Replace the network layer and other webpack-only imports with small stubs, and compile the
// decorators of the data source, so it can run directly in Node.
const stubs: Record<string, string> = {
	'../types': `export class DataSource {}
export const CodeReviewState = {};
export const FileChangeStatus = {};
export const FileType = {};`,
	'./fetcher': 'export const GitLabFetcher = { getInstance: () => globalThis.gitLab1sTestFetcher };',
	'../sourcegraph/data-source': 'export const SourcegraphDataSource = { getInstance: () => ({}) };',
	'js-base64': 'export const toUint8Array = undefined;',
	'match-sorter': 'export const matchSorter = undefined;',
	'@/helpers/func': 'export const decorate = () => () => {}; export const memorize = undefined;',
	'@/helpers/util': `export const trimStart = (value) => value.replace(/^\\/+/, '');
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
		const { outputText } = ts.transpileModule(ts.sys.readFile(new URL(url).pathname)!, {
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

const getBlameRanges = async (blocks: { date: string; lines: string[] }[]) => {
	(globalThis as any).gitLab1sTestFetcher = {
		getPreferSourcegraphApi: async () => false,
		request: async () => ({
			data: blocks.map(({ date, lines }) => ({ commit: { id: date, authored_date: date }, lines })),
		}),
	};
	const ranges = await GitLab1sDataSource.getInstance().provideFileBlameRanges('owner/repo', 'main', '/file.txt');
	return ranges.map(({ startingLine, endingLine, age }) => ({ startingLine, endingLine, age }));
};

test('GitLab blame ranges cover the lines of the file without gaps', async () => {
	const ranges = await getBlameRanges([
		{ date: '2020-01-01T00:00:00Z', lines: ['a', 'b', 'c'] },
		{ date: '2021-01-01T00:00:00Z', lines: ['d'] },
		{ date: '2020-01-01T00:00:00Z', lines: ['e', ''] },
	]);
	assert.deepEqual(
		ranges.map(({ startingLine, endingLine }) => [startingLine, endingLine]),
		[
			[1, 3],
			[4, 4],
			[5, 6],
		],
	);
});

test('GitLab blame ages go from 1 for the newest commit to 10 for the oldest', async () => {
	const dates = Array.from({ length: 11 }, (_, index) => new Date(Date.UTC(2020, 0, 1 + index)).toISOString());
	const ranges = await getBlameRanges(dates.map((date) => ({ date, lines: ['line'] })));
	assert.deepEqual(
		ranges.map(({ age }) => age),
		[10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1],
	);
});

test('GitLab blame of a file with a single commit keeps one range', async () => {
	assert.deepEqual(await getBlameRanges([{ date: '2020-01-01T00:00:00Z', lines: ['a', 'b'] }]), [
		{ startingLine: 1, endingLine: 2, age: 10 },
	]);
	assert.deepEqual(await getBlameRanges([]), []);
});
