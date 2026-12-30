import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Replace the VS Code API, the data source and other webpack-only imports with small stubs
// so the GitLab path parser can run directly in Node.
const stubs: Record<string, string> = {
	vscode: 'export const Uri = { parse: (value) => new URL(value) };',
	'../types': `export const PageType = ${JSON.stringify({
		Tree: 'Tree',
		Blob: 'Blob',
		CommitList: 'CommitList',
		Commit: 'Commit',
		CodeReviewList: 'CodeReviewList',
		CodeReview: 'CodeReview',
		FileBlame: 'FileBlame',
		Search: 'Search',
		Unknown: 'Unknown',
	})};
export const RouterState = undefined;`,
	'./data-source': 'export const GitLab1sDataSource = { getInstance: () => globalThis.gitLab1sTestDataSource };',
	'@/helpers/context': "export const getBrowserUrl = async () => 'https://gitlab1s.com/';",
	'@/helpers/func': 'export const memorize = (fn) => fn;',
};
const hooks = registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier in stubs) return { url: `stub:${specifier}`, shortCircuit: true };
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.startsWith('stub:')) return { format: 'module', source: stubs[url.slice(5)], shortCircuit: true };
		return nextLoad(url, context);
	},
});
const { parseGitLabPath } = await import('../src/adapters/gitlab1s/parse-path.ts');
hooks.deregister();

const codeReviewRequests: [string, string][] = [];
(globalThis as any).gitLab1sTestDataSource = {
	getDefaultBranch: async () => 'main',
	provideCodeReview: async (repo: string, id: string) => {
		codeReviewRequests.push([repo, id]);
		return { targetSha: 'abc123' };
	},
};

for (const repo of ['gitlab-org/gitlab', 'gitlab-org/frontend/playground', 'a/b/c/d']) {
	test(`GitLab merge request list path keeps the project ${repo}`, async () => {
		assert.deepEqual(await parseGitLabPath(`/${repo}/-/merge_requests`), {
			repo,
			ref: 'main',
			pageType: 'CodeReviewList',
		});
	});

	test(`GitLab merge request path keeps the project ${repo} and the id`, async () => {
		codeReviewRequests.length = 0;
		assert.deepEqual(await parseGitLabPath(`/${repo}/-/merge_requests/12`), {
			repo,
			ref: 'abc123',
			pageType: 'CodeReview',
			codeReviewId: '12',
		});
		assert.deepEqual(codeReviewRequests, [[repo, '12']]);
	});
}
