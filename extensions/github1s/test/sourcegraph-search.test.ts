import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Resolve the extension's webpack imports when running directly in Node.
const hooks = registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === '@apollo/client/core') specifier += '/index.js';
		if (specifier === './common') specifier += '.ts';
		if (specifier.startsWith('@/')) specifier = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href;
		return nextResolve(specifier, context);
	},
});
const { buildTextSearchQueryString, getTextSearchResults } = await import('../src/adapters/sourcegraph/search.ts');
const { sourcegraphClient } = await import('../src/adapters/sourcegraph/common.ts');
hooks.deregister();

for (const { isRegExp, isWordMatch, expected } of [
	{ isRegExp: false, isWordMatch: false, expected: '"foo|bar"' },
	{ isRegExp: false, isWordMatch: true, expected: String.raw`/\bfoo\|bar\b/` },
	{ isRegExp: true, isWordMatch: false, expected: '/foo|bar/' },
	{ isRegExp: true, isWordMatch: true, expected: String.raw`/\b(?:foo|bar)\b/` },
]) {
	test(`Sourcegraph search preserves filters and matches ${expected}`, () => {
		const query = buildTextSearchQueryString(
			'github.com/conwnet/github1s',
			'master',
			{ pattern: 'foo|bar', isRegExp, isWordMatch, isCaseSensitive: true },
			{ path: '/src', includes: ['*.ts'], excludes: ['**/dist/**'], pageSize: 25 },
		);

		const filters = String.raw`repo:^github\.com/conwnet/github1s$@master case:yes file:^src/ file:\.ts -file:dist`;
		assert.equal(query, `${filters} ${expected} count:25`);
	});
}

test('Sourcegraph search returns the requested page of file matches', async () => {
	const files = Array.from({ length: 4 }, (_, index) => ({
		file: { path: `file-${index}.ts` },
		lineMatches: [{ preview: 'match', lineNumber: 0, offsetAndLengths: [[0, 5]] }],
	}));
	sourcegraphClient.query = async () => ({ data: { search: { results: { results: files } } } }) as any;

	const { results } = await getTextSearchResults(
		'github.com/conwnet/github1s',
		'master',
		{ pattern: 'match' },
		{ page: 2, pageSize: 2 },
	);
	assert.deepEqual(
		results.map(({ path }) => path),
		['file-2.ts', 'file-3.ts'],
	);
});
