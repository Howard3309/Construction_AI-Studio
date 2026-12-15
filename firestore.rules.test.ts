import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, unknown>;
  firestore: Record<string, unknown>;
};

test('firestore.rules enforces rules_version 2 and global default-deny', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules requires verified email on authentication and PII isolation on /users', () => {
  assert.match(rulesText, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rulesText, /match \/users\/\{uid\}[\s\S]*allow list: if false;/);
});

test('firestore.rules enforces maker-checker and terminal locks on payments and budget revisions', () => {
  assert.match(
    rulesText,
    /match \/paymentRequests\/\{paymentId\}[\s\S]*resource\.data\.submittedByUserId\s*!=\s*request\.auth\.uid/,
  );
  assert.match(
    rulesText,
    /match \/paymentRequests\/\{paymentId\}[\s\S]*resource\.data\.status\s*==\s*'PENDING_APPROVAL'/,
  );
  assert.match(
    rulesText,
    /match \/paymentRequests\/\{paymentId\}[\s\S]*resource\.data\.status\s*==\s*'APPROVED'/,
  );
  assert.match(
    rulesText,
    /match \/budgetRevisions\/\{revisionId\}[\s\S]*resource\.data\.submittedByUserId\s*!=\s*request\.auth\.uid/,
  );
});

test('firestore.rules enforces append-only immutability on auditLogs, dprs, and vendorEvaluations', () => {
  assert.match(rulesText, /match \/auditLogs\/\{logId\}[\s\S]*allow update, delete: if false;/);
  assert.match(rulesText, /match \/dprs\/\{dprId\}[\s\S]*allow update, delete: if false;/);
  assert.match(
    rulesText,
    /match \/vendorEvaluations\/\{evaluationId\}[\s\S]*allow update, delete: if false;/,
  );
});

test('firebase-blueprint.json defines all 12 core collections matching firestore.rules', () => {
  const expectedPaths = [
    '/users/{uid}',
    '/companies/{companyId}',
    '/companies/{companyId}/members/{memberId}',
    '/companies/{companyId}/projects/{projectId}',
    '/companies/{companyId}/costHeads/{costHeadId}',
    '/companies/{companyId}/vendors/{vendorId}',
    '/companies/{companyId}/vendorEvaluations/{evaluationId}',
    '/companies/{companyId}/vendorComplianceItems/{itemId}',
    '/companies/{companyId}/paymentRequests/{paymentId}',
    '/companies/{companyId}/budgetRevisions/{revisionId}',
    '/companies/{companyId}/dprs/{dprId}',
    '/companies/{companyId}/auditLogs/{logId}',
  ];
  for (const p of expectedPaths) {
    assert.ok(p in blueprint.firestore, `Missing blueprint firestore path: ${p}`);
  }
});
