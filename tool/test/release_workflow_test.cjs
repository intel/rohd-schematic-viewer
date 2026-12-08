// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const check = require('../gh_actions/check_release_main.cjs');
const publish = require('../gh_actions/publish_release_evidence.cjs');

const sha = 'a'.repeat(40);
const context = {ref: 'refs/heads/main', sha, repo: {owner: 'owner', repo: 'repo'}};

function fakeGitHub() {
  const state = {
    branch: sha,
    runs: [{head_sha: sha, status: 'completed', conclusion: 'success'}],
    assets: [],
    bytes: Buffer.from('old'),
    calls: [],
  };
  const github = {
    rest: {
      actions: {listWorkflowRuns: async () => ({data: {workflow_runs: state.runs}})},
      repos: {
        getBranch: async () => ({data: {commit: {sha: state.branch}}}),
        getReleaseByTag: async () => ({data: {id: 1}}),
        createRelease: async () => ({data: {id: 1}}),
        listReleaseAssets: () => {},
        getReleaseAsset: async () => ({data: state.bytes}),
        deleteReleaseAsset: async () => { state.calls.push('delete'); },
        uploadReleaseAsset: async () => { state.calls.push('upload'); },
      },
    },
    paginate: async () => state.assets,
  };
  return {github, state};
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schematic-release-test-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const evidencePath = path.join(dir, 'release.json');
  fs.writeFileSync(evidencePath, JSON.stringify({
    schema: 1, package: 'rohd_schematic_viewer', version: '0.3.3',
    source_commit: sha, platforms: ['linux-x64', 'macos-arm64', 'macos-x64'],
  }));
  return evidencePath;
}

test('release gate requires main tip and successful General push', async () => {
  const {github, state} = fakeGitHub();
  await check({github, context});
  await assert.rejects(check({github, context: {...context, ref: 'refs/heads/feature'}}), /main/);
  state.branch = 'b'.repeat(40);
  await assert.rejects(check({github, context}), /tip/);
  state.branch = sha;
  for (const runs of [[], [{head_sha: sha, status: 'in_progress', conclusion: null}],
    [{head_sha: sha, status: 'completed', conclusion: 'failure'}],
    [{head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success'}]]) {
    state.runs = runs;
    await assert.rejects(check({github, context}), /General/);
  }
});

test('different release evidence is protected unless replacement is explicit', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  state.assets = [{name: 'rohd_schematic_viewer-release.json', id: 2}];
  await assert.rejects(publish({github, context, evidencePath}), /test-only/);
  assert.deepEqual(state.calls, []);
  await publish({github, context, evidencePath, replaceTestAsset: true, isPublished: async () => false});
  assert.deepEqual(state.calls, ['delete', 'upload']);
});

test('identical evidence is reused and mismatched source is rejected', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  state.assets = [{name: 'rohd_schematic_viewer-release.json', id: 2}];
  state.bytes = fs.readFileSync(evidencePath);
  await publish({github, context, evidencePath});
  assert.deepEqual(state.calls, []);
  await assert.rejects(publish({
    github, context: {...context, sha: 'b'.repeat(40)}, evidencePath,
  }), /selected commit/);
});

test('a missing release is created but API errors are not treated as missing', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  github.rest.repos.getReleaseByTag = async () => {
    const error = new Error('not found');
    error.status = 404;
    throw error;
  };
  github.rest.repos.createRelease = async () => {
    state.calls.push('create');
    return {data: {id: 1}};
  };
  await publish({github, context, evidencePath});
  assert.deepEqual(state.calls, ['create', 'upload']);
  github.rest.repos.getReleaseByTag = async () => {
    const error = new Error('permission denied');
    error.status = 403;
    throw error;
  };
  await assert.rejects(publish({github, context, evidencePath}), /permission denied/);
});

test('failed deletion stops publication and surfaces the error', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  state.assets = [{name: 'rohd_schematic_viewer-release.json', id: 2}];
  github.rest.repos.deleteReleaseAsset = async () => { throw new Error('delete failed'); };
  await assert.rejects(publish({
    github, context, evidencePath, replaceTestAsset: true, isPublished: async () => false,
  }), /delete failed/);
  assert.deepEqual(state.calls, []);
});

test('replacement fails closed when the Pub version exists or cannot be checked', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  state.assets = [{name: 'rohd_schematic_viewer-release.json', id: 2}];
  await assert.rejects(publish({
    github, context, evidencePath, replaceTestAsset: true, isPublished: async () => true,
  }), /already published/);
  await assert.rejects(publish({
    github, context, evidencePath, replaceTestAsset: true,
    isPublished: async () => { throw new Error('Pub.dev unavailable'); },
  }), /Pub.dev unavailable/);
  state.assets = [];
  await assert.rejects(publish({
    github, context, evidencePath, replaceTestAsset: true, isPublished: async () => true,
  }), /already published/);
  assert.deepEqual(state.calls, []);
});

test('test replacement accepts only Pub.dev HTTP 404', async t => {
  const evidencePath = fixture(t);
  const {github, state} = fakeGitHub();
  state.assets = [{name: 'rohd_schematic_viewer-release.json', id: 2}];
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({status: 200}));
  await assert.rejects(publish({github, context, evidencePath, replaceTestAsset: true}), /already published/);
  fetchMock.mock.mockImplementation(async () => ({status: 503}));
  await assert.rejects(publish({github, context, evidencePath, replaceTestAsset: true}), /HTTP 503/);
  fetchMock.mock.mockImplementation(async () => ({status: 404}));
  await publish({github, context, evidencePath, replaceTestAsset: true});
  assert.deepEqual(state.calls, ['delete', 'upload']);
});
