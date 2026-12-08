// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

'use strict';

module.exports = async function checkReleaseMain({github, context}) {
  if (context.ref !== 'refs/heads/main') {
    throw new Error('Release Checks must be dispatched from main.');
  }
  const {owner, repo} = context.repo;
  const branch = await github.rest.repos.getBranch({owner, repo, branch: 'main'});
  if (branch.data.commit.sha !== context.sha) {
    throw new Error('The selected commit is no longer the tip of main.');
  }
  const runs = await github.rest.actions.listWorkflowRuns({
    owner, repo, workflow_id: 'general.yml', branch: 'main', event: 'push',
    head_sha: context.sha, per_page: 100,
  });
  const run = runs.data.workflow_runs[0];
  if (!run || run.head_sha !== context.sha || run.status !== 'completed' ||
      run.conclusion !== 'success') {
    throw new Error('The latest General push run for this exact main commit must pass.');
  }
};
