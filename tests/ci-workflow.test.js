const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workflowPath = path.resolve(__dirname, '../.github/workflows/ci.yml');
const legacyDockerWorkflowPath = path.resolve(__dirname, '../.github/workflows/docker-publish.yml');

test('CI workflow gates test, lint, frontend build, and high severity audit', () => {
  assert.equal(fs.existsSync(workflowPath), true, 'missing .github/workflows/ci.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf8');

  assert.match(workflow, /on:\s*[\s\S]*pull_request:/);
  assert.match(workflow, /on:\s*[\s\S]*push:/);
  assert.match(workflow, /node:\s*\[20,\s*22\]/);
  assert.match(workflow, /timeout-minutes:\s*\d+/);
  assert.match(workflow, /npm ci/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run build:frontend/);
  assert.match(workflow, /playwright install --with-deps chromium/);
  assert.match(workflow, /npm run test:e2e/);
  assert.match(workflow, /npm run audit:high/);
  assert.match(workflow, /publish-image:\s*[\s\S]*needs:\s*\[validate,\s*version\]/);
  assert.match(workflow, /publish-image:\s*[\s\S]*if:\s*github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /version:\s*[\s\S]*if:\s*github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /git tag "\$next"/);
  assert.match(workflow, /concurrency:\s*[\s\S]*group:\s*release-/);
  assert.match(workflow, /docker\/build-push-action@v5[\s\S]*push:\s*true/);
  assert.match(workflow, /platforms:\s*linux\/amd64,linux\/arm64/);
  assert.equal(fs.existsSync(legacyDockerWorkflowPath), false, 'Docker publishing must not bypass CI');
});
