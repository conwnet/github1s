/**
 * @file Sourcegraph search api
 * @author netcon
 */

import { gql } from '@apollo/client/core';
import type { TextSearchOptions, TextSearchQuery, TextSearchResults } from '../types';
import { escapeRegexp, sourcegraphClient, combineGlobsToRegExp, buildRepoPattern } from './common';

// build text search query for sourcegraph graphql request
export const buildTextSearchQueryString = (
	repository: string,
	ref: string,
	query: TextSearchQuery,
	options: TextSearchOptions,
): string => {
	const repoPattern = buildRepoPattern(repository);
	const countString = `count:${options.pageSize ? (options.page || 1) * options.pageSize : 100}`;
	const repoRefString = ref.toUpperCase() === 'HEAD' ? `repo:${repoPattern}` : `repo:${repoPattern}@${ref}`;
	const pathPattern = options.path
		?.split('/')
		.filter(Boolean)
		.map((segment) => escapeRegexp(segment))
		.join('/');
	const includePattern = options.includes?.length ? combineGlobsToRegExp(options.includes) : '';
	// the string may looks like `case:yse file:src -file:node_modules`
	const optionsString = [
		query.isCaseSensitive ? `case:yes` : '',
		pathPattern ? `file:^${pathPattern}/` : '',
		includePattern ? `file:${includePattern}` : '',
		options.excludes?.length ? `-file:${combineGlobsToRegExp(options.excludes)}` : '',
	]
		.filter(Boolean)
		.join(' ');
	// convert the pattern to adapt the sourcegraph API
	let patternString = query.pattern;

	if (!query.isRegExp && !query.isWordMatch) {
		patternString = `"${patternString}"`;
	} else if (!query.isRegExp && query.isWordMatch) {
		patternString = `/\\b${escapeRegexp(patternString)}\\b/`;
	} else if (query.isRegExp && !query.isWordMatch) {
		patternString = `/${patternString}/`;
	} else if (query.isRegExp && query.isWordMatch) {
		patternString = `/\\b(?:${patternString})\\b/`;
	}

	return [repoRefString, optionsString, patternString, countString].filter(Boolean).join(' ');
};

const textSearchQuery = gql`
	query ($query: String!) {
		search(query: $query) {
			results {
				__typename
				limitHit
				matchCount
				approximateResultCount
				missing {
					name
				}
				cloning {
					name
				}
				timedout {
					name
				}
				indexUnavailable
				results {
					... on FileMatch {
						__typename
						file {
							name
							path
						}
						lineMatches {
							preview
							lineNumber
							offsetAndLengths
						}
					}
				}
			}
		}
	}
`;

const formatTextSearchResults = (searchResults, offset: number, limit: number) => {
	const truncated = !!(
		searchResults?.limitHit ||
		searchResults?.missing?.length ||
		searchResults?.cloning?.length ||
		searchResults?.timedout?.length ||
		searchResults?.indexUnavailable
	);
	const results = (searchResults?.results || []).slice(offset, offset + limit).flatMap((fileMatch) => {
		const path = fileMatch?.file?.path;

		return (fileMatch?.lineMatches || []).map((lineMatch) => {
			const lineNumber = lineMatch?.lineNumber;
			const ranges = (lineMatch?.offsetAndLengths || []).map((segment) => ({
				start: { line: lineNumber, character: segment[0] },
				end: { line: lineNumber, character: segment[0] + segment[1] },
			}));
			const previewMatches = (lineMatch?.offsetAndLengths || []).map((segment) => ({
				start: { line: 0, character: segment[0] },
				end: { line: 0, character: segment[0] + segment[1] },
			}));
			const preview = { text: lineMatch.preview, matches: previewMatches };

			return { path, ranges, preview };
		});
	});

	return { results, truncated };
};

export const getTextSearchResults = (
	repository: string,
	ref: string,
	query: TextSearchQuery,
	options: TextSearchOptions,
): Promise<TextSearchResults> => {
	const offset = options.pageSize ? ((options.page || 1) - 1) * options.pageSize : 0;
	const limit = options.pageSize ? options.pageSize : 100;

	return sourcegraphClient
		.query({
			query: textSearchQuery,
			variables: { query: buildTextSearchQueryString(repository, ref, query, options) },
		})
		.then((response) => {
			const searchResults = response?.data?.search?.results;
			if (!searchResults) throw new Error('Sourcegraph returned an invalid search response.');
			return formatTextSearchResults(searchResults, offset, limit);
		});
};
