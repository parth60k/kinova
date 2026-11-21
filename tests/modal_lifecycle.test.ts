import assert from 'node:assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Polyfill environment variables for Node.js test execution before importing web modules
process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-min-length-for-testing';

let passed = 0;
let failed = 0;

async function it(desc: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${desc}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${desc}`);
    console.error(err);
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('Kinova: Modal Lifecycle & Post-Signup Navigation Guardrails');
  console.log('================================================================\n');

  const { AddEditTaskModal, CompleteTaskModal } = await import('../apps/web/src/pages/TasksPage.js');
  const { AddEditMedicineModal, ConfirmDoseModal } = await import('../apps/web/src/pages/MedicinesPage.js');

  console.log('--- 1. AddEditTaskModal Lifecycle Invariants ---');
  await it('AddEditTaskModal strictly returns empty string when isOpen is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(AddEditTaskModal, {
        isOpen: false,
        editingTask: null,
        members: [],
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.strictEqual(html, '', 'Modal must render nothing (empty string) when isOpen is false');
  });

  await it('AddEditTaskModal renders modal markup when isOpen is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(AddEditTaskModal, {
        isOpen: true,
        editingTask: null,
        members: [],
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.notStrictEqual(html, '', 'Modal must render markup when isOpen is true');
    assert(html.includes('role="dialog"'), 'Must have role=dialog attribute');
    assert(html.includes('aria-modal="true"'), 'Must have aria-modal=true attribute');
    assert(html.includes('New Care Task'), 'Must include title header');
  });

  console.log('\n--- 2. CompleteTaskModal Lifecycle Invariants ---');
  await it('CompleteTaskModal strictly returns empty string when isOpen is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompleteTaskModal, {
        isOpen: false,
        task: {
          id: 'task-1',
          circleId: 'circle-1',
          title: 'Pick up groceries',
          dueDate: '2026-11-25',
          priority: 'MEDIUM',
          status: 'PENDING',
          createdAt: new Date().toISOString(),
        } as any,
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.strictEqual(html, '', 'Modal must render nothing when isOpen is false');
  });

  await it('CompleteTaskModal renders modal markup when isOpen is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompleteTaskModal, {
        isOpen: true,
        task: {
          id: 'task-1',
          circleId: 'circle-1',
          title: 'Pick up groceries',
          dueDate: '2026-11-25',
          priority: 'MEDIUM',
          status: 'PENDING',
          createdAt: new Date().toISOString(),
        } as any,
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.notStrictEqual(html, '', 'Modal must render markup when isOpen is true');
    assert(html.includes('role="dialog"'), 'Must have role=dialog attribute');
    assert(html.includes('aria-modal="true"'), 'Must have aria-modal=true attribute');
    assert(html.includes('Complete Care Task'), 'Must include title header');
  });

  console.log('\n--- 3. AddEditMedicineModal & ConfirmDoseModal Lifecycle Invariants ---');
  await it('AddEditMedicineModal strictly returns empty string when isOpen is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(AddEditMedicineModal, {
        isOpen: false,
        editingSchedule: null,
        members: [],
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.strictEqual(html, '', 'Modal must render nothing when isOpen is false');
  });

  await it('AddEditMedicineModal renders modal markup when isOpen is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(AddEditMedicineModal, {
        isOpen: true,
        editingSchedule: null,
        members: [],
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.notStrictEqual(html, '', 'Modal must render markup when isOpen is true');
    assert(html.includes('role="dialog"'), 'Must have role=dialog attribute');
    assert(html.includes('aria-modal="true"'), 'Must have aria-modal=true attribute');
    assert(html.includes('New Medicine'), 'Must include title header');
  });

  await it('ConfirmDoseModal strictly returns empty string when isOpen is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmDoseModal, {
        isOpen: false,
        dose: {
          id: 'dose-1',
          scheduleId: 'sched-1',
          circleId: 'circle-1',
          scheduledTime: '2026-11-22T08:00:00Z',
          status: 'PENDING',
        } as any,
        isOwner: false,
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.strictEqual(html, '', 'Modal must render nothing when isOpen is false');
  });

  await it('ConfirmDoseModal renders modal markup when isOpen is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmDoseModal, {
        isOpen: true,
        dose: {
          id: 'dose-1',
          scheduleId: 'sched-1',
          circleId: 'circle-1',
          scheduledTime: '2026-11-22T08:00:00Z',
          status: 'PENDING',
        } as any,
        isOwner: false,
        circleId: 'circle-123',
        onClose: () => {},
        onSuccess: async () => {},
      })
    );
    assert.notStrictEqual(html, '', 'Modal must render markup when isOpen is true');
    assert(html.includes('role="dialog"'), 'Must have role=dialog attribute');
    assert(html.includes('aria-modal="true"'), 'Must have aria-modal=true attribute');
    assert(html.includes('Record Dose Confirmation'), 'Must include title header');
  });

  console.log('\n--- 4. Post-Signup Route Invariant & Dashboard Guardrails ---');
  await it('PublicRoute redirects authenticated user to / (Dashboard) by default', async () => {
    const appSource = await import('node:fs').then(fs => fs.readFileSync('apps/web/src/App.tsx', 'utf8'));
    assert(appSource.includes("const returnTo = (location.state as { returnTo?: string } | undefined)?.returnTo || '/';"), 'App.tsx must default returnTo to /');
    assert(appSource.includes("<Navigate to={returnTo} replace />"), 'PublicRoute must redirect to returnTo');
  });

  await it('Dashboard guards AddEditTaskModal with taskModalOpen condition', async () => {
    const dashboardSource = await import('node:fs').then(fs => fs.readFileSync('apps/web/src/pages/Dashboard.tsx', 'utf8'));
    assert(dashboardSource.includes('{taskModalOpen && ('), 'Dashboard must conditionally render AddEditTaskModal only when taskModalOpen is true');
    assert(dashboardSource.includes('const [taskModalOpen, setTaskModalOpen] = useState(false);'), 'taskModalOpen must be initialized to false');
  });

  console.log('================================================================');
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
