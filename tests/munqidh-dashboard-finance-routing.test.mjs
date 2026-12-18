import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asksForDueSubscriptions } from '../src/lib/contextual-ai-routing.ts';

test('manager dashboard recognizes the live due-subscription wording in Arabic and English', () => {
  assert.equal(asksForDueSubscriptions('كم عدد اللاعبين النشطين وكم عدد الاشتراكات المستحقة وإجماليها؟'), true);
  assert.equal(asksForDueSubscriptions('كم الاشتراكات المُتأخرة؟'), true);
  assert.equal(asksForDueSubscriptions('How many subscriptions are due?'), true);
  assert.equal(asksForDueSubscriptions('حالة الاشتراكات المدفوعة'), false);
  assert.equal(asksForDueSubscriptions('لخّص مستوى اللاعبين وتطور التقييمات'), false);
  assert.equal(asksForDueSubscriptions('Who is overdue for a player evaluation?'), false);
});

test('the override is scoped to the manager dashboard only', () => {
  const view = readFileSync(new URL('../src/components/ContextualShooterAI.tsx', import.meta.url), 'utf8');
  assert.match(view, /page === 'dashboard' && role === 'manager' && asksForDueSubscriptions\(prompt\) \? 'financial' : config\.persona/);
  assert.match(view, /askManagementAI\(persona, prompt\.trim\(\)/);
});
