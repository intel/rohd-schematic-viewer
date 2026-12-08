// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

'use strict';

const fs = require('node:fs');

async function publishedOnPubDev(version) {
  const response = await fetch(
    `https://pub.dev/api/packages/rohd_schematic_viewer/versions/${version}`,
    {redirect: 'error', signal: AbortSignal.timeout(10000)},
  );
  if (response.status === 404) return false;
  if (response.status === 200) return true;
  throw new Error(`Could not verify Pub.dev publication: HTTP ${response.status}`);
}

module.exports = async function publishReleaseEvidence({
  github, context, evidencePath, replaceTestAsset = false,
  isPublished = publishedOnPubDev,
}) {
  const data = fs.readFileSync(evidencePath);
  const evidence = JSON.parse(data);
  if (evidence.schema !== 1 || evidence.package !== 'rohd_schematic_viewer' ||
      !/^\d+\.\d+\.\d+$/.test(evidence.version) ||
      evidence.source_commit !== context.sha ||
      JSON.stringify(evidence.platforms) !==
        JSON.stringify(['linux-x64', 'macos-arm64', 'macos-x64'])) {
    throw new Error('Release evidence does not match the selected commit and platforms.');
  }
  if (replaceTestAsset && await isPublished(evidence.version)) {
    throw new Error('Cannot replace evidence for a version already published on Pub.dev.');
  }
  const {owner, repo} = context.repo;
  const tag = `schematic-viewer-${evidence.version}`;
  const name = 'rohd_schematic_viewer-release.json';
  let release;
  try {
    ({data: release} = await github.rest.repos.getReleaseByTag({owner, repo, tag}));
  } catch (error) {
    if (error.status !== 404) throw error;
    ({data: release} = await github.rest.repos.createRelease({
      owner, repo, tag_name: tag, target_commitish: context.sha,
      name: `Schematic viewer ${evidence.version} artifacts`,
    }));
  }

  const assets = await github.paginate(github.rest.repos.listReleaseAssets, {
    owner, repo, release_id: release.id,
  });
  const existing = assets.find(asset => asset.name === name);
  if (existing) {
    const response = await github.rest.repos.getReleaseAsset({
      owner, repo, asset_id: existing.id,
      headers: {accept: 'application/octet-stream'},
    });
    if (data.equals(Buffer.from(response.data))) return;
    if (!replaceTestAsset) {
      throw new Error('Release evidence differs; replacement requires the test-only option.');
    }
    await github.rest.repos.deleteReleaseAsset({owner, repo, asset_id: existing.id});
  }
  await github.rest.repos.uploadReleaseAsset({
    owner, repo, release_id: release.id, name, data,
    headers: {'content-type': 'application/json', 'content-length': data.length},
  });
};
